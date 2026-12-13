#!/usr/bin/env bash
# ==============================================================================
# AutoDL / RunPod 常驻部署一键启动脚本（vLLM Multi-LoRA 或单卡 80GB 双脑服务）
# ==============================================================================
# 用法：
#   MODE=vllm_fp8 bash scripts/qwen4-director-v7/vllm_start.sh   # 单卡 80GB H800/H100/4090集群（FP8 全卡驻留，~100 tok/s，15秒出片）
#   MODE=vllm_bnb bash scripts/qwen4-director-v7/vllm_start.sh   # 单卡 80GB A100（BitsAndBytes 全卡驻留 + vLLM 融合 MoE）
#   MODE=vllm     bash scripts/qwen4-director-v7/vllm_start.sh   # >=120GB 显存（H200 / 双卡 A100 80G TP_SIZE=2 原生 BF16）
#   MODE=ple80    bash scripts/qwen4-director-v7/vllm_start.sh   # 单卡 80GB A100（HF + Triton FLA + 仅词表查表 CPU 卸载）
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${MODE:-vllm}"
MODEL_DIR="${DIRECTOR_V7_MODEL_DIR:-/root/autodl-tmp/qwen4-35b/model}"
LORA_DIR="${DIRECTOR_V7_LORA_DIR:-/root/autodl-tmp/qwen4-35b/checkpoint-epoch4}"
LORA_ARCHIVE="${DIRECTOR_V7_LORA_ARCHIVE:-/root/autodl-tmp/qwen4-35b-v7-split-mode-lora.tar.gz}"
HOST="${DIRECTOR_V7_HOST:-0.0.0.0}"
PORT="${DIRECTOR_V7_PORT:-8000}"
API_KEY="${DIRECTOR_V7_API_KEY:-}"
TP_SIZE="${TP_SIZE:-1}"

if [[ ! -f "${LORA_DIR}/adapter_model.safetensors" && -f "${LORA_ARCHIVE}" ]]; then
  echo "[DirectorV7] Unpacking ${LORA_ARCHIVE} ..."
  mkdir -p "$(dirname "${LORA_DIR}")"
  tar -xzf "${LORA_ARCHIVE}" -C "$(dirname "${LORA_DIR}")"
fi

if [[ ! -f "${LORA_DIR}/adapter_model.safetensors" ]]; then
  echo "[DirectorV7] ERROR: V7 LoRA adapter not found at ${LORA_DIR}" >&2
  exit 1
fi

if [[ "${MODE}" == "ple80" ]]; then
  echo "[DirectorV7] Starting single-80GB CPU-PLE Dual-Brain Server on ${HOST}:${PORT} ..."
  exec python3 "${SCRIPT_DIR}/serve_dual_brain.py" \
    --model_dir "${MODEL_DIR}" \
    --lora_dir "${LORA_DIR}" \
    --host "${HOST}" \
    --port "${PORT}" \
    --api_key "${API_KEY}"
fi

echo "[DirectorV7] Starting vLLM Multi-LoRA Server (MODE=${MODE}, Base + V7 LoRA) on ${HOST}:${PORT} (TP=${TP_SIZE}) ..."
AUTH_ARGS=()
if [[ -n "${API_KEY}" ]]; then
  AUTH_ARGS=(--api-key "${API_KEY}")
fi

QUANT_ARGS=()
if [[ "${MODE}" == "vllm_fp8" ]]; then
  QUANT_ARGS=(--quantization fp8)
elif [[ "${MODE}" == "vllm_bnb" ]]; then
  QUANT_ARGS=(--quantization bitsandbytes --load-format bitsandbytes)
fi

exec vllm serve "${MODEL_DIR}" \
  --served-model-name qwen4-director-v7-base \
  --host "${HOST}" \
  --port "${PORT}" \
  --dtype bfloat16 \
  --tensor-parallel-size "${TP_SIZE}" \
  --max-model-len 16384 \
  --enable-lora \
  --max-lora-rank 32 \
  --lora-modules "qwen4-director-v7-lora=${LORA_DIR}" \
  "${QUANT_ARGS[@]}" \
  "${AUTH_ARGS[@]}"
