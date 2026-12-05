"""Persist and verify the pinned Ref2VA v1.1 files in the original Drive."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
import time

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "150")
os.environ.setdefault("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1")
from huggingface_hub import hf_hub_download

ROOT = Path("/content/drive/MyDrive/MiniMax_H3_Workspace")
HERE = Path(__file__).resolve().parent


def checksum(path, item):
    h = hashlib.sha256() if item["algorithm"] == "sha256" else hashlib.sha1()
    if item["algorithm"] == "gitblob":
        h.update(f"blob {item['size']}\0".encode())
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_json(path, data):
    with NamedTemporaryFile(mode="w", dir=path.parent, prefix=path.name + ".", delete=False) as stream:
        tmp = Path(stream.name)
        json.dump(data, stream, ensure_ascii=False)
    try:
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def install(item):
    target = ROOT / item["target"]
    stamp = ROOT / "lightx2v/verified" / (hashlib.sha256(item["target"].encode()).hexdigest() + ".json")
    target.parent.mkdir(exist_ok=True, parents=True)
    if target.is_file() and target.stat().st_size == item["size"]:
        expected = {"mtime": target.stat().st_mtime_ns, "digest": item["digest"]}
        if stamp.is_file() and json.loads(stamp.read_text()) == expected:
            return
        if checksum(target, item) == item["digest"]:
            atomic_json(stamp, expected)
            return
    source = Path(item["source"])
    local_dir = target.parents[len(source.parts) - 1]
    if local_dir / source != target:
        raise ValueError(f"Manifest source and destination disagree: {target}")
    for attempt in range(4):
        try:
            file = Path(hf_hub_download(item["repo"], item["source"], revision=item["revision"],
                                        local_dir=local_dir, token=False, force_download=target.is_file()))
            if file != target or file.stat().st_size != item["size"] or checksum(file, item) != item["digest"]:
                raise IOError(f"Checksum mismatch: {target}")
            atomic_json(stamp, {"mtime": file.stat().st_mtime_ns, "digest": item["digest"]})
            print("VERIFIED", item["target"], item["size"], flush=True)
            return
        except Exception as error:
            if attempt == 3:
                raise
            print("RETRY", item["target"], type(error).__name__, flush=True)
            time.sleep(2 ** attempt)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend", choices=["comfy", "native", "both"], default="both")
    args = parser.parse_args()
    if not (ROOT / "ready.json").is_file():
        raise SystemExit("Mount the original MiniMax_H3_Workspace Drive before downloading")
    (ROOT / "lightx2v/verified").mkdir(parents=True, exist_ok=True)
    items = json.loads((HERE / "weights.json").read_text())
    for name, prefix in [("comfy", "models/"), ("native", "lightx2v/")]:
        if args.backend not in (name, "both"):
            continue
        group = [x for x in items if x["target"].startswith(prefix)]
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(install, group))
        atomic_json(ROOT / f"lightx2v/{name}-v11-ready.json", {
            "files": len(group), "bytes": sum(x["size"] for x in group),
            "weights": {x["target"]: x["digest"] for x in group}
        })
        print("READY", name, flush=True)


if __name__ == "__main__":
    main()
