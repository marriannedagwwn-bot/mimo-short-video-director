import fs from "node:fs/promises";
import path from "node:path";

async function checked(url, options) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000), ...options });
  if (!response.ok) throw new Error(`LightX2V HTTP ${response.status} · ${(await response.text()).slice(0, 700)}`);
  return response;
}

export async function checkNativeH3(baseUrl) {
  const meta = await (await checked(`${baseUrl}/v1/service/metadata`)).json();
  if (meta.model_cls !== "minimax_h3" || Number(meta.nproc_per_node) !== 1) {
    throw new Error("LightX2V 服务未加载单卡 MiniMax H3。");
  }
}

export async function renderNativeH3({ baseUrl, artifacts, prompt, frame, durationSeconds, seed,
  subfolder, intervalMs, timeoutMs, onPoll }) {
  const form = new FormData();
  const numFrames = Math.ceil((durationSeconds * 24 - 5) / 17) * 17 + 5;
  const outputFilename = subfolder.split("/").at(-1) + ".mp4";
  const fields = { task: "ref2av", prompt, size: JSON.stringify([frame.height, frame.width]),
    num_frames: numFrames, seed, save_result_path: outputFilename };
  for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
  let referenceImages = 0;
  let referenceAudios = 0;
  for (const artifact of artifacts) {
    const isAudio = artifact.mediaType === "audio";
    if (isAudio) referenceAudios++; else referenceImages++;
    const blob = new Blob([await fs.readFile(artifact.path)], { type: artifact.mimeType || "application/octet-stream" });
    form.append(isAudio ? "audio_file" : "image_file", blob, path.basename(artifact.path));
  }
  if (!referenceImages) throw new Error("LightX2V Ref2VA 至少需要一张参考图。");
  await onPoll();
  const submission = await (await checked(`${baseUrl}/v1/tasks/video/form`, { method: "POST", body: form })).json();
  const taskId = submission.task_id;
  if (!taskId) throw new Error("LightX2V 未返回任务 ID。");
  const taskUrl = `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await onPoll();
    const result = await (await checked(`${taskUrl}/status`)).json();
    if (result.status === "completed") {
      const buffer = Buffer.from(await (await checked(`${taskUrl}/result`)).arrayBuffer());
      if (!buffer.length) throw new Error("LightX2V 返回了空视频。");
      return { taskId, buffer, outputFilename, numFrames, referenceImages, referenceAudios };
    }
    if (!["processing", "pending"].includes(result.status)) throw new Error(`LightX2V ${taskId} · ${result.status} · ${result.error || ""}`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`等待 LightX2V 任务 ${taskId} 超时。`);
}
