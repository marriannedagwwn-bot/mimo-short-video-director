"""Run the official interactive Drive mount with the Drive account's Chrome profile."""
import sys
from unittest.mock import patch
from colab_cli.commands import automation
from profile_browser import open_authorization
if len(sys.argv)!=3:
    raise SystemExit('Usage: mount_drive.py SESSION EMAIL')
session,email=sys.argv[1:]
def launch(uri):
    name,_=open_authorization(uri,email)
    print(f'Chrome 访客 {name} · {email}',flush=True)
    return True
with patch.object(automation,'open_url_in_browser',launch):
    automation.drivemount(session=session,path='/content/drive')
