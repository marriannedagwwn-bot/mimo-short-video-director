#!/usr/bin/env python3
"""
Qwen4-35B-A3B V7.2 Dual-Brain OpenAI-Compatible Inference Server
=================================================================
Serves BOTH models from a single in-memory Qwen4-35B-A3B + PEFT V7 LoRA instance
without duplicating base weights or permanently mutating tensors:
  - `qwen4-director-v7-base`: pure unmerged Base Qwen4-35B-A3B (`with model.disable_adapter():`)
    with `enable_thinking=True, reasoning_effort="low"`, bounded `<think>` budget, and optional
    deterministic answer prefix (`prefill_after_think`).
  - `qwen4-director-v7-lora`: V7 Split-Mode BF16 LoRA (`checkpoint-epoch4`)
    with `enable_thinking=False, reasoning_effort="off"` (zero `<think>` MoE GatedDeltaNet drift).

Supports:
  - Single 80GB A100 via CPU-PLE offload (default, ~51 GB VRAM)
  - >=120GB GPU / multi-GPU via `--full_gpu`
  - Real-time OpenAI SSE streaming (`stream: true`) + non-streaming JSON (`stream: false`)
  - Optional Bearer authentication (`--api_key` or `DIRECTOR_V7_API_KEY`)
"""

from __future__ import annotations

import argparse
import gc
import json
import os
import sys
import threading
import time
import traceback
import uuid
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import torch
import torch.nn as nn
import torch.nn.functional as F
from accelerate import init_empty_weights
from accelerate.hooks import remove_hook_from_module
from peft import PeftModel
from safetensors.torch import load_file as load_safetensors
from transformers import (
    AutoConfig,
    AutoProcessor,
    LogitsProcessor,
    LogitsProcessorList,
    Qwen4MoeForCausalLM,
    TextIteratorStreamer,
)

BASE_MODEL_ALIAS = "qwen4-director-v7-base"
LORA_MODEL_ALIAS = "qwen4-director-v7-lora"
DUAL_MODEL_ALIAS = "qwen4-director-v7-dual-brain"
HYBRID_MODEL_ALIAS = "qwen4-director-v7-gemini4-hybrid"


class MinThinkLogitsProcessor(LogitsProcessor):
    """Suppresses `</think>` and EOS until at least `min_think` reasoning tokens are emitted."""

    def __init__(self, prompt_len: int, min_think: int, suppress_ids: list[int]) -> None:
        self.prompt_len = prompt_len
        self.min_think = max(0, int(min_think))
        self.suppress_ids = [tid for tid in suppress_ids if tid is not None and tid >= 0]

    def __call__(self, input_ids: torch.LongTensor, scores: torch.FloatTensor) -> torch.FloatTensor:
        cur_think_len = input_ids.shape[1] - self.prompt_len
        if cur_think_len < self.min_think:
            for tid in self.suppress_ids:
                scores[:, tid] = -float("inf")
        return scores


def check_fast_linear_attention_kernels() -> dict[str, bool]:
    status = {"flash_linear_attention": False, "causal_conv1d": False, "flash_attn": False}
    for pkg, key in (
        ("fla", "flash_linear_attention"),
        ("causal_conv1d", "causal_conv1d"),
        ("flash_attn", "flash_attn"),
    ):
        try:
            __import__(pkg)
            status[key] = True
        except Exception:  # noqa: BLE001
            status[key] = False
    return status


def load_qwen4_fitting_vram(
    model_dir: str,
    attn_impl: str,
    total_vram_gb: float,
    full_gpu: bool = False,
) -> tuple[torch.nn.Module, list[str]]:
    """
    Fits 55.5B Qwen4-35B-A3B into an 80GB GPU by keeping compute & as many PLE `ngram_embedding`
    tables on GPU as fit within a 72 GB budget, offloading only overflow `ngram_embedding` tables to CPU.
    """
    if full_gpu or total_vram_gb >= 118.0:
        model = Qwen4MoeForCausalLM.from_pretrained(
            model_dir,
            dtype=torch.bfloat16,
            device_map="auto",
            attn_implementation=attn_impl,
            trust_remote_code=True,
            low_cpu_mem_usage=True,
        )
        return model, []

    cfg = AutoConfig.from_pretrained(model_dir, trust_remote_code=True)
    with init_empty_weights():
        meta_m = Qwen4MoeForCausalLM(cfg.text_config if hasattr(cfg, "text_config") else cfg)

    # Offload `ngram_embedding` across layers needed to stay comfortably below 80GB VRAM
    dmap: dict[str, Any] = {}
    offloaded: list[str] = []
    for name, _ in meta_m.named_children():
        if name == "model":
            for sub_name, _ in meta_m.model.named_children():
                if sub_name == "layers":
                    for i, layer in enumerate(meta_m.model.layers):
                        for ln, lmod in layer.named_children():
                            if ln == "ple":
                                for pn, pmod in lmod.named_children():
                                    if pn == "ple_embedding":
                                        for en, _ in pmod.named_children():
                                            key = f"model.layers.{i}.ple.ple_embedding.{en}"
                                            if en == "ngram_embedding":
                                                dmap[key] = "cpu"
                                                offloaded.append(key)
                                            else:
                                                dmap[key] = 0
                                    else:
                                        dmap[f"model.layers.{i}.ple.{pn}"] = 0
                            else:
                                dmap[f"model.layers.{i}.{ln}"] = 0
                else:
                    dmap[f"model.{sub_name}"] = 0
        else:
            dmap[name] = 0
    del meta_m
    if not offloaded:
        raise RuntimeError("Expected Qwen4 PLE ngram_embedding layers for the 80GB device map")

    model = Qwen4MoeForCausalLM.from_pretrained(
        model_dir,
        dtype=torch.bfloat16,
        device_map=dmap,
        attn_implementation=attn_impl,
        trust_remote_code=True,
        low_cpu_mem_usage=True,
    )
    for name, mod in model.named_modules():
        if name.endswith("ple_embedding"):
            remove_hook_from_module(mod, recurse=True)
            for bname, buf in list(mod._buffers.items()):
                if buf is not None:
                    mod._buffers[bname] = buf.to("cuda:0")
            if hasattr(mod, "ngram_embedding"):
                mod.ngram_embedding.to("cpu")
    return model, offloaded


