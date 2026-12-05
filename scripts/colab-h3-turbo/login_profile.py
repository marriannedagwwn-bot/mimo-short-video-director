"""Run Colab's public OAuth flow in the Chrome profile matching the target email."""
import argparse
import getpass
import io
from contextlib import redirect_stdout
import re
import sys
from unittest.mock import patch

from colab_cli.commands.utility import whoami
from google_auth_oauthlib.flow import InstalledAppFlow
from profile_browser import open_authorization

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("email")
email = parser.parse_args().email.strip()
official_authorization_url = InstalledAppFlow.authorization_url


def authorization_url(flow, **kwargs):
    url, state = official_authorization_url(flow, login_hint=email, **kwargs)
    profile, _ = open_authorization(url, email)
    print(f"Google 登录 · Chrome 访客 {profile}", file=sys.stderr, flush=True)
    return url, state


# whoami uses the CLI credential store and asks for the code in the terminal.
# It also identifies an existing login without changing that login.
report = io.StringIO()
with patch.object(InstalledAppFlow, "authorization_url", authorization_url), patch("builtins.input", getpass.getpass), redirect_stdout(report):
    whoami()
match = re.search(r"^\s*Email:\s*(\S+)", report.getvalue(), re.MULTILINE | re.IGNORECASE)
if not match or match[1].casefold() != email.casefold():
    raise SystemExit("当前 Colab CLI 身份与指定邮箱不一致，请核对终端的算力账号。")
print(f"Colab CLI 已登录 {email}")
