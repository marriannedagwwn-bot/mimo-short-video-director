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
SNAPSHOT = {
  "revision": "c93e56b88723044caa5fb44d752795e41f7a0cc8",
  "files": {
    ".gitattributes": [
      2348,
      "f86614cec87bb7df834db8dcd6501bc6dd7641ae"
    ],
    "LICENSE": [
      11544,
      "f938136e3adacfd92be087f6e113b5d6d97f678f"
    ],
    "README-tokenizer.md": [
      7431,
      "109b640233124ac245ae381c287fe2cbb6dbda92"
    ],
    "README.md": [
      16181,
      "f66bd49773b49f1914bf958fffbf86686f688ac2"
    ],
    "config.json": [
      3831,
      "9158e5703f20a821b60b0b32ee7f56c228a4ca29"
    ],
    "configuration.json": [
      29,
      "d2e70990713c4a50ee19edb60b99d85c658bea95"
    ],
    "encoding_qwen4.py": [
      32745,
      "ab094b2bfaa3c499007664ae8722eeaac3740ed6"
    ],
    "generation_config.json": [
      201,
      "8fd7f7dbbded6006f8dd45e83fca0bafe48f4a04"
    ],
    "model-00001-of-00033.safetensors": [
      3840087952,
      "8c92922add67a7155277f19a690a2c55714d8076cacfee9d773be4a81c1d8980"
    ],
    "model-00002-of-00033.safetensors": [
      3840087968,
      "d2a8ff40a2b7c3b35748dea244a2ccd6e39a8cb7a9fffa27d5bf7e1afd40fefb"
    ],
    "model-00003-of-00033.safetensors": [
      3840087968,
      "cfd22a6460b68b546f030d45ec2b3aadb8533ec7bf892ec7465f5fb17eaebe71"
    ],
    "model-00004-of-00033.safetensors": [
      3840087968,
      "04315039a4bf4e8db8015ea58252997982064e70ff1c05de0f8b012d99e3b1be"
    ],
    "model-00005-of-00033.safetensors": [
      3840087968,
      "41d12065433d708ff932f6afab0023fdf7a11cb739ed48cafd683614f583a044"
    ],
    "model-00006-of-00033.safetensors": [
      3840087968,
      "d1ed925b6c04a25805199b398ddc6b36c13a65fe533a1d5760b98c3e6918fdce"
    ],
    "model-00007-of-00033.safetensors": [
      3840087968,
      "0bd48269eebf069e28e7ae44f1b63313e10a69c2bcfa1319d2240d3a2d892751"
    ],
    "model-00008-of-00033.safetensors": [
      3840087968,
      "c1db7c60efe11de5d13915f2fb76cbaff5377fc10ec1888aaf800c36cb893779"
    ],
    "model-00009-of-00033.safetensors": [
      3840087976,
      "e46d2f21ee3bacce976e531a09bc08b37609e9ed4c4929cf9b973592b9efe640"
    ],
    "model-00010-of-00033.safetensors": [
      3840087976,
      "5351b09ce9de1f430a3c50b90a1b6b6c17eef3b3299d8468ffc378b0908a5017"
    ],
    "model-00011-of-00033.safetensors": [
      3657863056,
      "fffcdb3f48d07ba205a2c268e33de09fdbe8e6f84134a84f61c2f24bba984e81"
    ],
    "model-00012-of-00033.safetensors": [
      3758097088,
      "40d540e2978e05d088f83514012da5d0af293fc93bfb6805922915eddc41bbfd"
    ],
    "model-00013-of-00033.safetensors": [
      3221226048,
      "9f0e53b093e383e5094d78776288912ddd6f22cb455ae11911167e207d6f6561"
    ],
    "model-00014-of-00033.safetensors": [
      3221226048,
      "b90ae5dfa42b65d406537bf7325bf66e2458e535271c8988b259ee7705d56cb0"
    ],
    "model-00015-of-00033.safetensors": [
      3221226048,
      "c7981bd332476b6f129b9b06a082b5200792eaa23c78a8f66c45c78b601c93e0"
    ],
    "model-00016-of-00033.safetensors": [
      3221226048,
      "d16bc0f0645b20b3e69b62c9b0ad70464cf4507158da52af3d4a41dbcea16eb6"
    ],
    "model-00017-of-00033.safetensors": [
      3221291720,
      "29ff0d4b9865f8f3eb8f9b880838d694784f2d30e073ce9778db59d221be74bb"
    ],
    "model-00018-of-00033.safetensors": [
      3221226048,
      "a09b09057cdb1621da2715158b94b9f90ba69aec5ca7e2e854fdd0ef7e3bab2a"
    ],
    "model-00019-of-00033.safetensors": [
      3238003400,
      "3aef173e0c7d7d9d57cad34ca7fd8ddf25cd388d954b66584351a1cbe1477ee8"
    ],
    "model-00020-of-00033.safetensors": [
      3223389032,
      "5fe2bf09c2b79565ba1e7ca0b9073696b2c7f640c4fbae14ea764b7e1cfaee29"
    ],
    "model-00021-of-00033.safetensors": [
      3225420512,
      "3ce355340220964cec43e80402abdead97509ced363795275813aa17111f0607"
    ],
    "model-00022-of-00033.safetensors": [
      3221226048,
      "f3c4b078e4cbe7922797294fbabe4a2c9d53c86dce2f1248a7efbbe6e1120e84"
    ],
    "model-00023-of-00033.safetensors": [
      3221242576,
      "87a0ffac7540780cd412f98ffffd4036b1f944699bd59c8fea445e3f24eac4a4"
    ],
    "model-00024-of-00033.safetensors": [
      3221226048,
      "47f2123ba0debbacf836e9eba9c14b41455f1ffb9a290e55938900f8436a4285"
    ],
    "model-00025-of-00033.safetensors": [
      3222274752,
      "6431fbd1cc52602fb46e742c2a216522212ed3ba4cebc157a107b0251bcb86be"
    ],
    "model-00026-of-00033.safetensors": [
      3221226048,
      "8c23f517390f25e7c0055f106d3e62617f36a8e8155c4b11564d1ff1713baba8"
    ],
    "model-00027-of-00033.safetensors": [
      3292529656,
      "eaa49b3fea36f5f95493041e681e93bb87b593a5e96d64a852cc7200bb0c2f3a"
    ],
    "model-00028-of-00033.safetensors": [
      3223323344,
      "bc0b4441e9367b0bac72c40d5dc34ae289237c9bb9890f1c7d5e74f87f655990"
    ],
    "model-00029-of-00033.safetensors": [
      3221291736,
      "52b574aedde474bc0628d10f5ba200cc7940ae6827ca9925ec438ef0fc058e4c"
    ],
    "model-00030-of-00033.safetensors": [
      3221242576,
      "e740b7b0c20952d7b1469da82fe041473f8e5527b93f71781b4c894050ffc865"
    ],
    "model-00031-of-00033.safetensors": [
      3990681344,
      "666d902ca53b8fe0be9053cb79a30337ded64a500432c16094e75c77c9e0f0b3"
    ],
    "model-00032-of-00033.safetensors": [
      3983571640,
      "38bdaf8a27f15e6d82ae29932db913535edf8cff958e08f18d55a12726930a24"
    ],
    "model-00033-of-00033.safetensors": [
      1775812056,
      "2d1211f241b8887c6b9cd19a67b52e0ddb8d5d23dc33d9fbb9e6dd9e09c1de6e"
    ],
    "model.safetensors.index.json": [
      150088,
      "c6393039cad71006c1fdad8ff242c781b32f6cde"
    ],
    "preprocessor_config.json": [
      476,
      "5193406987c561d139035b002868f738fa857545"
    ],
    "processing_qwen4.py": [
      31336,
      "19d817396734e30033ec18022359490cedc1b7bb"
    ],
    "processor_config.json": [
      132,
      "dc4d03544015ebe91c93fe9c47d093045e9e6fa5"
    ],
    "qwen4_detector.py": [
      7781,
      "d8513248d12ac2913c5acd0a9f47e6dd1de9b3fe"
    ],
    "tiktoken.model": [
      4827458,
      "0962a705e31bbe4a227efd28017240ad97378a5aeb16ea0fa0b818048dda7315"
    ],
    "tokenization_qwen4.py": [
      14766,
      "b2dbd06411f0e0de33f78b4f2e3bd649dc60f638"
    ],
    "tokenizer-compat/chat_template.jinja": [
      11897,
      "b197b4ac286fe3d94b5958305738eb4467f7fd0c"
    ],
    "tokenizer-compat/merges.txt": [
      3600846,
      "082fa0b34cdf962184f3a67d538477c5dc2ee7d8"
    ],
    "tokenizer-compat/tokenizer.json": [
      13305274,
      "acfb8b5f1aefe5b6705cb33f4bd82e0525efcd6c26658f26a15397696983262e"
    ],
    "tokenizer-compat/tokenizer_config.json": [
      8645,
      "3d4cff7c4b6ccdd4b1eecebdd23568b6508997ca"
    ],
    "tokenizer-compat/vocab.json": [
      6970804,
      "c36b3f76fb349636411f482a284d25df1bf7fdd1"
    ],
    "tokenizer_config.json": [
      7334,
      "2b41c8b4e2d42db09607c728785cb5e2bb47b60a"
    ],
    "video_preprocessor_config.json": [
      471,
      "99c30fc9460d75518770fbbb0f3804d77f671896"
    ]
  }
}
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



# Generated by build_cloud_boot.py. Edit the launcher and server sources together.
_EMBEDDED_SERVE_B64 = """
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
"""
def locate_server_script():
    import zlib
    raw = zlib.decompress(base64.b64decode(_EMBEDDED_SERVE_B64))
    if hashlib.sha256(raw).hexdigest() != "931d0a4cceab91fb0229d6d06482f6c5dd9d424176512dfb7ec0094fe9d79950":
        raise ValueError("Embedded server SHA256 mismatch")
    dst = Path(WORK_ROOT) / "serve_dual_brain_931d0a4cceab.py"
    atomic_write(dst, raw)
    return str(dst)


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
