"""Colab entry point. The launcher is embedded by build_cloud_boot.py."""
import base64
import hashlib
import os
from pathlib import Path
import runpy
import shutil
import tempfile
import zlib

FOLDER_ID = '1yNlG5N0QHmrhdIPLU-KWh4Y-NmfbvnrR'
ARCHIVE_NAME = 'qwen4-35b-v7-split-mode-lora.tar.gz'
ARCHIVE_SHA = '2feb79fe3f840c178d6084bca374ef36e7a46fb1a6efefc63d89588c24181581'
PAYLOAD = ''
SCRIPT_SHA = ''


def drive_api():
    from google.colab import auth
    import google.auth
    from googleapiclient.discovery import build
    auth.authenticate_user()
    credentials, _ = google.auth.default()
    return build('drive', 'v3', credentials=credentials, cache_discovery=False).files()


def listing(api, parent):
    names = {}
    token = None
    while True:
        page = api.list(q=f"'{parent}' in parents and trashed=false",
                        fields='nextPageToken,files(id,name,size,sha256Checksum,mimeType)',
                        pageToken=token, pageSize=1000).execute(num_retries=4)
        for item in page['files']:
            name = item['name']
            if name in names:
                raise RuntimeError('Duplicate Drive name: ' + name)
            names[name] = item
        token = page.get('nextPageToken')
        if not token:
            return names


def fetch(api, item, path, expected):
    from googleapiclient.http import MediaIoBaseDownload
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == expected:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            transfer = MediaIoBaseDownload(f, api.get_media(fileId=item['id']), chunksize=16 << 20)
            done = False
            while not done:
                _, done = transfer.next_chunk(num_retries=5)
            f.close()
            if hashlib.sha256(temp.read_bytes()).hexdigest() != expected:
                raise ValueError('Drive SHA256 mismatch: ' + path.name)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def start():
    import torch
    if not torch.cuda.is_available() or torch.cuda.get_device_properties(0).total_memory < 75 * 2**30:
        raise RuntimeError('请选择 A100 或 H100 80GB 运行时')
    raw = zlib.decompress(base64.b64decode(PAYLOAD))
    if hashlib.sha256(raw).hexdigest() != SCRIPT_SHA:
        raise ValueError('Launcher checksum mismatch')
    local = Path('/content/director-v7-launch')
    local.mkdir(exist_ok=True)
    script = local/'one_click_cloud_turbo_cell.py'
    script.write_bytes(raw)
    for folder in (Path('/content/drive/MyDrive/qwen4-director-v7'),
                   Path('/content/drive/.shortcut-targets-by-id')/FOLDER_ID/'qwen4-director-v7'):
        if (folder/ARCHIVE_NAME).is_file():
            os.environ['DIRECTOR_V7_DRIVE_DIR'] = str(folder)
            break
    else:
        api = drive_api()
        files = listing(api, FOLDER_ID)
        fetch(api, files[ARCHIVE_NAME], local/ARCHIVE_NAME, ARCHIVE_SHA)
        os.environ['DIRECTOR_V7_DRIVE_DIR'] = str(local)
        if 'model' in files:
            cache_model(api, files['model']['id'], local/'model')
        if 'wheels' in files:
            for name, item in listing(api, files['wheels']['id']).items():
                if Path(name).name == name and name.endswith('.whl') and item.get('sha256Checksum'):
                    fetch(api, item, local/'wheels'/name, item['sha256Checksum'])
    from IPython import get_ipython
    get_ipython().run_line_magic('run', str(script))


def cache_model(api, folder_id, target):
    snapshot = SNAPSHOT
    dirs = {'': listing(api, folder_id)}
    items = {}
    for name, (size, digest) in snapshot['files'].items():
        folder, _, filename = name.rpartition('/')
        if folder not in dirs:
            if folder not in dirs['']:
                return
            dirs[folder] = listing(api, dirs[''][folder]['id'])
        item = dirs[folder].get(filename)
        if not item or int(item.get('size', -1)) != size:
            print('Drive cache incomplete. Downloading pinned base from Hugging Face.')
            return
        items[name] = item
    from googleapiclient.http import MediaIoBaseDownload
    base = Path('/content/qwen4-35b/model')
    base.mkdir(parents=True, exist_ok=True)
    import json
    manifest = base/'.director-v7-snapshot.json'
    if manifest.exists():
        current = json.loads(manifest.read_text())
        if current.get('revision') == snapshot['revision'] and all((base/k).is_file() and
                (base/k).stat().st_size == v[0] for k,v in snapshot['files'].items()):
            return
    for i,(name,item) in enumerate(items.items(),1):
        size, expected = snapshot['files'][name]
        dst = base/name
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_suffix(dst.suffix+'.part')
        with tmp.open('wb') as out:
            transfer = MediaIoBaseDownload(out, api.get_media(fileId=item['id']), chunksize=32 << 20)
            done = False
            while not done:
                _, done = transfer.next_chunk(num_retries=5)
        h = hashlib.sha256() if len(expected)==64 else hashlib.sha1(f'blob {size}\0'.encode())
        with tmp.open('rb') as source:
            for chunk in iter(lambda: source.read(8 << 20), b''):
                h.update(chunk)
        if h.hexdigest() != expected:
            raise ValueError('Base checksum mismatch: ' + name)
        tmp.replace(dst)
        print('Drive verified', i, len(items), name, flush=True)
    manifest.write_text(json.dumps(dict(repo='Qwen/Qwen4-35B-A3B',revision=snapshot['revision'],
                                        sizes={k:v[0] for k,v in snapshot['files'].items()})))


if __name__ == '__main__':
    start()
