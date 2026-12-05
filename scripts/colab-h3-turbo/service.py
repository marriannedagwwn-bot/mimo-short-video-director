"""Start, inspect, or stop the managed foreground inference process inside Colab."""
import argparse
import json
from pathlib import Path
import signal
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen

import psutil

STATE = Path("/content/mimo-h3-turbo-process.json")
ROOT = Path("/content/drive/MyDrive/MiniMax_H3_Workspace")
PORT = {"comfy": 8188, "native": 8000}
HEALTH = {"comfy": "/system_stats", "native": "/v1/service/metadata"}


def request(backend, route):
    with urlopen(f"http://127.0.0.1:{PORT[backend]}{route}", timeout=4) as response:
        return json.load(response)


def managed():
    if not STATE.is_file():
        return None, None
    record = json.loads(STATE.read_text())
    try:
        proc = psutil.Process(record["pid"])
        if proc.create_time() == record["birth"] and proc.status() != psutil.STATUS_ZOMBIE:
            return record, proc
    except psutil.NoSuchProcess:
        pass
    return record, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["start", "status", "stop"])
    parser.add_argument("backend", nargs="?", choices=list(PORT))
    args = parser.parse_args()
    record, proc = managed()
    if args.action == "start":
        if not args.backend:
            parser.error("start requires a backend")
        if proc:
            raise SystemExit(f"正在运行 {record['backend']}，PID {proc.pid}")
        stage = ROOT / f"lightx2v/{args.backend}-v11-ready.json"
        if not stage.is_file():
            raise SystemExit("请挂载原 Drive 并在 CPU 完成对应权重准备")
        log = Path(f"/content/mimo-turbo-{args.backend}.log")
        with log.open("wb") as stream:
            sub = subprocess.Popen([sys.executable, "-u", str(Path(__file__).with_name("serve.py")), args.backend],
                                   stdout=stream, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True)
        state = {"backend": args.backend, "pid": sub.pid, "birth": psutil.Process(sub.pid).create_time(), "log": str(log)}
        tmp = STATE.with_suffix(".tmp")
        tmp.write_text(json.dumps(state))
        tmp.replace(STATE)
        print("STARTED", state)
        return
    if not proc:
        print("STOPPED", record or "")
        return
    backend = record["backend"]
    try:
        health = request(backend, HEALTH[backend])
    except (URLError, TimeoutError):
        health = None
    if args.action == "status":
        print("READY" if health else "STARTING", backend, proc.pid, round(time.time() - record["birth"], 1))
        return
    if health:
        if backend == "comfy":
            q = request(backend, "/queue")
            active = q["queue_running"] or q["queue_pending"]
        else:
            active = request(backend, "/v1/tasks/queue/status")["active_count"]
        if active:
            raise SystemExit("还有排队或正在执行的任务，请等待完成")
    proc.send_signal(signal.SIGTERM)
    try:
        proc.wait(20)
    except psutil.TimeoutExpired:
        proc.kill()
        proc.wait(10)
    STATE.unlink(missing_ok=True)
    print("STOPPED", backend)


if __name__ == "__main__":
    main()
