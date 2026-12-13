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
    for extra in ('flash-linear-attention', 'causal-conv1d'):
        result = subprocess.run(pip + ['--only-binary=:all:', torch_pin, extra])
        if result.returncode:
            print(f'Optional acceleration unavailable: {extra}', flush=True)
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
    if hashlib.sha256(raw).hexdigest() != "65766b58b9dec4bee72bb5de6715bf9baa0ad13b93c3b2c822d92c4c2559eaf5":
        raise ValueError("Embedded server SHA256 mismatch")
    dst = Path(WORK_ROOT) / "serve_dual_brain_65766b58b9de.py"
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
