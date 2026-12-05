"""Open a Google authorization page in the Chrome profile signed in to the specified email."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

def open_authorization(url, email):
    target = email.strip().casefold()
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in {"accounts.google.com", "colab.research.google.com"}:
        raise ValueError("Expected a Google authorization page")
    state = Path.home() / "Library/Application Support/Google/Chrome/Local State"
    profiles = json.loads(state.read_bytes())["profile"]["info_cache"]
    matches = [(key, value.get("name",key)) for key,value in profiles.items()
               if value.get("user_name","").strip().casefold() == target and target
               and re.fullmatch(r"Default|Profile \d+",key)]
    if len(matches) != 1:
        raise RuntimeError(f"无法唯一匹配 Chrome 访客 {email}。请在 Chrome 确认访客对应的 Google 账号。")
    directory,name = matches[0]
    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    subprocess.Popen([chrome, "--profile-directory="+directory, "--new-window", url],
                     stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
    return name, directory

if __name__ == "__main__":
    if len(sys.argv)!=2: raise SystemExit("Expected the authorization URL")
    open_authorization(sys.argv[1],os.environ["H3_AUTH_EMAIL"])
