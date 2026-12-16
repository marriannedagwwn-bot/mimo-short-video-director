#!/usr/bin/env python3
"""Run with python3 one_click_cloud_turbo_cell.py or Colab %run.
The private bundle includes V7 epoch 4. --verify-only checks it offline.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


def _pick_default_work_root() -> str:
    explicit = os.environ.get("DIRECTOR_V7_WORK_ROOT", "").strip()
    if explicit:
        return explicit
    # Auto-detect Colab (/content), AutoDL (/root/autodl-tmp), RunPod (/workspace), or home dir by free disk
    candidates = ["/content", "/root/autodl-tmp", "/workspace", os.path.expanduser("~")]
    existing = [p for p in candidates if os.path.isdir(p)]
    for p in existing:
        if os.path.isdir(os.path.join(p, "qwen4-35b")):
            return os.path.join(p, "qwen4-35b")
    best = max(existing, key=lambda p: shutil.disk_usage(p).free) if existing else "/content"
    return os.path.join(best, "qwen4-35b")


WORK_ROOT = _pick_default_work_root()
MODEL_DIR = os.environ.get("DIRECTOR_V7_MODEL_DIR", f"{WORK_ROOT}/model")
LORA_DIR = os.environ.get(
    "DIRECTOR_V7_LORA_DIR",
    f"{WORK_ROOT}/runs/qwen4_v7_split_mode/checkpoint-epoch4",
)
HF_REPO_ID = os.environ.get("DIRECTOR_V7_HF_REPO", "Qwen/Qwen4-35B-A3B")
PORT = int(os.environ.get("DIRECTOR_V7_PORT", "8000"))
API_KEY = os.environ.get("DIRECTOR_V7_API_KEY", "").strip() or f"v7-{secrets.token_urlsafe(18)}"
# Default to Turbo. A failed startup gets one fresh BF16 process.
LORA_ONLY_MERGED = os.environ.get("DIRECTOR_V7_LORA_ONLY_MERGED", "1").strip() != "0"
INT8_FULL_GPU = os.environ.get("DIRECTOR_V7_INT8_FULL_GPU", "1").strip() != "0"

ARCHIVE_CANDIDATES = [
    f"{os.path.dirname(WORK_ROOT)}/qwen4-35b-v7-split-mode-lora.tar.gz",
    "/content/qwen4-35b-v7-split-mode-lora.tar.gz",
    "/root/autodl-tmp/qwen4-35b-v7-split-mode-lora.tar.gz",
    "/workspace/qwen4-35b-v7-split-mode-lora.tar.gz",
    "/content/drive/MyDrive/qwen4-35b-v7-split-mode-lora.tar.gz",
    "/content/drive/MyDrive/qwen4-director-v7/qwen4-35b-v7-split-mode-lora.tar.gz",
]

CLOUDFLARED_BIN = shutil.which("cloudflared") or os.path.join(WORK_ROOT, "cloudflared")
CLOUDFLARED_URL = (
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
)



ARCHIVE = 'qwen4-35b-v7-split-mode-lora.tar.gz'
PRIVATE_BUNDLE = False
MARKER = b'# DIRECTOR_V7_PAYLOAD_V1\n'
EXPECTED_LORA_ARCHIVE_SHA256 = '2feb79fe3f840c178d6084bca374ef36e7a46fb1a6efefc63d89588c24181581'
WEIGHTS = {
    'adapter_config.json': '738e79e5be209869126f47e61b473ee891df0f37979b4ba8778b25126098e245',
    'adapter_model.safetensors': '9be8d59c42cea274adf12469bca59258f8b0a62835178953403dec0674b585b7',
}


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        try:
            out.write(data)
            out.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def verify_hash(path, expected):
    digest = hashlib.sha256()
    with Path(path).open('rb') as f:
        for chunk in iter(lambda: f.read(1024*1024), b''):
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError(f'SHA256 mismatch: {path} ({digest.hexdigest()})')


def check_adapter(folder):
    for name, expected in WEIGHTS.items():
        verify_hash(Path(folder) / name, expected)


def install_archive(path):
    verify_hash(path, EXPECTED_LORA_ARCHIVE_SHA256)
    dest = Path(LORA_DIR)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / 'checkpoint-epoch4'
        stage.mkdir()
        with tarfile.open(path, 'r:gz') as tar:
            for name in WEIGHTS:
                member = tar.getmember(f'checkpoint-epoch4/{name}')
                if not member.isfile():
                    raise ValueError(name)
                with tar.extractfile(member) as source, (stage/name).open('wb') as out:
                    shutil.copyfileobj(source, out)
        check_adapter(stage)
        if dest.exists():
            saved = dest.with_name(dest.name + '.incomplete-' + secrets.token_hex(5))
            print(f'Preserving old checkpoint at {saved}', flush=True)
            dest.rename(saved)
        stage.rename(dest)
    check_adapter(dest)
    print('V7 epoch4 SHA256 OK', flush=True)


def unpack_embedded(source):
    with Path(source).open('rb') as src:
        for line in src:
            if line.rstrip() == MARKER.rstrip():
                break
        else:
            return False
        Path(WORK_ROOT).mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=WORK_ROOT) as archive:
            for line in src:
                if not line.startswith(b'#'):
                    raise ValueError('Damaged V7 payload')
                archive.write(base64.b64decode(line[1:].strip(), validate=True))
            archive.flush()
            install_archive(archive.name)
    return True


def restore_local():
    try:
        check_adapter(LORA_DIR)
        print('V7 epoch4 SHA256 OK (reused)', flush=True)
        return True
    except (FileNotFoundError, ValueError) as exc:
        print(f'Checking backup sources: {exc}', flush=True)
    folder = drive_root()
    if folder and (folder / ARCHIVE).is_file():
        install_archive(folder / ARCHIVE)
        return True
    if unpack_embedded(__file__):
        return True
    if PRIVATE_BUNDLE:
        raise ValueError('Missing embedded V7 payload. Re-upload the complete file.')
    for path in dict.fromkeys([str(Path(__file__).resolve().with_name(ARCHIVE)), *ARCHIVE_CANDIDATES]):
        if Path(path).is_file():
            install_archive(path)
            return True
    return False


# The generated launcher embeds the pinned metadata, never Drive credentials.
SNAPSHOT = None
DRIVE_ID = '1yNlG5N0QHmrhdIPLU-KWh4Y-NmfbvnrR'


def drive_root():
    explicit = os.environ.get('DIRECTOR_V7_DRIVE_DIR')
    if explicit:
        return Path(explicit)
    for folder in (Path('/content/drive/MyDrive/qwen4-director-v7'),
                   Path('/content/drive/.shortcut-targets-by-id') / DRIVE_ID / 'qwen4-director-v7'):
        if (folder / ARCHIVE).is_file():
            return folder
    return None


def copy_checked(src, dst, size, digest):
    if src.stat().st_size != size:
        raise IOError(f'Incomplete Drive file: {src.name}')
    h = hashlib.sha256() if len(digest) == 64 else hashlib.sha1(f'blob {size}\0'.encode())
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=dst.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            with src.open('rb') as source:
                for block in iter(lambda: source.read(8 << 20), b''):
                    h.update(block)
                    f.write(block)
            f.close()
            if h.hexdigest() != digest:
                raise ValueError(f'Invalid Drive checksum: {src.name}')
            temp.replace(dst)
        finally:
            temp.unlink(missing_ok=True)


def restore_drive(base, manifest):
    folder = drive_root()
    if folder is None or HF_REPO_ID != 'Qwen/Qwen4-35B-A3B':
        return False
    snapshot = SNAPSHOT or json.loads(Path(__file__).with_name('qwen4_snapshot.json').read_text())
    source = folder / 'model'
    sizes = {k: v[0] for k, v in snapshot['files'].items()}
    if not files_ok(source, sizes):
        print('Drive base incomplete. Using Hugging Face.', flush=True)
        return False
    if shutil.disk_usage(base).free < sum(sizes.values()):
        raise OSError('Not enough local disk for verified Drive snapshot')
    for i, (name, (size, digest)) in enumerate(snapshot['files'].items(), 1):
        copy_checked(source/name, base/name, size, digest)
        print(f'Drive verified {i}/{len(sizes)} {name}', flush=True)
    atomic_write(manifest, json.dumps(dict(repo=HF_REPO_ID, revision=snapshot['revision'], sizes=sizes)).encode())
    return True


def ensure_python_packages():
    # Keep preinstalled CUDA PyTorch. Install in a private overlay to avoid
    # replacing Colab's datasets / huggingface_hub stack or restarting its kernel.
    pip = [sys.executable, '-m', 'pip', 'install', '--disable-pip-version-check', '-q']
    folder = drive_root()
    if folder and (folder / 'wheels').is_dir():
        pip.extend(['--find-links', str(folder / 'wheels')])
    import importlib.metadata
    torch_pin = 'torch==' + importlib.metadata.version('torch')
    subprocess.run(pip + [torch_pin, 'transformers==5.27.1', 'xgrammar', 'peft', 'accelerate',
                          'safetensors', 'huggingface_hub'], check=True)
    for extra in ('fla-core', 'flash-linear-attention'):
        result = subprocess.run(pip + [torch_pin, extra])
        if result.returncode:
            print(f'Optional acceleration unavailable: {extra}', flush=True)
    result = subprocess.run(pip + ['--only-binary=:all:', torch_pin, 'causal-conv1d'])
    if result.returncode:
        print('Optional acceleration unavailable: causal-conv1d', flush=True)
    subprocess.run([sys.executable, '-c',
                    'import xgrammar, peft, accelerate, safetensors, transformers; '
                    'from transformers import AutoProcessor, Qwen4MoeForCausalLM; '
                    'print("V7 imports OK", transformers.__version__)'], check=True)


def files_ok(base, sizes):
    return bool(sizes) and all((base / name).is_file() and (base / name).stat().st_size == size
                               for name, size in sizes.items())


def ensure_base_model():
    from huggingface_hub import HfApi, snapshot_download

    base = Path(MODEL_DIR)
    base.mkdir(parents=True, exist_ok=True)
    manifest = base / '.director-v7-snapshot.json'
    if manifest.exists():
        cached = json.loads(manifest.read_text())
        if cached['repo'] == HF_REPO_ID and files_ok(base, cached['sizes']):
            print('Base files verified (reused)', cached['revision'], flush=True)
            return MODEL_DIR
    if restore_drive(base, manifest):
        return MODEL_DIR
    info = HfApi().model_info(HF_REPO_ID, files_metadata=True)
    sizes = {item.rfilename: item.size for item in info.siblings}
    if 'config.json' not in sizes or not any(n.endswith('.safetensors') for n in sizes):
        raise ValueError('Incomplete repository manifest')
    if not files_ok(base, sizes):
        required = sum(size for name, size in sizes.items() if not files_ok(base, {name: size}))
        if shutil.disk_usage(base).free < required:
            raise OSError(f'Insufficient space in {base}: need {required} bytes')
        print('Downloading base', HF_REPO_ID, info.sha, flush=True)
        snapshot_download(repo_id=HF_REPO_ID, revision=info.sha, local_dir=MODEL_DIR)
    if not files_ok(base, sizes):
        raise IOError('Incomplete model download. Rerun to resume.')
    atomic_write(manifest, json.dumps(dict(repo=HF_REPO_ID, revision=info.sha, sizes=sizes)).encode())
    print('Base files verified', len(sizes), sum(sizes.values()), flush=True)
    return MODEL_DIR


def wait_for_remote_lora_push(port: int, api_key: str, public_url: str) -> str:
    """
    Exposes an authenticated chunked receiver on 127.0.0.1:`port` (behind `public_url`)
    so the local workstation can push the 100.6 MB V7 LoRA tar.gz in <40MB chunks
    over Cloudflare Tunnel without any browser file-picker dialog.
    """
    part_dir = tempfile.mkdtemp(prefix="director-v7-")
    done_event = threading.Event()

    class BootstrapHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            sys.stdout.write(f"[Bootstrap] {fmt % args}\n")
            sys.stdout.flush()

        def _auth_ok(self) -> bool:
            if (self.headers.get("Authorization") or "") == f"Bearer {api_key}":
                return True
            self.send_response(HTTPStatus.UNAUTHORIZED)
            self.end_headers()
            self.wfile.write(b'{"ok":false,"error":"unauthorized"}')
            return False

        def _json(self, code: int, payload: str) -> None:
            raw = payload.encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):  # noqa: N802
            if self.path.startswith("/health"):
                self._json(200, '{"ok":true,"ready":false,"stage":"waiting_for_lora_push"}')
                return
            self._json(404, '{"ok":false}')

        def do_POST(self):  # noqa: N802
            if not self._auth_ok():
                return
            parsed = urllib.parse.urlparse(self.path)
            length = int(self.headers.get("Content-Length") or "0")
            if not 0 <= length <= 48 * 1024 * 1024:
                self.send_error(413)
                return
            body = self.rfile.read(length)
            if parsed.path == "/__bootstrap_lora_chunk":
                qs = urllib.parse.parse_qs(parsed.query)
                idx = int(qs.get("idx", ["0"])[0])
                chunk_path = os.path.join(part_dir, f"chunk_{idx:04d}.bin")
                with open(chunk_path, "wb") as f:
                    f.write(body)
                self._json(200, f'{{"ok":true,"idx":{idx},"bytes":{len(body)}}}')
                return
            if parsed.path == "/__bootstrap_lora_finish":
                archive_dst = os.path.join(part_dir, ARCHIVE)
                hasher = hashlib.sha256()
                chunk_files = sorted(f for f in os.listdir(part_dir) if f.startswith("chunk_"))
                with open(archive_dst, "wb") as out_f:
                    for fname in chunk_files:
                        cpath = os.path.join(part_dir, fname)
                        with open(cpath, "rb") as in_f:
                            data = in_f.read()
                            hasher.update(data)
                            out_f.write(data)
                digest = hasher.hexdigest()
                if digest != EXPECTED_LORA_ARCHIVE_SHA256:
                    self._json(400, f'{{"ok":false,"error":"sha256_mismatch","got":"{digest}"}}')
                    return
                install_archive(archive_dst)
                self._json(200, f'{{"ok":true,"sha256":"{digest}"}}')
                done_event.set()
                return
            self._json(404, '{"ok":false}')

    httpd = HTTPServer(("127.0.0.1", port), BootstrapHandler)
    httpd.timeout = 1.0
    print(
        f"[WAITING_FOR_LORA_PUSH] url={public_url}",
        flush=True,
    )
    try:
        while not done_event.is_set():
            httpd.handle_request()
    finally:
        httpd.server_close()
        shutil.rmtree(part_dir, ignore_errors=True)
    print(f"  Received & verified V7 LoRA checkpoint: {LORA_DIR}", flush=True)
    return LORA_DIR


def start_cloudflared_tunnel(port: int) -> tuple[subprocess.Popen, str]:
    print("Starting Cloudflare Tunnel ...", flush=True)
    if not os.path.isfile(CLOUDFLARED_BIN):
        with tempfile.NamedTemporaryFile(dir=WORK_ROOT, delete=False) as file:
            tmp = Path(file.name)
        try:
            urllib.request.urlretrieve(CLOUDFLARED_URL, tmp)
            tmp.chmod(0o700)
            tmp.replace(CLOUDFLARED_BIN)
        finally:
            tmp.unlink(missing_ok=True)

    log_path = os.path.join(WORK_ROOT, "director_v7_cloudflared.log")
    if os.path.exists(log_path):
        os.remove(log_path)
    log_file = open(log_path, "w", encoding="utf-8")  # noqa: SIM115
    proc = subprocess.Popen(
        [
            CLOUDFLARED_BIN,
            "tunnel",
            "--url",
            f"http://127.0.0.1:{port}",
            "--no-autoupdate",
        ],
        stdout=log_file,
        stderr=subprocess.STDOUT,
    )
    log_file.close()
    pattern = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
    public_url = ""
    for _ in range(45):
        time.sleep(1.0)
        if os.path.isfile(log_path):
            with open(log_path, encoding="utf-8", errors="ignore") as f:
                match = pattern.search(f.read())
                if match:
                    public_url = match.group(0)
                    break
    if not public_url:
        stop_child(proc)
        raise RuntimeError(f"Failed to acquire trycloudflare.com URL. Check {log_path}.")
    return proc, public_url


def locate_server_script() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.path.join(here, "serve_dual_brain.py"),
        os.path.join(os.path.dirname(WORK_ROOT), "serve_dual_brain.py"),
        "/content/serve_dual_brain.py",
        "/root/autodl-tmp/serve_dual_brain.py",
        "/workspace/serve_dual_brain.py",
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    raise FileNotFoundError(
        "serve_dual_brain.py not found next to colab_start_server_cell.py or in data directory."
    )


def try_auto_download_tunnel_info(public_url, api_key, needs_lora_push):
    info = dict(baseUrl=public_url + '/v1', publicUrl=public_url, apiKey=api_key,
                needsLoraPush=needs_lora_push, createdAt=int(time.time()))
    data = json.dumps(info, indent=2).encode()
    # Keep the existing handoff location. Also expose a copy in Colab's file pane.
    name = 'director_v7_bootstrap.json' if needs_lora_push else 'director_v7_tunnel.json'
    path = Path(WORK_ROOT) / name
    atomic_write(path, data)
    atomic_write(Path('/tmp') / name, data)
    print(f'DIRECTOR_V7_BASE_URL={public_url}/v1\nPrivate connection file: {path}', flush=True)
    if 'google.colab' not in sys.modules and 'ipykernel' not in sys.modules:
        print('Download the JSON from the runtime file panel if needed.', flush=True)
        return
    try:
        from google.colab import files
        def timeout(*_):
            raise TimeoutError('Colab download timed out')
        previous = signal.signal(signal.SIGALRM, timeout)
        try:
            signal.alarm(8)
            files.download(str(path))
            print('Download requested. If missing, download the JSON from Files.', flush=True)
        finally:
            signal.alarm(0)
            signal.signal(signal.SIGALRM, previous)
    except Exception as exc:
        print(f'Use the file panel: {exc}', flush=True)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def probe(url):
    opener = urllib.request.build_opener(NoRedirect)
    with opener.open(url + '/v1/health', timeout=6) as response:
        health = json.load(response)
    if not health.get('ready') or health.get('lora_dir') != LORA_DIR:
        raise RuntimeError('Wrong checkpoint or service still starting')
    request = urllib.request.Request(url + '/v1/models', headers={'Authorization': 'Bearer ' + API_KEY})
    with opener.open(request, timeout=6) as response:
        models = {m['id'] for m in json.load(response)['data']}
    if 'qwen4-director-v7-lora' not in models:
        raise RuntimeError('V7 LoRA model unavailable')
    return health


def stop_child(proc):
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def start_model(python, server, turbo):
    cmd = [python, '-u', server, '--model_dir', MODEL_DIR, '--lora_dir', LORA_DIR,
           '--host', '127.0.0.1', '--port', str(PORT)]
    if LORA_ONLY_MERGED:
        cmd.append('--lora_only_merged')
    if turbo:
        cmd.append('--int8_full_gpu')
    env = dict(os.environ, PYTHONNOUSERSITE='1', DIRECTOR_V7_API_KEY=API_KEY, DIRECTOR_V7_SAFE_BF16='0' if turbo else '1')
    log = Path(WORK_ROOT) / ('v7-turbo.log' if turbo else 'v7-bf16.log')
    print('Loading', 'Turbo INT8' if turbo else 'BF16', log, flush=True)
    with log.open('w') as output:
        child = subprocess.Popen(cmd, stdout=output, stderr=subprocess.STDOUT, env=env)
    try:
        deadline = time.monotonic() + 2400
        last = ''
        with log.open(errors='replace') as stream:
            while child.poll() is None:
                lines = stream.read().splitlines()
                if lines and lines[-1] != last:
                    last = lines[-1]
                    print(last.replace(API_KEY, '[hidden]')[:300], flush=True)
                if time.monotonic() > deadline:
                    raise TimeoutError(f'Model startup timed out. See {log}')
                try:
                    probe(f'http://127.0.0.1:{PORT}')
                    return child
                except (OSError, ValueError, RuntimeError):
                    time.sleep(3)
        tail = log.read_text(errors='replace')[-1800:].replace(API_KEY, '[hidden]')
        raise ChildProcessError(f'Server exited {child.returncode}: {log}\n{tail}')
    except BaseException:
        stop_child(child)
        raise


def runtime_python():
    # Colab may already have imported an older transformers. Use a fresh interpreter.
    import venv
    env = Path(WORK_ROOT) / f'.venv-v7-{sys.version_info.major}.{sys.version_info.minor}'
    python = env / 'bin/python'
    if not python.exists():
        # Colab images can omit ensurepip. Inherit pip and torch from the base image.
        venv.EnvBuilder(system_site_packages=True, with_pip=False).create(str(env))
    subprocess.run([str(python), '-c', 'import pip, sys; assert sys.prefix != sys.base_prefix'], check=True)
    return str(python)


def prepare():
    ensure_python_packages()
    model_dir = ensure_base_model()
    subprocess.run([sys.executable, '-c',
                    'from transformers import AutoProcessor; import sys; '
                    'p=AutoProcessor.from_pretrained(sys.argv[1], trust_remote_code=True, local_files_only=True); '
                    'print("Processor OK", type(p).__name__)', model_dir], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--verify-only', action='store_true', help='Verify private bundle offline')
    parser.add_argument('--prepare', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    global WORK_ROOT, LORA_DIR
    if args.verify_only:
        with tempfile.TemporaryDirectory() as tmp:
            WORK_ROOT = tmp
            LORA_DIR = str(Path(tmp) / 'checkpoint-epoch4')
            server = Path(locate_server_script())
            compile(server.read_bytes(), str(server), 'exec')
            if not unpack_embedded(__file__):
                raise RuntimeError('No embedded V7 weights in this launcher. Use the private bundle.')
            print('BUNDLE VERIFIED: server + V7 epoch4')
        return
    if args.prepare:
        if sys.prefix == sys.base_prefix:
            raise RuntimeError('Preparation requires the isolated V7 environment')
        prepare()
        return
    if not sys.platform.startswith('linux'):
        raise SystemExit('Run this file on the Linux cloud GPU, not on your Mac.')
    import fcntl
    Path(WORK_ROOT).mkdir(parents=True, exist_ok=True)
    with (Path(WORK_ROOT) / '.v7.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('V7 is already starting or running. Existing instance left untouched.')
        launch()


def launch():
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        check.bind(('127.0.0.1', PORT))
    subprocess.run([sys.executable, '-c', GPU_CHECK], check=True)
    server = locate_server_script()
    child = tunnel = None
    try:
        if not restore_local():
            tunnel, url = start_cloudflared_tunnel(PORT)
            try_auto_download_tunnel_info(url, API_KEY, True)
            wait_for_remote_lora_push(PORT, API_KEY, url)
        python = runtime_python()
        env = dict(os.environ, DIRECTOR_V7_WORK_ROOT=WORK_ROOT, PYTHONNOUSERSITE='1')
        subprocess.run([python, str(Path(__file__).resolve()), '--prepare'], env=env, check=True)
        try:
            child = start_model(python, server, INT8_FULL_GPU)
        except ChildProcessError as exc:
            if not INT8_FULL_GPU:
                raise
            print(f'{exc}\nTurbo failed. Retrying once in BF16 with CPU PLE.', flush=True)
            child = start_model(python, server, False)
        if tunnel is None or tunnel.poll() is not None:
            tunnel, url = start_cloudflared_tunnel(PORT)
        for attempt in range(30):
            if child.poll() is not None or tunnel.poll() is not None:
                raise RuntimeError('Model or tunnel stopped before readiness')
            try:
                health = probe(url)
                break
            except (OSError, ValueError, RuntimeError) as exc:
                if attempt == 29:
                    raise RuntimeError('Tunnel health or authentication failed') from exc
                time.sleep(3)
        try_auto_download_tunnel_info(url, API_KEY, False)
        print('V7 READY: health + authenticated models OK', health.get('vram_gb'), 'GB', flush=True)
        while child.poll() is None and tunnel.poll() is None:
            time.sleep(3)
        raise RuntimeError(f'Service stopped: server={child.poll()}, tunnel={tunnel.poll()}')
    finally:
        stop_child(tunnel)
        stop_child(child)


GPU_CHECK = """
import torch
if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
    raise RuntimeError('Requires CUDA with BF16 support')
free, total = torch.cuda.mem_get_info(0)
print(torch.cuda.get_device_name(0), 'free/total GiB', free/2**30, total/2**30)
if total < 75*2**30 or free < 72*2**30:
    raise RuntimeError('Select an idle 80GB or larger GPU. No tasks have been stopped.')
"""


if __name__ == '__main__':
    main()