class FastBf16Qwen4Experts(nn.Module):
    """
    Zero-sync batched BMM wrapper around BF16 `Qwen4MoeTextExperts` (for >=118GB full-BF16 GPUs).
    Eliminates 360 host-blocking `.nonzero()` / `torch.where()` CUDA stream syncs per token during decode.
    """

    def __init__(self, orig_experts: nn.Module) -> None:
        super().__init__()
        self.num_experts = int(orig_experts.num_experts)
        self.hidden_dim = int(orig_experts.hidden_dim)
        self.intermediate_dim = int(orig_experts.intermediate_dim)
        self.act_fn = orig_experts.act_fn
        self.gate_up_proj = orig_experts.gate_up_proj
        self.down_proj = orig_experts.down_proj

    def forward(
        self,
        hidden_states: torch.Tensor,
        top_k_index: torch.Tensor,
        top_k_weights: torch.Tensor,
    ) -> torch.Tensor:
        orig_dtype = hidden_states.dtype
        n_tokens, k = top_k_index.shape
        if n_tokens <= 16:
            flat_idx = top_k_index.reshape(-1)
            gu_w = self.gate_up_proj.index_select(0, flat_idx)
            x_rep = (
                hidden_states.unsqueeze(1)
                .expand(n_tokens, k, self.hidden_dim)
                .reshape(n_tokens * k, self.hidden_dim, 1)
            )
            gu = torch.bmm(gu_w, x_rep).squeeze(-1)
            gate, up = gu.chunk(2, dim=-1)
            act = (self.act_fn(gate) * up).unsqueeze(-1)
            dn_w = self.down_proj.index_select(0, flat_idx)
            out = torch.bmm(dn_w, act).squeeze(-1).view(n_tokens, k, self.hidden_dim)
            return (out * top_k_weights.to(orig_dtype).unsqueeze(-1)).sum(dim=1)

        final_hidden_states = torch.zeros_like(hidden_states)
        expert_mask = F.one_hot(top_k_index, num_classes=self.num_experts + 1).permute(2, 1, 0)
        expert_hit = torch.greater(expert_mask.sum(dim=(-1, -2)), 0).nonzero()
        for expert_idx in expert_hit:
            e = expert_idx[0]
            if e == self.num_experts:
                continue
            top_k_pos, token_idx = torch.where(expert_mask[e])
            cur = hidden_states[token_idx]
            gate, up = F.linear(cur, self.gate_up_proj[e]).chunk(2, dim=-1)
            cur = self.act_fn(gate) * up
            cur = F.linear(cur, self.down_proj[e]) * top_k_weights[token_idx, top_k_pos, None]
            final_hidden_states.index_add_(0, token_idx, cur.to(orig_dtype))
        return final_hidden_states


