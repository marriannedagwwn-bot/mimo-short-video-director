import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import one_click_cloud_turbo_cell as boot


class DriveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        d = Path(temp.name)
        self.cache, self.base = d/'drive', d/'local'
        self.base.mkdir()
        self.manifest = self.base/'.director-v7-snapshot.json'
        self.source = self.cache/'model'
        self.source.mkdir(parents=True)
        self.snap = dict(revision='r', files={
            'tokenizer-compat/test': [2, hashlib.sha1(b'blob 2\0ok').hexdigest()],
            'model.safetensors': [2, hashlib.sha256(b'ok').hexdigest()]})
        for name in self.snap['files']:
            f = self.source/name
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(b'ok')
        ctx = patch.dict(os.environ, DIRECTOR_V7_DRIVE_DIR=str(self.cache))
        ctx.start()
        self.addCleanup(ctx.stop)
        ctx = patch.object(boot,'SNAPSHOT',self.snap)
        ctx.start()
        self.addCleanup(ctx.stop)

    def test_reuse(self):
        self.assertTrue(boot.restore_drive(self.base, self.manifest))
        self.assertTrue(boot.files_ok(self.base, json.loads(self.manifest.read_text())['sizes']))
        self.assertEqual((self.base/'tokenizer-compat/test').read_bytes(), b'ok')

    def test_incomplete(self):
        (self.source/'model.safetensors').unlink()
        self.assertFalse(boot.restore_drive(self.base, self.manifest))
        self.assertFalse(self.manifest.exists())

    def test_modified_content_same_size(self):
        (self.source/'model.safetensors').write_bytes(b'no')
        with self.assertRaisesRegex(ValueError, 'checksum'):
            boot.restore_drive(self.base, self.manifest)
        self.assertFalse(self.manifest.exists())
        self.assertFalse((self.base/'model.safetensors').exists())

    def test_snapshot(self):
        data = json.loads(Path(__file__).with_name('qwen4_snapshot.json').read_text())
        self.assertEqual(len(data['files']),55)
        self.assertEqual(sum(x[0] for x in data['files'].values()),113675734170)


class NotebookTests(unittest.TestCase):
    def test_generated_entry(self):
        import build_cloud_boot, base64, zlib
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'Start.ipynb'
            build_cloud_boot.build_notebook(path)
            nb = json.loads(path.read_text())
            cells = [cell for cell in nb['cells'] if cell['cell_type']=='code']
            self.assertEqual(len(cells),1)
            self.assertFalse(cells[0]['outputs'])
            env = dict(__name__='offline')
            exec(''.join(cells[0]['source']),env)
            self.assertEqual(env['FOLDER_ID'],boot.DRIVE_ID)
            self.assertEqual(env['ARCHIVE_SHA'],boot.EXPECTED_LORA_ARCHIVE_SHA256)
            raw = zlib.decompress(base64.b64decode(env['PAYLOAD']))
            self.assertEqual(hashlib.sha256(raw).hexdigest(),env['SCRIPT_SHA'])
            self.assertEqual(raw,build_cloud_boot.TARGET.read_bytes())
            self.assertEqual(env['cache_model'].__globals__['listing'],env['listing'])

    def test_private_listing(self):
        import drive_start
        from unittest.mock import Mock
        api=Mock()
        api.list.return_value.execute.side_effect=[
            {'files':[{'name':'one'}], 'nextPageToken':'more'},
            {'files':[{'name':'two'}]}]
        self.assertEqual(set(drive_start.listing(api, 'folder')),{'one','two'})
        self.assertEqual(api.list.call_args.kwargs['pageToken'],'more')
        api.list.return_value.execute.side_effect=[{'files':[{'name':'one'},{'name':'one'}]}]
        with self.assertRaises(RuntimeError):
            drive_start.listing(api,'folder')
