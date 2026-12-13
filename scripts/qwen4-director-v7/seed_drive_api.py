"""Populate the private Drive folder from a CPU Colab runtime. No GPU needed."""
from pathlib import Path
import hashlib
import json
import tempfile

from drive_start import drive_api, listing, FOLDER_ID, ARCHIVE_NAME, ARCHIVE_SHA


def subfolder(api, parent, name):
    items = listing(api, parent)
    if name in items:
        if items[name]['mimeType'] != 'application/vnd.google-apps.folder':
            raise ValueError(name)
        return items[name]['id']
    return api.create(body={'name': name, 'mimeType': 'application/vnd.google-apps.folder',
                            'parents': [parent]}, fields='id').execute()['id']


def seed(api, snapshot):
    from googleapiclient.http import MediaFileUpload
    from huggingface_hub import hf_hub_download
    meta = api.get(fileId=FOLDER_ID, fields='name,ownedByMe,capabilities(canAddChildren)').execute()
    if not meta.get('ownedByMe') or not meta['capabilities']['canAddChildren'] or meta['name'] != 'qwen4-director-v7':
        raise RuntimeError('Use the owner account in the designated folder')
    files = listing(api, FOLDER_ID)
    if files[ARCHIVE_NAME]['sha256Checksum'] != ARCHIVE_SHA:
        raise ValueError('Drive V7 checksum mismatch')
    root = subfolder(api,FOLDER_ID,'model')
    dirs = {'': root, 'tokenizer-compat': subfolder(api,root,'tokenizer-compat')}
    contents = {k: listing(api,v) for k,v in dirs.items()}
    total = 0
    with tempfile.TemporaryDirectory() as tmp:
        for i,(name,(size,expected)) in enumerate(snapshot['files'].items(),1):
            sub,_,file = name.rpartition('/')
            existing = contents[sub].get(file)
            if existing and int(existing['size']) == size and existing.get('sha256Checksum') == expected:
                total += size
                continue
            source = Path(hf_hub_download('Qwen/Qwen4-35B-A3B', filename=name, revision=snapshot['revision'], local_dir=tmp))
            sha = hashlib.sha256()
            git = hashlib.sha1(f'blob {size}\0'.encode())
            with source.open('rb') as f:
                for b in iter(lambda:f.read(8<<20), b''):
                    sha.update(b)
                    git.update(b)
            if source.stat().st_size != size or expected not in (sha.hexdigest(),git.hexdigest()):
                raise ValueError(name)
            if existing:
                if existing.get('sha256Checksum') != sha.hexdigest():
                    raise ValueError('Conflicting Drive file: '+name)
            else:
                media = MediaFileUpload(str(source),chunksize=32<<20,resumable=True,mimetype='application/octet-stream')
                req = api.create(body={'name':file, 'parents':[dirs[sub]]}, media_body=media, fields='size,sha256Checksum')
                response = None
                while response is None:
                    _,response = req.next_chunk(num_retries=6)
                if response.get('sha256Checksum') != sha.hexdigest() or int(response['size']) != size:
                    raise IOError('Failed Drive verification: '+name)
            source.unlink()
            total += size
            print('Verified', i, total, name, flush=True)
    print('DRIVE READY',len(snapshot['files']),total,flush=True)


if __name__ == '__main__':
    seed(drive_api(), json.loads(Path(__file__).with_name('qwen4_snapshot.json').read_text()))
