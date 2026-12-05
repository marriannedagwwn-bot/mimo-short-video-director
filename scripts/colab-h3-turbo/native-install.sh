#!/usr/bin/env bash
set -euo pipefail
root=/content/drive/MyDrive/MiniMax_H3_Workspace
native=/content/h3-native
test -s "$root/ready.json"
mkdir -p "$native/src" "$root/lightx2v/runtime"
commit=e574493231fc019abe70f6e7727902ea45e59474
archive=/content/lightx2v-source.tar.gz
if ! test -f "$archive"; then
  git init -q "$native/upstream"
  git -C "$native/upstream" fetch --quiet --depth=1 --filter=blob:none https://github.com/ModelTC/LightX2V.git "$commit"
  git -C "$native/upstream" archive -o "$archive" FETCH_HEAD lightx2v lightx2v_platform configs/minimax_h3 LICENSE pyproject.toml
fi
python - "$archive" "$commit" <<'VERIFY'
import sys, tarfile
with tarfile.open(sys.argv[1]) as archive:
    if archive.pax_headers.get("comment") != sys.argv[2]:
        raise SystemExit("LightX2V source commit mismatch")
VERIFY
tar -xf "$archive" -C "$native/src"
cp /content/lightx2v-source.tar.gz "$root/lightx2v/runtime/source.tar.gz"
python -m venv --without-pip --system-site-packages "$native/venv"
python -m pip --python "$native/venv/bin/python" install --disable-pip-version-check av==19.0.2 loguru==0.8.0 omegaconf==2.4.0 gguf==0.19.0 ftfy==6.3.1 aio-pika==10.2.3 pillow-heif==1.9.0 python-multipart==0.0.33 modelscope==1.40.3 langdetect==1.0.9
site=$("$native/venv/bin/python" -c 'import sysconfig; print(sysconfig.get_path("purelib"))')
SKIP_PLATFORM_CHECK=True PYTHONPATH="$native/src" "$native/venv/bin/python" -c 'import lightx2v.server.main; import lightx2v.models.runners.minimax_h3.minimax_h3_runner'
tar -czf /content/lightx2v-site.tar.gz -C "$site" .
cp /content/lightx2v-site.tar.gz "$root/lightx2v/runtime/site.tar.gz"
python - "$root/lightx2v/runtime" "$commit" <<'METADATA'
from pathlib import Path
import hashlib, json, sys
root = Path(sys.argv[1])
archives = {}
for name in ("source.tar.gz", "site.tar.gz"):
    path = root / name
    with path.open("rb") as stream:
        archives[name] = {"size": path.stat().st_size, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}
tmp = root / "runtime.json.tmp"
tmp.write_text(json.dumps({"source_commit": sys.argv[2], "archives": archives}, indent=2))
tmp.replace(root / "runtime.json")
METADATA
echo "LightX2V runtime archive prepared"
