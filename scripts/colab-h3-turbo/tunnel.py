"""Forward local MiMo traffic to an existing Colab A100 or L4 through the official CLI."""
import argparse
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess

SUPPORTED_ACCELERATORS = ("A100", "L4")


def require_supported_assignment(remote):
    """Validate that an active Colab assignment uses a supported GPU accelerator."""
    accelerator = getattr(getattr(remote, "accelerator", None), "value", None)
    if remote is None or accelerator not in SUPPORTED_ACCELERATORS:
        raise ValueError("This account has no active A100 or L4 with the requested session name")
    return accelerator


def main():
    from colab_cli.common import state

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("session")
    parser.add_argument("--identity", type=Path, default=Path.home() / ".ssh/colab-h3")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.session):
        parser.error("Invalid session name")
    sessions, assignments = state.sync_sessions()
    local = sessions.get(args.session)
    remote = next((a for a in assignments if local and a.endpoint == local.endpoint), None)
    try:
        accelerator = require_supported_assignment(remote)
    except ValueError as err:
        parser.error(str(err))
    key = args.identity.expanduser().resolve()
    if not key.exists():
        key.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key], check=True)
    cli = shutil.which("colab")
    if not cli:
        parser.error("colab CLI is missing from PATH")
    official_proxy = shlex.join([cli, "ssh", "--proxy-mode", "-s", args.session, "-i", str(key)])
    host = "h3-" + re.sub(r"[^a-zA-Z0-9-]", "-", remote.endpoint)
    ssh_args = ["ssh", "-N", "-i", str(key), "-o", "ProxyCommand=" + official_proxy,
                "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "ExitOnForwardFailure=yes",
                "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3",
                "-o", "StrictHostKeyChecking=accept-new", "-o", f"UserKnownHostsFile={key.parent}/colab-h3-known-hosts",
                "-L", "127.0.0.1:8188:127.0.0.1:8188", "-L", "127.0.0.1:8189:127.0.0.1:8000", "root@" + host]
    print(f"MiMo · {accelerator} · ComfyUI 127.0.0.1:8188 · LightX2V 127.0.0.1:8189", flush=True)
    os.execvp("ssh", ssh_args)


if __name__ == "__main__":
    main()
