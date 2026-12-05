"""Run a single Ref2VA v1.1 backend in the foreground on a mounted Colab A100 or L4."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path("/content/drive/MyDrive/MiniMax_H3_Workspace")
NATIVE = ROOT / "lightx2v"
LOCAL = Path("/content")
NATIVE_LORA = "minimax_h3_ref2v_turbo_8step_v1.1_768p_bf16.safetensors"


def extract(archive, dest, expected_digest=None):
    marker = dest / ("." + archive.name + ".ok")
    size = expected_digest or str(archive.stat().st_size)
    if marker.is_file() and marker.read_text() == size:
        return
    if expected_digest:
        with archive.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected_digest:
                raise IOError(f"Archive checksum mismatch: {archive.name}")
    dest.mkdir(exist_ok=True, parents=True)
    subprocess.run(["tar", "-xf", archive, "-C", dest], check=True)
    marker.write_text(size)


def link(path, target):
    if not path.exists():
        path.symlink_to(target, target_is_directory=True)
    if path.resolve(strict=True) != target.resolve(strict=True):
        raise RuntimeError(f"{path} 应指向 {target}")


def detect_gpu_profile(gpu_lines):
    """Identify a supported single GPU (A100 40/80 GB or L4 24 GB) from nvidia-smi lines."""
    lines = [line.strip() for line in gpu_lines if line and line.strip()]
    if len(lines) != 1 or "," not in lines[0]:
        raise RuntimeError(f"需要单张 A100 (40/80 GB) 或 L4 (24 GB)，实机为 {lines}")
    name_part, mem_part = lines[0].rsplit(",", 1)
    name = name_part.strip()
    try:
        memory_mib = int(float(mem_part.strip()))
    except ValueError as err:
        raise RuntimeError(f"需要单张 A100 (40/80 GB) 或 L4 (24 GB)，实机为 {lines}") from err
    if "A100" in name and memory_mib >= 39000:
        return {
            "kind": "A100",
            "name": name,
            "memory_mib": memory_mib,
            "capability": (8, 0),
            "reserve_vram": "3",
            "lowvram": memory_mib < 60000,
            "cache_none": False,
        }
    if re.search(r"\bL4\b", name) and memory_mib >= 22000:
        return {
            "kind": "L4",
            "name": name,
            "memory_mib": memory_mib,
            "capability": (8, 9),
            "reserve_vram": "2",
            "lowvram": True,
            "cache_none": True,
        }
    raise RuntimeError(f"需要单张 A100 (40/80 GB) 或 L4 (24 GB)，实机为 {lines}")


def build_cuda_probe(profile):
    """Build the CUDA capability and device smoke-test snippet for the detected GPU."""
    return (
        "import torch, torchvision, torchaudio, comfy_kitchen, av; "
        f"assert torch.cuda.get_device_capability(0)=={profile['capability']!r}; "
        "assert torch.ones(1,device='cuda').item()==1"
    )


def build_comfy_args(app, profile):
    """Build ComfyUI CLI arguments tuned for the detected GPU profile."""
    args = [
        "main.py", "--listen", "127.0.0.1", "--port", "8188",
        "--models-directory", str(app / "models"),
        "--output-directory", str(app / "output"),
        "--disable-all-custom-nodes", "--offline", "--disable-assets",
        "--disable-xformers", "--use-pytorch-cross-attention",
        "--enable-dynamic-vram", "--reserve-vram", profile["reserve_vram"],
    ]
    if profile["cache_none"]:
        args.append("--cache-none")
    if profile["lowvram"]:
        args.append("--lowvram")
    return args


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backend", choices=["comfy", "native"])
    backend = parser.parse_args().backend
    gpu = subprocess.check_output(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], text=True).splitlines()
    profile = detect_gpu_profile(gpu)
    print(f"{profile['name']}, {profile['memory_mib']}", flush=True)
    manifest = json.loads((NATIVE / f"{backend}-v11-ready.json").read_text())
    for rel in manifest["weights"]:
        if not (ROOT / rel).is_file():
            raise FileNotFoundError(rel)
    out = ROOT / "outputs"
    env = dict(os.environ, CUDA_VISIBLE_DEVICES="0", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", PYTHONNOUSERSITE="1")
    python = sys.executable
    if backend == "comfy":
        ready = json.loads((ROOT / "ready.json").read_text())
        name = ready["bundle"]
        if name != "comfy-046-cu130-r1":
            raise RuntimeError(f"未知 ComfyUI 运行环境 {name}")
        bundle = ROOT / "cache" / name
        meta = json.loads((bundle / "bundle.json").read_text())
        app = LOCAL / name
        for rel, size in ready["files"].items():
            if (ROOT / "models" / rel).stat().st_size != size:
                raise IOError(rel)
        extract(bundle / "app.tar.gz", app)
        link(app / "models", ROOT / "models")
        link(app / "output", out)
        env["PYTHONPATH"] = str(app / "site")
        probe = build_cuda_probe(profile)
        if subprocess.run([python, "-c", probe], env=env).returncode:
            extract(bundle / "cuda.tar.gz", app)
            python = str(app / meta["python"])
            subprocess.run([python, "-c", probe], env=env, check=True)
        args = build_comfy_args(app, profile)
        os.chdir(app / "ComfyUI")
    else:
        app = LOCAL / "h3-native"
        runtime = NATIVE / "runtime"
        metadata = json.loads((runtime / "runtime.json").read_text())
        if metadata["source_commit"] != "e574493231fc019abe70f6e7727902ea45e59474":
            raise RuntimeError("LightX2V 源码版本与此工作流不一致")
        for archive, directory in [("source.tar.gz", "src"), ("site.tar.gz", "site")]:
            extract(runtime / archive, app / directory, metadata["archives"][archive]["sha256"])
        cfg = json.loads((Path(__file__).parent / "a100-ref2va.json").read_text())
        cfg["lora_configs"] = [{"path": str(NATIVE / "loras" / NATIVE_LORA), "strength": 1.0}]
        config_path = app / "ref2va.json"
        config_path.write_text(json.dumps(cfg))
        cache = app / "requests"
        cache.mkdir(exist_ok=True)
        native_out = out / "mimo-lightx2v"
        native_out.mkdir(exist_ok=True)
        link(cache / "outputs", native_out)
        env.update(PYTHONPATH=os.pathsep.join(map(str, [app / "src", app / "site"])), DTYPE="BF16",
                   SENSITIVE_LAYER_DTYPE="BF16", LIGHTX2V_CACHE_DIR=str(cache))
        args = ["-m", "lightx2v.server", "--model_cls", "minimax_h3", "--model-variant", "ref2av",
                "--model_path", str(NATIVE / "model"), "--config_json", str(config_path),
                "--host", "127.0.0.1", "--port", "8000", "--max_queue_size", "1"]
        os.chdir(app / "src")
    os.execve(python, [python, *args], env)


if __name__ == "__main__":
    main()
