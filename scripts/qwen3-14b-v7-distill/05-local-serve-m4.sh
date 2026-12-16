#!/usr/bin/env bash
# Step 05（Mac Apple M4 16GB 本机推理启动器）：本地启动蒸馏后的 Qwen3-14B Stage-2 台本脑
# ======================================================================================
# 无缝对接母题导演台现有的 `qwen4-director-v7-gemini4-hybrid` 混合双脑模式：
#   - Stage-1（选题构思 / 多轮聊天 / 四拍因果蓝图）继续走云端 Gemini 4（`GEMINI_API_KEY`）；
#   - Stage-2（五段蓝图 -> 标准分场台本 + `lintDirectorV7Script` OOC 校验）完全走本机 Metal GPU！
#
# 内存预算（针对 Apple M4 16GB 统一内存精确调优）：
#   - `qwen3-14b-v7-stage2-Q4_K_M.gguf` 权重：约 8.5 GiB
#   - `-c 12288 -np 1 -ctk q8_0 -ctv q8_0` 单槽 12K KV Cache：仅约 1.00 GiB（较 8K 仅多 ~340 MiB，彻底杜绝长资料库/修订稿挤压输出导致截断）
#   - Metal 计算缓冲：约 0.35 GiB -> 合计约 9.85 GiB，不挤爆 macOS Swap！
#   - 注意：写完剧本进入分镜画布若要在本机跑本地 FLUX 生图或本地 H3 视频，先执行 `--stop` 释放这 9.5 GiB 内存。
#
# 用法：
#   bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh /path/to/qwen3-14b-v7-stage2-Q4_K_M.gguf
#   bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh --status
#   bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh --stop

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
RUNTIME_DIR="$REPO_ROOT/runtime/local-qwen3-14b-v7"
PID_FILE="$RUNTIME_DIR/llama-server.pid"
LOG_FILE="$RUNTIME_DIR/llama-server.log"

HOST="${LOCAL_V7_HOST:-127.0.0.1}"
PORT="${LOCAL_V7_PORT:-8081}"
CTX_SIZE="${LOCAL_V7_CTX:-12288}"
MODEL_ALIAS="${DIRECTOR_V7_LORA_MODEL:-qwen4-director-v7-lora}"
LLAMA_SERVER_BIN="${LLAMA_SERVER_BIN:-}"
if [[ -z "$LLAMA_SERVER_BIN" ]]; then
  if command -v llama-server >/dev/null 2>&1; then
    LLAMA_SERVER_BIN="llama-server"
  elif [[ -x "/opt/homebrew/bin/llama-server" ]]; then
    LLAMA_SERVER_BIN="/opt/homebrew/bin/llama-server"
  elif [[ -x "/Volumes/MacOS/Codex输出/2026-12-02/26B选题训练/工具/llama-b12919/llama-server" ]]; then
    LLAMA_SERVER_BIN="/Volumes/MacOS/Codex输出/2026-12-02/26B选题训练/工具/llama-b12919/llama-server"
  else
    LLAMA_SERVER_BIN="llama-server"
  fi
fi
DEFAULT_MODEL_PATH="$REPO_ROOT/models/qwen3-14b-v7-stage2-Q4_K_M.gguf"

mkdir -p "$RUNTIME_DIR"

is_running() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

case "${1:-}" in
  --stop)
    if is_running; then
      pid="$(cat "$PID_FILE")"
      echo "[Local-V7-14B] 正在停止本机 llama-server (PID=$pid) 以释放统一内存 ..."
      kill "$pid" 2>/dev/null || true
      for _ in {1..20}; do
        if ! kill -0 "$pid" 2>/dev/null; then
          break
        fi
        sleep 0.25
      done
      rm -f "$PID_FILE"
      echo "[Local-V7-14B] 已停止，约 9.5 GiB 统一内存已释放（现在可安心运行本地生图/生视频）。"
    else
      rm -f "$PID_FILE"
      echo "[Local-V7-14B] 当前没有正在运行的本机 llama-server。"
    fi
    exit 0
    ;;
  --status)
    if is_running; then
      pid="$(cat "$PID_FILE")"
      echo "[Local-V7-14B] 运行中 (PID=$pid) -> http://${HOST}:${PORT}/v1 (alias=${MODEL_ALIAS})"
      echo "  日志文件: $LOG_FILE"
    else
      echo "[Local-V7-14B] 未运行。"
    fi
    exit 0
    ;;
  --help|-h)
    sed -n '2,20p' "${BASH_SOURCE[0]}"
    exit 0
    ;;
esac

MODEL_PATH="${1:-${LOCAL_V7_GGUF:-$DEFAULT_MODEL_PATH}}"
if [[ ! -f "$MODEL_PATH" ]]; then
  echo "[Local-V7-14B] 未找到 GGUF 模型文件: $MODEL_PATH" >&2
  echo "用法: bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh /path/to/qwen3-14b-v7-stage2-Q4_K_M.gguf" >&2
  echo "（或将模型放到默认位置: $DEFAULT_MODEL_PATH）" >&2
  exit 1
fi

if ! command -v "$LLAMA_SERVER_BIN" >/dev/null 2>&1; then
  echo "[Local-V7-14B] 未检测到 llama-server，请先用 Homebrew 安装：brew install llama.cpp" >&2
  exit 1
fi

if is_running; then
  pid="$(cat "$PID_FILE")"
  echo "[Local-V7-14B] 已经在运行中 (PID=$pid) -> http://${HOST}:${PORT}/v1"
  exit 0
fi

# 检查当前 llama-server 是否支持 --reasoning off 与 --reasoning-budget 0（双保险禁 <think>）
EXTRA_FLAGS=()
HELP_OUT="$("$LLAMA_SERVER_BIN" --help 2>&1 || true)"
if printf '%s' "$HELP_OUT" | grep -q -- "--reasoning "; then
  EXTRA_FLAGS+=(--reasoning off)
fi
if printf '%s' "$HELP_OUT" | grep -q -- "--reasoning-budget"; then
  EXTRA_FLAGS+=(--reasoning-budget 0)
fi

echo "[Local-V7-14B] 正在 Apple M4 Metal 上加载 $(basename "$MODEL_PATH") ..."
nohup "$LLAMA_SERVER_BIN" \
  -m "$MODEL_PATH" \
  --alias "$MODEL_ALIAS" \
  --host "$HOST" \
  --port "$PORT" \
  -ngl 99 \
  -c "$CTX_SIZE" \
  -np 1 \
  -fa on \
  -ctk q8_0 \
  -ctv q8_0 \
  --metrics \
  "${EXTRA_FLAGS[@]}" \
  >"$LOG_FILE" 2>&1 &

SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

echo "[Local-V7-14B] 已后台启动 (PID=$SERVER_PID)，日志：$LOG_FILE"
echo ""
echo "确认本机导演台 .env 包含以下两项后重启导演台，即可在「模型设置 -> 故事规划」使用 qwen4-director-v7-gemini4-hybrid："
echo "  DIRECTOR_V7_BASE_URL=http://${HOST}:${PORT}/v1"
echo "  DIRECTOR_V7_MODEL=qwen4-director-v7-gemini4-hybrid"
echo ""
echo "写完剧本进画布跑本地生图/生视频前，可随时释放内存："
echo "  bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh --stop"
