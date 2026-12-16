#!/usr/bin/env bash
# Step 04（云端 GPU 第 3 步）：将合并后的 `merged_bf16` 转换为带 imatrix 校准的 `Q4_K_M` GGUF
# ==============================================================================================
# 用法：
#   MERGED_DIR=./qwen3_14b_v7_run/merged_bf16 \
#   IMATRIX_TXT=./bundle/imatrix_calibration.txt \
#   OUT_DIR=./gguf_export \
#   bash scripts/04-cloud-export-gguf.sh
#
# 可选环境变量：
#   LLAMA_CPP_DIR=./llama.cpp          （已有编译好的 llama.cpp 目录则直接复用）
#   EXTRA_QUANT=Q5_K_M                 （若还想顺手多导出一份 Q5_K_M 作对比可设置）
#   KEEP_BF16_GGUF=0                   （默认导出并校验完后清理 29GB 中间 bf16.gguf 省云盘空间）

set -euo pipefail

MERGED_DIR="${MERGED_DIR:-./qwen3_14b_v7_run/merged_bf16}"
IMATRIX_TXT="${IMATRIX_TXT:-./bundle/imatrix_calibration.txt}"
OUT_DIR="${OUT_DIR:-./gguf_export}"
LLAMA_CPP_DIR="${LLAMA_CPP_DIR:-./llama.cpp}"
EXTRA_QUANT="${EXTRA_QUANT:-}"
KEEP_BF16_GGUF="${KEEP_BF16_GGUF:-0}"

if [[ ! -d "$MERGED_DIR" ]]; then
  echo "[Distill-Step04] 错误：找不到合并后的 BF16 模型目录: $MERGED_DIR" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"

# 1. 准备并编译带 CUDA 加速的 llama.cpp（A100 跑 imatrix 仅需约 1-2 分钟）
if [[ ! -x "$LLAMA_CPP_DIR/build/bin/llama-quantize" ]]; then
  if [[ ! -d "$LLAMA_CPP_DIR" ]]; then
    echo "[Distill-Step04] 正在拉取官方 ggml-org/llama.cpp ..."
    git clone --depth 1 https://github.com/ggml-org/llama.cpp.git "$LLAMA_CPP_DIR"
  fi
  echo "[Distill-Step04] 正在编译 llama.cpp（开启 CUDA 加速 imatrix 计算）..."
  CUDA_FLAG="OFF"
  if command -v nvcc >/dev/null 2>&1; then
    CUDA_FLAG="ON"
  fi
  cmake -S "$LLAMA_CPP_DIR" -B "$LLAMA_CPP_DIR/build" \
    -DGGML_CUDA="$CUDA_FLAG" \
    -DLLAMA_BUILD_TESTS=OFF \
    -DLLAMA_BUILD_EXAMPLES=OFF \
    -DCMAKE_BUILD_TYPE=Release
  cmake --build "$LLAMA_CPP_DIR/build" --config Release -j "$(nproc 2>/dev/null || echo 8)" \
    --target llama-quantize llama-imatrix llama-cli
fi

PYTHON_BIN="${PYTHON_BIN:-python3}"
BF16_GGUF="$OUT_DIR/qwen3-14b-v7-stage2-bf16.gguf"
IMATRIX_DAT="$OUT_DIR/qwen3-14b-v7-stage2.imatrix"
Q4KM_GGUF="$OUT_DIR/qwen3-14b-v7-stage2-Q4_K_M.gguf"

# 2. HuggingFace Safetensors -> BF16 GGUF（连同已修补默认 Off-Mode 的 chat_template 一并写入 GGUF 元数据）
echo "[Distill-Step04] 正在将 $MERGED_DIR 转换为无损 BF16 GGUF ..."
"$PYTHON_BIN" "$LLAMA_CPP_DIR/convert_hf_to_gguf.py" \
  "$MERGED_DIR" \
  --outfile "$BF16_GGUF" \
  --outtype bf16

# 3. 计算喜剧分场剧本专属 Importance Matrix（保护台词短句与颜艺符号敏感权重）
IMATRIX_ARGS=()
if [[ -f "$IMATRIX_TXT" ]]; then
  echo "[Distill-Step04] 正在基于 $IMATRIX_TXT 计算 imatrix 重要性矩阵 ..."
  "$LLAMA_CPP_DIR/build/bin/llama-imatrix" \
    -m "$BF16_GGUF" \
    -f "$IMATRIX_TXT" \
    -o "$IMATRIX_DAT" \
    -ngl 99 \
    -c 2048 \
    --chunks 48
  IMATRIX_ARGS=(--imatrix "$IMATRIX_DAT")
else
  echo "[Distill-Step04] 提示：未找到 $IMATRIX_TXT，退回常规 Q4_K_M 量化。"
fi

# 4. 量化导出 Apple M4 16GB 主力权重 Q4_K_M（约 8.7 GB）
echo "[Distill-Step04] 正在量化导出 Apple M4 16GB 甜点规格 Q4_K_M ..."
"$LLAMA_CPP_DIR/build/bin/llama-quantize" \
  "${IMATRIX_ARGS[@]}" \
  "$BF16_GGUF" \
  "$Q4KM_GGUF" \
  Q4_K_M

if [[ -n "$EXTRA_QUANT" ]]; then
  EXTRA_GGUF="$OUT_DIR/qwen3-14b-v7-stage2-${EXTRA_QUANT}.gguf"
  echo "[Distill-Step04] 额外导出对比规格 ${EXTRA_QUANT} -> $EXTRA_GGUF ..."
  "$LLAMA_CPP_DIR/build/bin/llama-quantize" \
    "${IMATRIX_ARGS[@]}" \
    "$BF16_GGUF" \
    "$EXTRA_GGUF" \
    "$EXTRA_QUANT"
fi

if [[ "$KEEP_BF16_GGUF" != "1" ]]; then
  echo "[Distill-Step04] 清理中间 29GB BF16 GGUF 临时文件（设 KEEP_BF16_GGUF=1 可保留）..."
  rm -f "$BF16_GGUF"
fi

# 5. 生成 SHA-256 校验单供下载回 Mac 后核对完整性
(
  cd "$OUT_DIR"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum ./*.gguf ./*.imatrix 2>/dev/null > SHA256SUMS.txt
  else
    shasum -a 256 ./*.gguf ./*.imatrix 2>/dev/null > SHA256SUMS.txt
  fi
)

echo ""
echo "[Distill-Step04] 导出完成！请将以下文件下载回本机 Mac："
ls -lh "$OUT_DIR"/*.gguf "$OUT_DIR"/SHA256SUMS.txt
cat "$OUT_DIR/SHA256SUMS.txt"