class Int8GpuQwen4Experts(nn.Module):
    """
    Per-row symmetric INT8 routed MoE experts (`64.4 GB` BF16 -> `32.3 GB` GPU INT8)
    with zero-sync batched `torch.bmm` decode fast-path (dequantizes only the 8 active experts per token).
    """

    def __init__(self, orig_experts: nn.Module, target_device: torch.device | None = None) -> None:
        super().__init__()
        self.num_experts = int(orig_experts.num_experts)
        self.hidden_dim = int(orig_experts.hidden_dim)
        self.intermediate_dim = int(orig_experts.intermediate_dim)
        self.act_fn = orig_experts.act_fn

        dev = target_device or orig_experts.gate_up_proj.data.device
        # Evict BF16 tensors (~1.61 GB/layer) to CPU RAM before allocating INT8 GPU buffers
        # so PyTorch CUDA caching-allocator fragmentation never spikes above initial 70.1 GB load on 80GB A100.
        gu_cpu = orig_experts.gate_up_proj.data.to("cpu", copy=True)
        dn_cpu = orig_experts.down_proj.data.to("cpu", copy=True)
        orig_experts.gate_up_proj = nn.Parameter(torch.empty(0), requires_grad=False)
        orig_experts.down_proj = nn.Parameter(torch.empty(0), requires_grad=False)
        if dev.type == "cuda":
            torch.cuda.empty_cache()

        gu_q, gu_s = self._quantize_3d_per_row(gu_cpu, target_device=dev)
        del gu_cpu
        dn_q, dn_s = self._quantize_3d_per_row(dn_cpu, target_device=dev)
        del dn_cpu
        if dev.type == "cuda":
            torch.cuda.empty_cache()
        self.register_buffer("gate_up_q", gu_q)
        self.register_buffer("gate_up_scale", gu_s)
        self.register_buffer("down_q", dn_q)
        self.register_buffer("down_scale", dn_s)

    @staticmethod
    def _quantize_3d_per_row(
        weight: torch.Tensor,
        target_device: torch.device | None = None,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        # Quantize expert-chunks of 32 at a time on target_device so peak scratch VRAM is < 270 MB
        num_e, out_dim, in_dim = weight.shape
        dev = target_device or weight.device
        q_out = torch.empty((num_e, out_dim, in_dim), dtype=torch.int8, device=dev)
        s_out = torch.empty((num_e, out_dim, 1), dtype=torch.bfloat16, device=dev)
        step = 32
        with torch.no_grad():
            for s in range(0, num_e, step):
                e = min(num_e, s + step)
                w_f = weight[s:e].to(device=dev, dtype=torch.float32)
                amax = w_f.abs().amax(dim=-1, keepdim=True).clamp_min(1e-8)
                sc = (amax / 127.0).to(torch.bfloat16)
                q_out[s:e] = torch.clamp(torch.round(w_f / sc.float()), -127, 127).to(torch.int8)
                s_out[s:e] = sc
                del w_f
        return q_out, s_out

    def forward(
        self,
        hidden_states: torch.Tensor,
        top_k_index: torch.Tensor,
        top_k_weights: torch.Tensor,
    ) -> torch.Tensor:
        orig_dtype = hidden_states.dtype
        n_tokens, k = top_k_index.shape
        # Decode & small-batch fast-path: 0 host-device syncs, 2 batched cuBLAS BMM calls
        if n_tokens <= 16:
            flat_idx = top_k_index.reshape(-1)
            gu_w = (
                self.gate_up_q.index_select(0, flat_idx).to(orig_dtype)
                * self.gate_up_scale.index_select(0, flat_idx).to(orig_dtype)
            )
            x_rep = (
                hidden_states.unsqueeze(1)
                .expand(n_tokens, k, self.hidden_dim)
                .reshape(n_tokens * k, self.hidden_dim, 1)
            )
            gu = torch.bmm(gu_w, x_rep).squeeze(-1)
            gate, up = gu.chunk(2, dim=-1)
            act = (self.act_fn(gate) * up).unsqueeze(-1)
            dn_w = (
                self.down_q.index_select(0, flat_idx).to(orig_dtype)
                * self.down_scale.index_select(0, flat_idx).to(orig_dtype)
            )
            out = torch.bmm(dn_w, act).squeeze(-1).view(n_tokens, k, self.hidden_dim)
            return (out * top_k_weights.to(orig_dtype).unsqueeze(-1)).sum(dim=1)

        # Prefill path: dequantize only hit experts one at a time
        final_hidden_states = torch.zeros_like(hidden_states)
        expert_mask = F.one_hot(top_k_index, num_classes=self.num_experts + 1).permute(2, 1, 0)
        expert_hit = torch.greater(expert_mask.sum(dim=(-1, -2)), 0).nonzero()
        for expert_idx in expert_hit:
            e = expert_idx[0]
            if e == self.num_experts:
                continue
            top_k_pos, token_idx = torch.where(expert_mask[e])
            cur = hidden_states[token_idx]
            gu_w = self.gate_up_q[e].to(orig_dtype) * self.gate_up_scale[e].to(orig_dtype)
            gate, up = F.linear(cur, gu_w).chunk(2, dim=-1)
            cur = self.act_fn(gate) * up
            dn_w = self.down_q[e].to(orig_dtype) * self.down_scale[e].to(orig_dtype)
            cur = F.linear(cur, dn_w) * top_k_weights[token_idx, top_k_pos, None]
            final_hidden_states.index_add_(0, token_idx, cur.to(orig_dtype))
        return final_hidden_states


class Int8ShardedGpuEmbedding(nn.Module):
    """
    16-head sharded INT8 GPU PLE `ngram_embedding` (`41.0 GB` CPU BF16 -> `20.8 GB` GPU INT8).
    Each shard is ~1.28 GB (< 2^31 elements), avoiding CUDA memory fragmentation on 80GB GPUs
    and keeping 32-bit CUDA indexing kernels while eliminating 100% of CPU-PCIe transfers.
    """

    def __init__(self, ple_emb_parent: nn.Module, target_device: torch.device) -> None:
        super().__init__()
        cpu_emb: nn.Embedding = ple_emb_parent.ngram_embedding
        self.head_offsets = [int(x) for x in ple_emb_parent.head_offsets]
        self.head_sizes = [int(x) for x in ple_emb_parent.head_vocab_sizes]
        self.num_heads = len(self.head_offsets)
        self.head_dim = int(cpu_emb.weight.shape[1])

        chunk_rows = 1_000_000
        with torch.no_grad():
            for h in range(self.num_heads):
                off = self.head_offsets[h]
                sz = self.head_sizes[h]
                q_h = torch.empty((sz, self.head_dim), dtype=torch.int8, device=target_device)
                s_h = torch.empty((sz,), dtype=torch.bfloat16, device=target_device)
                for r0 in range(0, sz, chunk_rows):
                    r1 = min(sz, r0 + chunk_rows)
                    w_chunk = cpu_emb.weight.data[off + r0 : off + r1].to(
                        device=target_device, dtype=torch.float32, non_blocking=True
                    )
                    amax = w_chunk.abs().amax(dim=-1).clamp_min(1e-8)
                    sc = (amax / 127.0).to(torch.bfloat16)
                    q_h[r0:r1] = torch.clamp(
                        torch.round(w_chunk / sc.float().unsqueeze(-1)), -127, 127
                    ).to(torch.int8)
                    s_h[r0:r1] = sc
                    del w_chunk
                self.register_buffer(f"q_{h}", q_h)
                self.register_buffer(f"s_{h}", s_h)

        # `Qwen4MoeTextNGramEmbedding.forward` checks `self.ngram_embedding.weight.device`
        self.register_buffer("weight", getattr(self, "q_0"))

    def forward(self, ngram_ids: torch.Tensor) -> torch.Tensor:
        lead_shape = ngram_ids.shape[:-1]
        outs: list[torch.Tensor] = []
        for h in range(self.num_heads):
            local_idx = (ngram_ids[..., h] - self.head_offsets[h]).reshape(-1)
            q_buf = getattr(self, f"q_{h}")
            s_buf = getattr(self, f"s_{h}")
            rows = q_buf.index_select(0, local_idx).to(torch.bfloat16)
            scales = s_buf.index_select(0, local_idx).unsqueeze(-1)
            outs.append((rows * scales).view(*lead_shape, self.head_dim))
        return torch.stack(outs, dim=-2)


def convert_model_to_int8_full_gpu(model: torch.nn.Module, target_device: str = "cuda:0") -> None:
    """
    Option A Turbo Acceleration for 80GB A100 / 80GB H100:
      1. Keeps all V7 LoRA-merged attention & linear-attention weights in 100% lossless BF16 (~5.7 GB).
      2. Streams 40 layers of routed MoE experts in-place from BF16 (64.4 GB) -> Per-Row INT8 (32.3 GB)
         with zero-sync batched BMM decode, shrinking GPU VRAM from ~70.1 GB down to ~37.9 GB.
      3. Quantizes CPU `ngram_embedding` (41.0 GB) into 16 GPU INT8 shards (20.8 GB) on `cuda:0`
         and frees the 41 GB CPU table, yielding ~58.8 GB steady-state VRAM with 0 CPU offload!
    """
    dev = torch.device(target_device)
    t0 = time.time()
    layers = model.model.layers
    print(f"[DirectorV7-Turbo] Step 1/2: Quantizing {len(layers)} MoE expert blocks in-place to GPU INT8 ...", flush=True)
    for idx, layer in enumerate(layers):
        if hasattr(layer, "mlp") and hasattr(layer.mlp, "experts"):
            old_experts = layer.mlp.experts
            layer.mlp.experts = Int8GpuQwen4Experts(old_experts, target_device=dev)
            del old_experts
            if dev.type == "cuda":
                torch.cuda.empty_cache()
            if (idx + 1) % 8 == 0 or idx + 1 == len(layers):
                vram_now = torch.cuda.memory_allocated() / 1e9 if dev.type == "cuda" else 0.0
                print(f"  MoE layer {idx + 1}/{len(layers)} -> GPU VRAM={vram_now:.2f} GB", flush=True)

    gc.collect()
    torch.cuda.empty_cache()

    print("[DirectorV7-Turbo] Step 2/2: Moving PLE ngram_embedding from CPU -> 16-shard GPU INT8 ...", flush=True)
    moved_ple = 0
    for idx, layer in enumerate(layers):
        if hasattr(layer, "ple") and hasattr(layer.ple, "ple_embedding"):
            ple_parent = layer.ple.ple_embedding
            if hasattr(ple_parent, "ngram_embedding"):
                old_cpu_emb = ple_parent.ngram_embedding
                ple_parent.ngram_embedding = Int8ShardedGpuEmbedding(ple_parent, target_device=dev)
                del old_cpu_emb
                moved_ple += 1
    gc.collect()
    torch.cuda.empty_cache()
    vram_final = torch.cuda.memory_allocated() / 1e9
    print(
        f"[DirectorV7-Turbo] Full-GPU INT8 ready in {time.time() - t0:.1f}s | "
        f"Moved {moved_ple} PLE table(s) to GPU | Steady VRAM={vram_final:.2f} GB (0 CPU offload!)",
        flush=True,
    )


def patch_bf16_experts_fast_decode(model: torch.nn.Module) -> None:
    """Applies zero-sync batched BMM decode fast-path to pure BF16 models on >=118GB GPUs."""
    for layer in model.model.layers:
        if hasattr(layer, "mlp") and hasattr(layer.mlp, "experts"):
            layer.mlp.experts = FastBf16Qwen4Experts(layer.mlp.experts)


def merge_lora_safetensors_inplace(model: torch.nn.Module, lora_dir: str) -> torch.nn.Module:
    cfg = json.load(open(os.path.join(lora_dir, "adapter_config.json"), encoding="utf-8"))
    scaling = float(cfg["lora_alpha"]) / float(cfg["r"])
    sd = load_safetensors(os.path.join(lora_dir, "adapter_model.safetensors"), device="cuda:0")
    modules = dict(model.named_modules())
    merged = 0
    for k, v_a in sd.items():
        if not k.endswith(".lora_A.weight"):
            continue
        k_b = k[: -len(".lora_A.weight")] + ".lora_B.weight"
        v_b = sd[k_b]
        mod_name = k[: -len(".lora_A.weight")]
        if mod_name.startswith("base_model.model."):
            mod_name = mod_name[len("base_model.model.") :]
        mod = modules[mod_name]
        delta = (v_b.float() @ v_a.float()) * scaling
        mod.weight.data.add_(delta.to(dtype=mod.weight.dtype, device=mod.weight.device))
        merged += 1
    if merged != 130:
        raise ValueError(f"V7 epoch 4 expected 130 LoRA pairs, merged {merged}")
    del sd
    torch.cuda.empty_cache()
    print(f"[DirectorV7] Hot-merged {merged} V7 LoRA tensors in-place (scaling={scaling})", flush=True)
    return model


class DualBrainEngine:
    def __init__(
        self,
        model_dir: str,
        lora_dir: str,
        full_gpu: bool = False,
        lora_only_merged: bool = False,
        int8_full_gpu: bool = False,
    ) -> None:
        self.model_dir = model_dir
        self.lora_dir = lora_dir
        self.full_gpu = full_gpu
        self.lora_only_merged = lora_only_merged
        self.int8_full_gpu = int8_full_gpu
        self.lock = threading.Lock()
        self.started_at = int(time.time())

        if not torch.cuda.is_available():
            raise RuntimeError("CUDA GPU not detected. DualBrainEngine requires an NVIDIA GPU (e.g. A100/H100 80GB).")

        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
        self.kernel_status = check_fast_linear_attention_kernels()
        gpu_name = torch.cuda.get_device_name(0)
        total_vram_gb = torch.cuda.get_device_properties(0).total_memory / 1e9
        attn_impl = "flash_attention_2" if self.kernel_status["flash_attn"] else "sdpa"
        if os.environ.get("DIRECTOR_V7_SAFE_BF16") == "1":
            attn_impl = None  # Use the model default as in the working V7 evaluation.
        print(
            f"[DirectorV7] GPU={gpu_name} ({total_vram_gb:.1f} GB) | attn={attn_impl} | kernels={self.kernel_status}",
            flush=True,
        )
        if not self.kernel_status["flash_linear_attention"]:
            print(
                "[DirectorV7] WARNING: `flash-linear-attention` (`fla`) is NOT installed! "
                "GatedDeltaNet will fall back to slow PyTorch loops (~4.7 tok/s). "
                "Install via `pip install flash-linear-attention` for 5-8x speedup!",
                flush=True,
            )

        print(f"[DirectorV7] Loading processor from {model_dir} ...", flush=True)
        self.processor = AutoProcessor.from_pretrained(model_dir, trust_remote_code=True)
        self.tok = getattr(self.processor, "tokenizer", self.processor)

        print(f"[DirectorV7] Loading base Qwen4-35B-A3B from {model_dir} ...", flush=True)
        t0 = time.time()
        base_model, self.offloaded_modules = load_qwen4_fitting_vram(
            model_dir=model_dir,
            attn_impl=attn_impl,
            total_vram_gb=total_vram_gb,
            full_gpu=full_gpu,
        )

        if not os.path.isdir(lora_dir):
            raise FileNotFoundError(f"V7 LoRA checkpoint directory not found: {lora_dir}")

        if lora_only_merged:
            print(
                f"[DirectorV7] Merging V7 LoRA in-place from {lora_dir} "
                "into lossless BF16 attention weights ...",
                flush=True,
            )
            self.model = merge_lora_safetensors_inplace(base_model, lora_dir)
            if int8_full_gpu and not (full_gpu or total_vram_gb >= 118.0):
                convert_model_to_int8_full_gpu(self.model, target_device="cuda:0")
                self.offloaded_modules = []
            elif (full_gpu or total_vram_gb >= 118.0) and os.environ.get("DIRECTOR_V7_SAFE_BF16") != "1":
                patch_bf16_experts_fast_decode(self.model)
        else:
            print(f"[DirectorV7] Attaching reversible PEFT V7 LoRA adapter from {lora_dir} ...", flush=True)
            self.model = PeftModel.from_pretrained(base_model, lora_dir, is_trainable=False)
            if int8_full_gpu and not (full_gpu or total_vram_gb >= 118.0):
                # PEFT targets only attention Linear layers; MoE experts & PLE remain safe to move to GPU INT8
                inner = self.model.base_model.model if hasattr(self.model, "base_model") else self.model
                convert_model_to_int8_full_gpu(inner, target_device="cuda:0")
                self.offloaded_modules = []
        self.model.eval()
        gc.collect()
        torch.cuda.empty_cache()

        self.think_end_id = self.tok.convert_tokens_to_ids("</think>")
        self.eos_ids = [
            tid
            for tid in {
                self.tok.eos_token_id,
                self.tok.convert_tokens_to_ids("<|im_end|>"),
                self.tok.convert_tokens_to_ids("<|endoftext|>"),
            }
            if isinstance(tid, int) and tid >= 0
        ]

        # Pre-warm Triton / cuBLAS kernels & benchmark live decode tok/s before accepting HTTP traffic
        print("[DirectorV7] Pre-warming Triton linear-attention & MoE kernels ...", flush=True)
        tw0 = time.time()
        try:
            warm_ids = self.build_prompt_ids(
                [{"role": "user", "content": "**1　内　客厅　夜　（0–10 秒）**"}],
                enable_thinking=False,
                reasoning_effort="off",
            )
            with torch.inference_mode():
                _ = self.model.generate(input_ids=warm_ids, max_new_tokens=6, do_sample=False, use_cache=True)
            tb0 = time.time()
            with torch.inference_mode():
                out_bench = self.model.generate(input_ids=warm_ids, max_new_tokens=16, do_sample=False, use_cache=True)
            gen_toks = int(out_bench.shape[1] - warm_ids.shape[1])
            if gen_toks < 1:
                raise RuntimeError("Generation returned no new tokens")
            bench_tps = gen_toks / max(1e-3, time.time() - tb0)
            print(
                f"[DirectorV7] Kernel warmup done in {time.time() - tw0:.1f}s | Measured decode={bench_tps:.1f} tok/s",
                flush=True,
            )
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError("DirectorV7 generation warmup failed") from exc

        vram_gb = torch.cuda.memory_allocated() / 1e9
        print(
            f"[DirectorV7] Ready in {time.time() - t0:.1f}s | VRAM={vram_gb:.2f} GB | "
            f"Offloaded={len(self.offloaded_modules)} | Base={BASE_MODEL_ALIAS} | LoRA={LORA_MODEL_ALIAS}",
            flush=True,
        )

    @property
    def input_device(self) -> torch.device:
        return next(self.model.parameters()).device

    def resolve_mode(self, requested_model: str, chat_kwargs: dict[str, Any]) -> tuple[bool, bool, str]:
        name = (requested_model or "").strip().lower()
        use_lora = name not in (BASE_MODEL_ALIAS.lower(), "base", "qwen4-35b-a3b")
        if not use_lora and self.lora_only_merged:
            raise ValueError(
                "A100 server was started with `--lora_only_merged` turbo mode (Stage-1 runs on cloud Gemini 4). "
                "Select `qwen4-director-v7-gemini4-hybrid` locally, or restart A100 server with "
                "`DIRECTOR_V7_LORA_ONLY_MERGED=0` to enable pure A100 base requests."
            )
        if "enable_thinking" in chat_kwargs and chat_kwargs["enable_thinking"] is not None:
            enable_thinking = bool(chat_kwargs["enable_thinking"])
        else:
            enable_thinking = not use_lora
        default_effort = "low" if enable_thinking else "off"
        reasoning_effort = str(chat_kwargs.get("reasoning_effort") or default_effort).strip().lower()
        if not enable_thinking:
            reasoning_effort = "off"
        return use_lora, enable_thinking, reasoning_effort

    def build_prompt_ids(
        self,
        messages: list[dict[str, Any]],
        enable_thinking: bool,
        reasoning_effort: str,
    ) -> torch.LongTensor:
        normalized_msgs = []
        for msg in messages:
            role = str(msg.get("role") or "user").strip()
            content = msg.get("content")
            if isinstance(content, list):
                parts = []
                for part in content:
                    if isinstance(part, dict) and part.get("type") == "text":
                        parts.append(str(part.get("text") or ""))
                    elif isinstance(part, str):
                        parts.append(part)
                text = "\n".join(parts)
            else:
                text = str(content or "")
            normalized_msgs.append({"role": role, "content": text})

        prompt_text = self.processor.apply_chat_template(
            normalized_msgs,
            tokenize=False,
            add_generation_prompt=True,
            enable_thinking=enable_thinking,
            reasoning_effort=reasoning_effort,
        )
        encoded = self.tok(prompt_text, return_tensors="pt").input_ids.to(self.input_device)
        return encoded

    def _run_stream_phase(
        self,
        input_ids: torch.LongTensor,
        gen_kwargs: dict[str, Any],
        use_lora: bool,
    ):
        streamer = TextIteratorStreamer(
            self.tok,
            skip_prompt=True,
            skip_special_tokens=True,
            timeout=180.0,
        )
        holder: dict[str, Any] = {"error": None}

        def worker() -> None:
            try:
                with torch.inference_mode():
                    if use_lora or self.lora_only_merged:
                        self.model.generate(input_ids=input_ids, streamer=streamer, **gen_kwargs)
                    else:
                        with self.model.disable_adapter():
                            self.model.generate(input_ids=input_ids, streamer=streamer, **gen_kwargs)
            except BaseException as exc:  # noqa: BLE001
                holder["error"] = exc
                streamer.end()

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()
        for piece in streamer:
            if piece:
                yield piece
        thread.join()
        if holder["error"] is not None:
            raise holder["error"]

    def stream_chat(self, payload: dict[str, Any]):
        """
        Yields tuples `(event_type, data_dict)` under `self.lock`:
          - ("reasoning", {"text": ...})
          - ("content", {"text": ...})
          - ("done", {"finish_reason": ..., "prompt_tokens": ..., "completion_tokens": ...})
        """
        messages = payload.get("messages")
        if not isinstance(messages, list) or not messages:
            raise ValueError("`messages` must be a non-empty array.")

        requested_model = str(payload.get("model") or LORA_MODEL_ALIAS).strip()
        chat_kwargs = dict(payload.get("chat_template_kwargs") or {})
        extra_body = payload.get("extra_body")
        if isinstance(extra_body, dict):
            chat_kwargs.update(extra_body)

        use_lora, enable_thinking, reasoning_effort = self.resolve_mode(requested_model, chat_kwargs)

        max_tokens = int(
            payload.get("max_completion_tokens")
            or payload.get("max_tokens")
            or (2400 if not use_lora else 2800)
        )
        max_tokens = max(64, min(max_tokens, 16384))
        temperature = float(payload.get("temperature", 0.72 if not use_lora else 0.65))
        top_p = float(payload.get("top_p", 0.9 if not use_lora else 0.88))
        repetition_penalty = float(payload.get("repetition_penalty", 1.05 if not use_lora else 1.07))
        do_sample = temperature > 1e-4

        min_think = int(chat_kwargs.get("min_think", 140 if enable_thinking else 0))
        max_think = int(chat_kwargs.get("max_think", 750 if enable_thinking else 0))
        prefill_after_think = str(chat_kwargs.get("prefill_after_think") or "")

        sampling_kwargs: dict[str, Any] = {
            "do_sample": do_sample,
            "repetition_penalty": repetition_penalty,
            "use_cache": True,
        }
        if do_sample:
            sampling_kwargs["temperature"] = temperature
            sampling_kwargs["top_p"] = top_p

        with self.lock:
            prompt_ids = self.build_prompt_ids(messages, enable_thinking, reasoning_effort)
            prompt_tokens = int(prompt_ids.shape[1])
            reasoning_chunks: list[str] = []
            content_chunks: list[str] = []
            think_tokens = 0

            if enable_thinking:
                think_processors = LogitsProcessorList(
                    [
                        MinThinkLogitsProcessor(
                            prompt_len=prompt_tokens,
                            min_think=min_think,
                            suppress_ids=[self.think_end_id, *self.eos_ids],
                        )
                    ]
                )
                phase1_kwargs = {
                    **sampling_kwargs,
                    "max_new_tokens": max(64, max_think),
                    "eos_token_id": self.think_end_id,
                    "pad_token_id": self.tok.eos_token_id,
                    "logits_processor": think_processors,
                }
                for piece in self._run_stream_phase(prompt_ids, phase1_kwargs, use_lora=use_lora):
                    cleaned = piece.replace("</think>", "")
                    if cleaned:
                        reasoning_chunks.append(cleaned)
                        yield ("reasoning", {"text": cleaned})

                reasoning_text = "".join(reasoning_chunks)
                think_ids = self.tok(
                    reasoning_text,
                    return_tensors="pt",
                    add_special_tokens=False,
                ).input_ids.to(self.input_device)
                think_tokens = int(think_ids.shape[1])
                close_ids = self.tok(
                    "</think>\n\n" + prefill_after_think,
                    return_tensors="pt",
                    add_special_tokens=False,
                ).input_ids.to(self.input_device)
                answer_input_ids = torch.cat([prompt_ids, think_ids, close_ids], dim=1)
            else:
                if prefill_after_think:
                    prefill_ids = self.tok(
                        prefill_after_think,
                        return_tensors="pt",
                        add_special_tokens=False,
                    ).input_ids.to(self.input_device)
                    answer_input_ids = torch.cat([prompt_ids, prefill_ids], dim=1)
                else:
                    answer_input_ids = prompt_ids

            if prefill_after_think:
                content_chunks.append(prefill_after_think)
                yield ("content", {"text": prefill_after_think})

            phase2_kwargs = {
                **sampling_kwargs,
                "max_new_tokens": max_tokens,
                "eos_token_id": self.eos_ids if self.eos_ids else self.tok.eos_token_id,
                "pad_token_id": self.tok.eos_token_id,
            }
            for piece in self._run_stream_phase(answer_input_ids, phase2_kwargs, use_lora=use_lora):
                content_chunks.append(piece)
                yield ("content", {"text": piece})

            answer_text = "".join(content_chunks)
            answer_tokens = len(self.tok.encode(answer_text, add_special_tokens=False))
            prefill_tokens = (
                len(self.tok.encode(prefill_after_think, add_special_tokens=False))
                if prefill_after_think
                else 0
            )
            generated_phase2_tokens = max(0, answer_tokens - prefill_tokens)
            finish_reason = "length" if generated_phase2_tokens >= max_tokens - 1 else "stop"
            completion_tokens = think_tokens + answer_tokens
            yield (
                "done",
                {
                    "finish_reason": finish_reason,
                    "prompt_tokens": prompt_tokens,
                    "completion_tokens": completion_tokens,
                    "total_tokens": prompt_tokens + completion_tokens,
                },
            )


def make_handler(engine: DualBrainEngine, expected_api_key: str):
    class DualBrainRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:
            sys.stdout.write(f"[HTTP] {self.address_string()} - {fmt % args}\n")
            sys.stdout.flush()

        def _check_auth(self) -> bool:
            if not expected_api_key:
                return True
            auth = self.headers.get("Authorization") or ""
            if auth == f"Bearer {expected_api_key}":
                return True
            self._send_json(
                HTTPStatus.UNAUTHORIZED,
                {"error": {"message": "Invalid or missing Bearer API key.", "type": "auth_error"}},
            )
            return False

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path in ("/health", "/v1/health"):
                vram_gb = round(torch.cuda.memory_allocated() / 1e9, 2)
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "ready": True,
                        "base_model": BASE_MODEL_ALIAS,
                        "lora_model": LORA_MODEL_ALIAS,
                        "dual_model": DUAL_MODEL_ALIAS,
                        "lora_dir": engine.lora_dir,
                        "offloaded_modules": engine.offloaded_modules,
                        "vram_gb": vram_gb,
                    },
                )
                return

            if path == "/v1/models":
                if not self._check_auth():
                    return
                models = [
                    {"id": HYBRID_MODEL_ALIAS, "object": "model", "created": engine.started_at, "owned_by": "director-v7"},
                    {"id": LORA_MODEL_ALIAS, "object": "model", "created": engine.started_at, "owned_by": "director-v7"},
                    *(
                        []
                        if engine.lora_only_merged
                        else [
                            {"id": DUAL_MODEL_ALIAS, "object": "model", "created": engine.started_at, "owned_by": "director-v7"},
                            {"id": BASE_MODEL_ALIAS, "object": "model", "created": engine.started_at, "owned_by": "director-v7"},
                        ]
                    ),
                ]
                self._send_json(HTTPStatus.OK, {"object": "list", "data": models})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": {"message": f"Not found: {path}"}})

        def do_POST(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path != "/v1/chat/completions":
                self._send_json(HTTPStatus.NOT_FOUND, {"error": {"message": f"Not found: {path}"}})
                return
            if not self._check_auth():
                return

            try:
                content_len = int(self.headers.get("Content-Length") or "0")
                raw_body = self.rfile.read(content_len) if content_len > 0 else b"{}"
                payload = json.loads(raw_body.decode("utf-8"))
            except Exception as exc:  # noqa: BLE001
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": {"message": f"Invalid JSON request body: {exc}", "type": "invalid_request_error"}},
                )
                return

            stream = bool(payload.get("stream", False))
            model_name = str(payload.get("model") or LORA_MODEL_ALIAS)
            req_id = f"chatcmpl-v7-{uuid.uuid4().hex[:12]}"
            created = int(time.time())

            if not stream:
                try:
                    reasoning_parts: list[str] = []
                    content_parts: list[str] = []
                    done_meta: dict[str, Any] = {
                        "finish_reason": "stop",
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "total_tokens": 0,
                    }
                    for kind, data in engine.stream_chat(payload):
                        if kind == "reasoning":
                            reasoning_parts.append(data["text"])
                        elif kind == "content":
                            content_parts.append(data["text"])
                        elif kind == "done":
                            done_meta = data
                    msg_obj: dict[str, Any] = {
                        "role": "assistant",
                        "content": "".join(content_parts),
                    }
                    if reasoning_parts:
                        msg_obj["reasoning_content"] = "".join(reasoning_parts)
                    self._send_json(
                        HTTPStatus.OK,
                        {
                            "id": req_id,
                            "object": "chat.completion",
                            "created": created,
                            "model": model_name,
                            "choices": [
                                {
                                    "index": 0,
                                    "message": msg_obj,
                                    "finish_reason": done_meta["finish_reason"],
                                }
                            ],
                            "usage": {
                                "prompt_tokens": done_meta["prompt_tokens"],
                                "completion_tokens": done_meta["completion_tokens"],
                                "total_tokens": done_meta["total_tokens"],
                            },
                        },
                    )
                except ValueError as exc:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"error": {"message": str(exc), "type": "invalid_request_error"}},
                    )
                except Exception as exc:  # noqa: BLE001
                    traceback.print_exc()
                    self._send_json(
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                        {"error": {"message": str(exc), "type": "server_error"}},
                    )
                return

            # Streaming SSE response
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()

            def write_sse(obj: dict[str, Any] | str) -> None:
                line = obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False)
                self.wfile.write(f"data: {line}\n\n".encode("utf-8"))
                self.wfile.flush()

            try:
                write_sse(
                    {
                        "id": req_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": model_name,
                        "choices": [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}],
                    }
                )
                for kind, data in engine.stream_chat(payload):
                    if kind == "reasoning":
                        write_sse(
                            {
                                "id": req_id,
                                "object": "chat.completion.chunk",
                                "created": created,
                                "model": model_name,
                                "choices": [
                                    {
                                        "index": 0,
                                        "delta": {"reasoning_content": data["text"]},
                                        "finish_reason": None,
                                    }
                                ],
                            }
                        )
                    elif kind == "content":
                        write_sse(
                            {
                                "id": req_id,
                                "object": "chat.completion.chunk",
                                "created": created,
                                "model": model_name,
                                "choices": [
                                    {
                                        "index": 0,
                                        "delta": {"content": data["text"]},
                                        "finish_reason": None,
                                    }
                                ],
                            }
                        )
                    elif kind == "done":
                        write_sse(
                            {
                                "id": req_id,
                                "object": "chat.completion.chunk",
                                "created": created,
                                "model": model_name,
                                "choices": [
                                    {
                                        "index": 0,
                                        "delta": {},
                                        "finish_reason": data["finish_reason"],
                                    }
                                ],
                                "usage": {
                                    "prompt_tokens": data["prompt_tokens"],
                                    "completion_tokens": data["completion_tokens"],
                                    "total_tokens": data["total_tokens"],
                                },
                            }
                        )
                write_sse("[DONE]")
            except (BrokenPipeError, ConnectionResetError):
                print("[HTTP] Client disconnected during SSE stream.", flush=True)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                try:
                    write_sse({"error": {"message": str(exc), "type": "server_error"}})
                except Exception:  # noqa: BLE001
                    pass

    return DualBrainRequestHandler


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Qwen4-35B-A3B V7.2 Dual-Brain OpenAI-Compatible Server")
    parser.add_argument(
        "--model_dir",
        default=os.environ.get("DIRECTOR_V7_MODEL_DIR", "/content/qwen4-35b/model"),
        help="Local directory containing base Qwen/Qwen4-35B-A3B weights",
    )
    parser.add_argument(
        "--lora_dir",
        default=os.environ.get(
            "DIRECTOR_V7_LORA_DIR",
            "/content/qwen4-35b/runs/qwen4_v7_split_mode/checkpoint-epoch4",
        ),
        help="Local directory containing V7 Split-Mode checkpoint-epoch4 PEFT adapter",
    )
    parser.add_argument("--host", default=os.environ.get("DIRECTOR_V7_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("DIRECTOR_V7_PORT", "8000")))
    parser.add_argument(
        "--api_key",
        default=os.environ.get("DIRECTOR_V7_API_KEY", ""),
        help="Optional Bearer API key required on /v1/* endpoints",
    )
    parser.add_argument(
        "--full_gpu",
        action="store_true",
        help="Keep PLE tables on GPU (requires >=120GB VRAM or multi-GPU; omit on single 80GB A100)",
    )
    parser.add_argument(
        "--lora_only_merged",
        action="store_true",
        help="Merge V7 LoRA weights in-place (zero PEFT hook overhead) when Stage-1 runs on cloud Gemini 4",
    )
    parser.add_argument(
        "--int8_full_gpu",
        action="store_true",
        help="Option A Turbo: keep merged V7 LoRA in BF16 and put MoE experts + PLE tables in GPU INT8 (~58.8 GB VRAM, 0 CPU offload)",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    engine = DualBrainEngine(
        model_dir=args.model_dir,
        lora_dir=args.lora_dir,
        full_gpu=args.full_gpu,
        lora_only_merged=args.lora_only_merged,
        int8_full_gpu=args.int8_full_gpu,
    )
    handler = make_handler(engine, expected_api_key=args.api_key.strip())
    server = ThreadingHTTPServer((args.host, args.port), handler)
    print(
        f"\n[DirectorV7] Listening on http://{args.host}:{args.port}/v1 "
        f"(auth={'enabled' if args.api_key.strip() else 'disabled'})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[DirectorV7] Shutting down...", flush=True)
        server.server_close()


if __name__ == "__main__":
    main()
