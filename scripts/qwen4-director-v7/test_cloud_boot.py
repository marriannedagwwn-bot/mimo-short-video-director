"""Offline tests. Never allocate a GPU or connect to a real tunnel."""
import socket
import json
import io
from contextlib import redirect_stdout
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import one_click_cloud_turbo_cell as boot


class BootTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        ctx = patch.multiple(boot, WORK_ROOT=str(self.root), MODEL_DIR=str(self.root/'model'),
                             LORA_DIR=str(self.root/'checkpoint-epoch4'))
        ctx.start()
        self.addCleanup(ctx.stop)

    def test_dependencies(self):
        with patch('importlib.metadata.version', return_value='2.10.0'), patch.object(subprocess, 'run') as run:
            run.return_value.returncode = 0
            boot.ensure_python_packages()
        calls = ' '.join(str(c.args) for c in run.call_args_list)
        for dependency in ('xgrammar', 'transformers==5.27.1', 'AutoProcessor', 'Qwen4MoeForCausalLM'):
            self.assertIn(dependency, calls)

    def test_interrupted_snapshot(self):
        base = Path(boot.MODEL_DIR)
        base.mkdir()
        (base/'config.json').write_text('{}')
        self.assertFalse(boot.files_ok(base, {'config.json': 2, 'weights': 10}))
        (base/'weights').write_bytes(b'x'*10)
        self.assertTrue(boot.files_ok(base, {'config.json': 2, 'weights': 10}))
        self.assertFalse(boot.files_ok(base, {'weights': 11}))

    def test_bad_archive(self):
        path = self.root/'broken.tar.gz'
        path.write_bytes(b'truncated')
        with self.assertRaisesRegex(ValueError, 'SHA'):
            boot.install_archive(path)
        self.assertFalse(Path(boot.LORA_DIR).exists())

    def test_embedded_server_matches_source(self):
        server = Path(boot.locate_server_script()).read_bytes()
        self.assertEqual(server, Path(__file__).with_name('serve_dual_brain.py').read_bytes())
        self.assertNotIn(b'inner.norm.to', server)
        self.assertIn(b'ngram_embedding', server)
        self.assertIn(b'merged != 130', server)

    def test_credential_handoff(self):
        writes = {}
        console = io.StringIO()
        with patch.object(boot, 'atomic_write', side_effect=lambda path, data: writes.update({path:data})), redirect_stdout(console):
            boot.try_auto_download_tunnel_info('https://example.invalid', 'fake-private-key', False)
        self.assertNotIn('fake-private-key', console.getvalue())
        data = json.loads(writes[self.root/'director_v7_tunnel.json'])
        self.assertEqual(data['apiKey'], 'fake-private-key')
        self.assertFalse(data['needsLoraPush'])

    def test_restore_real_bundle(self):
        import build_cloud_boot
        archive = Path(__file__).resolve().parents[2]/'reports/model-backups-2026-12-12'/boot.ARCHIVE
        if not archive.is_file():
            self.skipTest('No local V7 backup')
        bundle = self.root/'single.py'
        build_cloud_boot.build(bundle, archive)
        self.assertTrue(boot.unpack_embedded(bundle))
        boot.check_adapter(boot.LORA_DIR)
        with patch.object(boot, 'unpack_embedded', side_effect=AssertionError()):
            self.assertTrue(boot.restore_local())
        with bundle.open('rb+') as f:
            f.seek(-300, 2)
            f.write(b'ABCD')
        with self.assertRaises(ValueError):
            boot.unpack_embedded(bundle)
        boot.check_adapter(boot.LORA_DIR)

    def test_fallback_order(self):
        from unittest.mock import Mock
        events = []
        def start(python, server, turbo):
            events.append('turbo' if turbo else 'bf16')
            if turbo:
                raise ChildProcessError('fake failure')
            child = Mock()
            child.poll.side_effect = [None, 1, 1, 1]
            return child
        tunnel = Mock()
        tunnel.poll.return_value = None
        with patch.multiple(boot, PORT=0, INT8_FULL_GPU=True,
                            restore_local=lambda: True, runtime_python=lambda: sys.executable,
                            start_model=start, start_cloudflared_tunnel=lambda port: (tunnel,'mock'),
                            probe=lambda url: events.append('probe') or {},
                            try_auto_download_tunnel_info=lambda *args: events.append('publish')), patch.object(subprocess,'run'):
            with self.assertRaisesRegex(RuntimeError, 'Service stopped'):
                boot.launch()
        self.assertEqual(events,['turbo','bf16','probe','publish'])
        tunnel.terminate.assert_called_once()

    def test_local_authenticated_server(self):
        # Real child and loopback HTTP. No CUDA, external requests or real credentials.
        script = self.root/'fake.py'
        script.write_text("""
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/v1/health':
            data = dict(ready=True, lora_dir=sys.argv[sys.argv.index('--lora_dir')+1])
        elif self.path == '/v1/models' and self.headers.get('Authorization') == 'Bearer ' + os.environ['DIRECTOR_V7_API_KEY']:
            data = dict(data=[dict(id='qwen4-director-v7-lora')])
        else:
            self.send_error(401)
            return
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
HTTPServer(('127.0.0.1', int(sys.argv[sys.argv.index('--port')+1])), Handler).serve_forever()
""")
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port = sock.getsockname()[1]
        with patch.multiple(boot, PORT=port, API_KEY='fake-test-only'):
            child = boot.start_model(sys.executable, str(script), False)
            try:
                self.assertIsNone(child.poll())
                with patch.object(boot, 'API_KEY', 'wrong-key'), self.assertRaises(OSError):
                    boot.probe(f'http://127.0.0.1:{port}')
            finally:
                boot.stop_child(child)
