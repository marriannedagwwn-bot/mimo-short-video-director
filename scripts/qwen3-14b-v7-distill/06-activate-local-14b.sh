#!/usr/bin/env bash
# Step 06（本机 12 线程并发 2MB 小分片断点续传 + SHA-256 校验 + M4 本地 14B 启动 + 切换 .env）：
# 修复了单连接 16MB 分片在低速节点下 120 秒超时丢分片的问题：
# - 直接优先下载主模型 qwen3-14b-v7-stage2-Q4_K_M.gguf（跳过非必需的 454MB LoRA 备份以节省时间）；
# - 采用 2 MiB 微小分片 + 12 线程并发 Range 拉取 + 块级位图断点续传（任一 2MB 落盘即永久保存，绝不白下）。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MODELS_DIR="$REPO_ROOT/models"
BACKUP_DIR="$REPO_ROOT/reports/model-backups-2026-12-12"
TARGET_GGUF="$MODELS_DIR/qwen3-14b-v7-stage2-Q4_K_M.gguf"
SUMS_FILE="$BACKUP_DIR/SHA256SUMS.txt"
EXPECTED_SHA="5ad17528a67eb3d0cc10fb4c44dc986769f9a8fbbbc5e315426f215ed36ba300"
WORKERS="${DOWNLOAD_WORKERS:-12}"

mkdir -p "$MODELS_DIR" "$BACKUP_DIR"

# 清理上次单线程尝试留下的 0B 临时文件
rm -f "$BACKUP_DIR"/qwen3-14b-v7-distill-lora.tar.gz.*.part \
      "$BACKUP_DIR"/qwen3-14b-v7-distill-lora.tar.gz.part \
      "$BACKUP_DIR"/qwen3-14b-v7-distill-lora.tar.gz.chunk

