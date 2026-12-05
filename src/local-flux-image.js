import {execFile} from "node:child_process";
import {constants} from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {promisify} from "node:util";
import {LOCAL_FLUX_MODEL, localFluxDimensions} from "../public/gemini-image-models.js";
import {afterDurableProviderCall, beforeDurableProviderCall, durableProviderAbortSignal} from "./durable-task-context.js";

const execute = promisify(execFile);
const checkpoint = "flux_2_klein_4b_q6p.ckpt";
const timeout = 12 * 60_000;
let running = false;

export function createLocalFluxClient(directory = process.env.LOCAL_FLUX_ROOT || "/Volumes/MacOS/AI/DrawThings") {
  const binary = path.join(directory, "bin", "draw-things-cli");
  const models = path.join(directory, "Models");
  async function checkHealth() {
    try {
      await fs.access(binary, constants.X_OK);
      for (const name of [checkpoint, "qwen_3_4b_q8p.ckpt", "flux_2_vae_f16.ckpt"]) {
        const file = path.join(models, name);
        const entry = await fs.stat(file);
        if (!entry.isFile() || !entry.size) throw Error("缺少模型权重");
        // Draw Things moves weights into a sidecar on first use.
        if (entry.size < 1024 * 1024) {
          const sidecar = await fs.stat(file + "-tensordata");
          if (!sidecar.isFile() || !sidecar.size) throw Error("缺少模型分片");
        }
      }
      return {configured:true, reachable:true, modelAvailable:true, status:200};
    } catch {
      return {configured:false, reachable:false, modelAvailable:false, status:0,
        reason:"找不到本地 FLUX 程序或模型，请连接模型盘或检查 LOCAL_FLUX_ROOT。"};
    }
  }
  async function generateImagesStream(input, onEvent) {
    if (input.model !== LOCAL_FLUX_MODEL) throw Error("不支持的本地 FLUX 型号。");
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 4) throw Error("本地 FLUX 每批支持 1–4 张。");
    const [width, height] = localFluxDimensions(input.size);
    const health = await checkHealth();
    if (!health.configured) throw Error(health.reason);
    if (running) throw Error("本地 FLUX 正在出图，请等当前批次完成后重试。");
    running = true;
    let temp;
    try {
      temp = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-flux-"));
      const args = ["generate", "--local", "--offline", "--disable-preview", "--models-dir", models, "--model", checkpoint,
        "--width", String(width), "--height", String(height), "--steps", "4", "--cfg", "1", "--strength", "1",
        "--config-json", JSON.stringify({sampler:16, seedMode:2, shift:3, resolutionDependentShift:false, sharpness:0})];
      const promptFile = path.join(temp, "prompt.txt");
      await fs.writeFile(promptFile, input.prompt, {mode:0o600});
      args.push("--prompt-file", promptFile);
      if (input.referenceImageDataUrl) {
        const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(input.referenceImageDataUrl);
        if (!match) throw Error("本地 FLUX 参考图需要 PNG、JPEG 或 WebP。");
        const file = path.join(temp, "reference." + match[1]);
        await fs.writeFile(file, Buffer.from(match[2], "base64"), {mode:0o600});
        args.push("--image", file);
      }
      for (let i = 0; i < input.count; i++) {
        await beforeDurableProviderCall("local_flux_image", timeout);
        const signal = durableProviderAbortSignal(timeout);
        const output = path.join(temp, i + ".png");
        try {
          await execute(binary, [...args, "--output", output], {signal, killSignal:"SIGKILL", maxBuffer:2*1024*1024});
        } catch (error) {
          signal.throwIfAborted();
          throw Error("本地 FLUX 生成失败：" + (error.stderr?.trim().slice(-700) || error.code || "推理进程异常退出"));
        }
        const bytes = await fs.readFile(output);
        if (!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
            bytes.length < 24 || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) throw Error("本地 FLUX 返回了无效图片或错误尺寸。");
        signal.throwIfAborted();
        await onEvent({type:"image_generation.partial_succeeded", provider:"LocalFlux", model:LOCAL_FLUX_MODEL,
          image_index:i, mime_type:"image/png", size:width+"x"+height, b64_json:bytes.toString("base64")});
        await afterDurableProviderCall("local_flux_image");
      }
      await onEvent({type:"image_generation.completed", provider:"LocalFlux", model:LOCAL_FLUX_MODEL});
    } finally {
      try { if (temp) await fs.rm(temp, {recursive:true, force:true}); }
      finally { running = false; }
    }
  }
  return {checkHealth, generateImagesStream};
}
