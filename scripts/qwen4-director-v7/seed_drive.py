"""Populate only public model files and dependency wheels in the owner's mounted folder."""
from pathlib import Path
import hashlib, json, os, shutil, subprocess, sys, tempfile, time

REPO = 'Qwen/Qwen4-35B-A3B'
FOLDER = Path('/content/drive/MyDrive/qwen4-director-v7')
ARCHIVE = 'qwen4-35b-v7-split-mode-lora.tar.gz'
EXPECTED = '2feb79fe3f840c178d6084bca374ef36e7a46fb1a6efefc63d89588c24181581'


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for b in iter(lambda: f.read(4 << 20), b''):
            h.update(b)
    return h.hexdigest()


def publish(src, dst, digest):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_size == src.stat().st_size and sha(dst) == digest:
        return
    temp = dst.with_name(dst.name + '.partial')
    shutil.copyfile(src, temp)
    if sha(temp) != digest:
        raise IOError(f'Drive verification failed: {dst.name}')
    temp.replace(dst)


def seed():
    from huggingface_hub import HfApi, hf_hub_download
    if sha(FOLDER / ARCHIVE) != EXPECTED:
        raise ValueError('V7 archive mismatch')
    print('V7 archive verified', flush=True)
    model = FOLDER / 'model'
    model.mkdir(exist_ok=True)
    revision = model / 'revision.txt'
    info = HfApi().model_info(REPO, revision=revision.read_text().strip() if revision.exists() else None,
                              files_metadata=True)
    if not revision.exists():
        revision.write_text(info.sha)
    sizes, hashes = {}, {}
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        wheels = tmp/'wheels'
        subprocess.run([sys.executable, '-m', 'pip', 'download', '-q', '--no-deps', '--only-binary=:all:',
                        '-d', str(wheels), 'transformers==5.27.1', 'xgrammar', 'peft', 'accelerate',
                        'safetensors', 'huggingface_hub'], check=True)
        for wheel in wheels.glob('*.whl'):
            publish(wheel, FOLDER/'wheels'/wheel.name, sha(wheel))
        print('Wheels verified', flush=True)
        for i, item in enumerate(info.siblings, 1):
            name = item.rfilename
            if Path(name).is_absolute() or '..' in Path(name).parts:
                raise ValueError(name)
            sizes[name] = item.size
            dst = model/name
            expected = item.lfs.sha256 if item.lfs else None
            if expected and dst.exists() and dst.stat().st_size == item.size and sha(dst) == expected:
                hashes[name] = expected
                continue
            for attempt in range(3):
                try:
                    src = Path(hf_hub_download(repo_id=REPO, revision=info.sha, filename=name, local_dir=tmp/'stage'))
                    digest = sha(src)
                    if src.stat().st_size != item.size or (expected and digest != expected):
                        raise IOError('Invalid model file ' + name)
                    publish(src, dst, digest)
                    hashes[name] = digest
                    src.unlink()
                    print('Verified', i, len(info.siblings), name, flush=True)
                    break
                except OSError:
                    if attempt == 2:
                        raise
                    time.sleep(5)
        manifest = tmp/'snapshot.json'
        manifest.write_text(json.dumps(dict(repo=REPO, revision=info.sha, sizes=sizes, hashes=hashes)))
        publish(manifest, model/'snapshot.json', sha(manifest))
    print('DRIVE READY', len(sizes), sum(sizes.values()), flush=True)


if __name__ == '__main__':
    seed()
