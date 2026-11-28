// 本地 H3 的出片档位（2026-10-26）。页面、服务端、worker 共用这一份；本文件不 import 任何模块。
//
// 本地 H3 在自己租的显卡上跑 ComfyUI。每个型号 ID 对应一档出片方式：主模型权重文件（UNETLoader）、
// 加速 LoRA（空串表示不用）与采样步数，文件名都去掉 .safetensors。换权重或换档位就是换型号 ID，
// 记录里分得清。第一项是默认档。
//
// 「LoRA 8 步」档：同一份主模型接官方的 4 步加速 LoRA，跑 8 步。官方模板只给 4 步那一档；《借伞》A01
// 同一镜同一种子在 A100 上实测 20 步 434 秒、LoRA 4 步 98 秒（场景跑偏、音量接近削顶）、LoRA 8 步 177 秒
// （画面干净、声音正常）。只测过这一镜。
export const LOCAL_H3_MODEL_PRESETS = Object.freeze({
  minimax_h3_ref2va_pruned_int8_convrot: Object.freeze({
    unet: "minimax_h3_ref2va_pruned_int8_convrot",
    lora: "",
    steps: 20
  }),
  minimax_h3_ref2va_pruned_int8_convrot_turbo8: Object.freeze({
    unet: "minimax_h3_ref2va_pruned_int8_convrot",
    lora: "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16",
    steps: 8
  }),
  minimax_h3_ref2va_pruned_int8_convrot_lightx2v_v11_8step: Object.freeze({
    label: "ComfyUI INT8 · Ref2VA Turbo v1.1 · 8 步",
    unet: "minimax_h3_ref2va_pruned_int8_convrot",
    lora: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16",
    sampler: "euler",
    steps: 8
  }),
  minimax_h3_ref2va_bf16_lightx2v_native_v11_8step: Object.freeze({
    label: "LightX2V BF16 · Ref2VA Turbo v1.1 · 8 步",
    backend: "lightx2v",
    lora: "minimax_h3_ref2v_turbo_8step_v1.1_768p_bf16",
    steps: 8
  })
});

export const LOCAL_H3_VIDEO_MODELS = Object.freeze(Object.keys(LOCAL_H3_MODEL_PRESETS));

// 不在表里返回 null，由调用方明确报错，不回落成默认档。
export function localH3ModelPreset(model) {
  const id = String(model || "").trim();
  return Object.hasOwn(LOCAL_H3_MODEL_PRESETS, id) ? LOCAL_H3_MODEL_PRESETS[id] : null;
}