if [[ ! -f "$TARGET_GGUF" && -f "$HOME/Downloads/qwen3-14b-v7-stage2-Q4_K_M.gguf" ]]; then
  echo "[Activate-14B] 检测到 ~/Downloads/qwen3-14b-v7-stage2-Q4_K_M.gguf，正在移入 $TARGET_GGUF ..."
  mv "$HOME/Downloads/qwen3-14b-v7-stage2-Q4_K_M.gguf" "$TARGET_GGUF"
  rm -f "$MODELS_DIR"/*.gguf.part "$MODELS_DIR"/*.gguf.blocks "$MODELS_DIR"/.blk_*
fi

if [[ -f "$SUMS_FILE" ]]; then
  PARSED_SHA="$(awk '/qwen3-14b-v7-stage2-Q4_K_M\.gguf/ {print $1}' "$SUMS_FILE" | head -n 1)"
  if [[ -n "$PARSED_SHA" ]]; then
    EXPECTED_SHA="$PARSED_SHA"
  fi
fi

if [[ ! -f "$TARGET_GGUF" ]]; then
  echo "[Activate-14B] 启动 ${WORKERS} 线程 × 2 MiB 小分片并发高速拉取 ..."
  python3 -u - "$REPO_ROOT/.env" "$TARGET_GGUF" "$EXPECTED_SHA" "$WORKERS" <<'PY'
import concurrent.futures, hashlib, math, os, pathlib, re, subprocess, sys, tempfile, threading, time

env_path, gguf_dst, expected_sha, workers_str = sys.argv[1:5]
workers = max(1, min(24, int(workers_str)))

env_map = {}
if os.path.isfile(env_path):
    for ln in pathlib.Path(env_path).read_text(encoding="utf-8").splitlines():
        s = ln.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        env_map[k.strip()] = v.strip().strip('"').strip("'")

base_url = os.environ.get("DIRECTOR_V7_BASE_URL") or env_map.get("DIRECTOR_V7_BASE_URL", "")
api_key = os.environ.get("DIRECTOR_V7_API_KEY") or env_map.get("DIRECTOR_V7_API_KEY", "")
if not base_url or "127.0.0.1:8081" in base_url:
    sys.exit("错误：.env 中未找到有效的云端 DIRECTOR_V7_BASE_URL。")

origin = re.sub(r"/v1/?$", "", base_url.strip().rstrip("/"))

proxy_url = (
    os.environ.get("HTTPS_PROXY")
    or os.environ.get("https_proxy")
    or os.environ.get("HTTP_PROXY")
    or os.environ.get("http_proxy")
    or os.environ.get("ALL_PROXY")
    or os.environ.get("all_proxy")
    or ""
).strip()

if not proxy_url:
    try:
        sc = subprocess.check_output(["scutil", "--proxy"], text=True)
        kv = dict(re.findall(r"^\s*([A-Za-z0-9]+)\s*:\s*(.+?)\s*$", sc, flags=re.M))
        if kv.get("HTTPSEnable") == "1" and kv.get("HTTPSProxy") and kv.get("HTTPSPort"):
            proxy_url = f"http://{kv['HTTPSProxy']}:{kv['HTTPSPort']}"
        elif kv.get("HTTPEnable") == "1" and kv.get("HTTPProxy") and kv.get("HTTPPort"):
            proxy_url = f"http://{kv['HTTPProxy']}:{kv['HTTPPort']}"
        elif kv.get("SOCKSEnable") == "1" and kv.get("SOCKSProxy") and kv.get("SOCKSPort"):
            proxy_url = f"socks5h://{kv['SOCKSProxy']}:{kv['SOCKSPort']}"
    except Exception:
        pass

print(f"[Activate-14B] 云端源: {origin} | 代理: {proxy_url or '直连/TUN'} | 并发线程: {workers}")

def curl_base():
    cmd = ["curl", "-fsS", "--http1.1", "--connect-timeout", "15"]
    if proxy_url:
        cmd.extend(["-x", proxy_url])
    if api_key:
        cmd.extend(["-H", f"Authorization: Bearer {api_key}"])
    return cmd

remote_name = "qwen3-14b-v7-stage2-Q4_K_M.gguf"
url = f"{origin}/{remote_name}"

hdr = ""
for att in range(1, 6):
    try:
        hdr = subprocess.check_output(curl_base() + ["-I", "--max-time", "25", url], text=True)
        break
    except Exception as exc:
        if att == 5:
            sys.exit(f"无法连接云端下载服务（请确认 Colab 未关闭且代理节点可用）: {exc}")
        time.sleep(2 * att)

m = re.search(r"(?im)^content-length:\s*(\d+)", hdr)
if not m:
    sys.exit("未获取到文件大小 Content-Length")
total = int(m.group(1))

CHUNK = 2 * 1024 * 1024  # 2 MiB 微小分片，即使单线程 50 KB/s 也只需 40 秒，绝不卡 120s 超时
num_blocks = math.ceil(total / CHUNK)

dst = pathlib.Path(gguf_dst)
part_path = dst.with_suffix(".gguf.part")
bmap_path = dst.with_suffix(".gguf.blocks")

fd = os.open(str(part_path), os.O_CREAT | os.O_RDWR, 0o644)
os.ftruncate(fd, total)

if bmap_path.is_file() and bmap_path.stat().st_size == num_blocks:
    bmap = bytearray(bmap_path.read_bytes())
else:
    bmap = bytearray(num_blocks)
    bmap_path.write_bytes(bmap)

pending = [i for i in range(num_blocks) if bmap[i] == 0]
already_bytes = sum(
    min(CHUNK, total - i * CHUNK) for i in range(num_blocks) if bmap[i] == 1
)
print(
    f"[Activate-14B] 主模型总大小 {total / 1073741824:.2f} GiB（共 {num_blocks} 个 2MiB 分块，已完成 {num_blocks - len(pending)} 块 / {already_bytes / 1048576:.1f} MiB）"
)

lock = threading.Lock()
state = {"done_bytes": already_bytes, "new_bytes": 0, "done_blocks": num_blocks - len(pending), "last_print": 0.0}
t0 = time.time()

def fetch_block(idx: int) -> None:
    start = idx * CHUNK
    end = min(total - 1, start + CHUNK - 1)
    want = end - start + 1
    for att in range(1, 12):
        with tempfile.NamedTemporaryFile(dir=str(dst.parent), prefix=f".blk_{idx}_", delete=False) as tf:
            tmp_name = tf.name
        try:
            subprocess.check_call(
                curl_base()
                + [
                    "--speed-limit", "2048",
                    "--speed-time", "30",
                    "--max-time", "180",
                    "-H", f"Range: bytes={start}-{end}",
                    "-o", tmp_name,
                    url,
                ],
                stderr=subprocess.DEVNULL if att < 4 else None,
            )
            data = pathlib.Path(tmp_name).read_bytes()
            if len(data) == want:
                os.pwrite(fd, data, start)
                with lock:
                    bmap[idx] = 1
                    bmap_path.write_bytes(bmap)
                    state["done_bytes"] += want
                    state["new_bytes"] += want
                    state["done_blocks"] += 1
                    now = time.time()
                    if now - state["last_print"] >= 2.0 or state["done_blocks"] == num_blocks:
                        state["last_print"] = now
                        el = max(0.1, now - t0)
                        spd = state["new_bytes"] / 1048576 / el
                        rem = max(0, total - state["done_bytes"]) / 1048576 / max(0.05, spd)
                        pct = state["done_bytes"] * 100.0 / total
                        print(
                            f"  进度: {state['done_bytes']/1073741824:.2f}/{total/1073741824:.2f} GiB "
                            f"({pct:.1f}%, {state['done_blocks']}/{num_blocks} 块) | "
                            f"速度: {spd:.2f} MiB/s | 预计剩余: {rem/60:.1f} 分钟"
                        )
                return
        except Exception:
            pass
        finally:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
        time.sleep(min(12, 1.2 * att))
    raise RuntimeError(f"分块 {idx} ({start}-{end}) 多次重试仍失败；切换更快代理节点后重跑本脚本可无缝续传！")

try:
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(fetch_block, idx) for idx in pending]
        for f in concurrent.futures.as_completed(futs):
            f.result()
finally:
    os.fsync(fd)
    os.close(fd)

print("[Activate-14B] 分块全部落盘，正在进行完整文件 SHA-256 校验 ...")
h = hashlib.sha256()
with part_path.open("rb") as f:
    for blk in iter(lambda: f.read(8 * 1024 * 1024), b""):
        h.update(blk)
got = h.hexdigest()
if expected_sha and got != expected_sha:
    sys.exit(f"SHA-256 校验失败: 期望 {expected_sha}, 实际 {got}")

part_path.replace(dst)
bmap_path.unlink(missing_ok=True)
print(f"[Activate-14B] 下载并校验通过: {got}")
PY
fi

echo "[Activate-14B] 正在核对主模型 SHA-256 ..."
ACTUAL_SHA="$(shasum -a 256 "$TARGET_GGUF" | awk '{print $1}')"
if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
  echo "[Activate-14B] SHA-256 校验不匹配！期望 $EXPECTED_SHA，实际 $ACTUAL_SHA" >&2
  exit 1
fi
echo "[Activate-14B] SHA-256 校验通过: $ACTUAL_SHA"

bash "$SCRIPT_DIR/05-local-serve-m4.sh" "$TARGET_GGUF"

echo "[Activate-14B] 正在等待本机 llama-server (127.0.0.1:8081) 就绪 ..."
for _ in {1..45}; do
  if curl -fsS "http://127.0.0.1:8081/v1/models" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
curl -fsS "http://127.0.0.1:8081/v1/models" >/dev/null
echo "[Activate-14B] 本机 M4 Metal 推理服务已就绪！"

ENV_FILE="$REPO_ROOT/.env"
if [[ -f "$ENV_FILE" ]]; then
  python3 - "$ENV_FILE" <<'PY'
import pathlib, re, sys
p = pathlib.Path(sys.argv[1])
lines = p.read_text(encoding="utf-8").splitlines()
updated_url = False
updated_mod = False
out = []
for ln in lines:
    if re.match(r"^\s*DIRECTOR_V7_BASE_URL\s*=", ln):
        out.append("DIRECTOR_V7_BASE_URL=http://127.0.0.1:8081/v1")
        updated_url = True
    elif re.match(r"^\s*DIRECTOR_V7_MODEL\s*=", ln):
        out.append("DIRECTOR_V7_MODEL=qwen4-director-v7-gemini4-hybrid")
        updated_mod = True
    else:
        out.append(ln)
if not updated_url:
    out.append("DIRECTOR_V7_BASE_URL=http://127.0.0.1:8081/v1")
if not updated_mod:
    out.append("DIRECTOR_V7_MODEL=qwen4-director-v7-gemini4-hybrid")
p.write_text("\n".join(out) + "\n", encoding="utf-8")
PY
  if [[ -f "$REPO_ROOT/server.js" ]]; then
    touch "$REPO_ROOT/server.js"
  fi
  echo "[Activate-14B] 已将 .env 中的 DIRECTOR_V7_BASE_URL 切换至 http://127.0.0.1:8081/v1"
fi

echo ""
echo "✅ 全部就绪！现在可以放心断开并关闭 Google Colab 的云端显卡了。"
