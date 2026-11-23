import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { META_VIDEO_MODEL, META_VIDEO_REFERENCE_LIMIT, metaVideoReferenceIssue } from "../public/meta-video.js";
import { metaVideoStatus } from "../src/meta-video-client.js";
import { assertWorkspaceMediaLifetime, requireWorkspaceMediaDirectory } from "../src/workspace-media-lifetime.js";

const run = promisify(execFile);
const extensions = { jpeg: "jpg", quicktime: "mov" };

export async function executeMetaVideo(request, options, { connect = metaVideoStatus, interval = 1500 } = {}) {
  if (request.model !== META_VIDEO_MODEL) throw new Error("未知的 Meta AI 网页视频型号。");
  const assets = request.inputArtifacts || [];
  if (!assets.length) throw new Error("请至少提供一项参考图片或视频。");
  const issue = metaVideoReferenceIssue(assets);
  if (issue) throw new Error(issue);
  const references = [];
  let size = 0;
  for (const asset of assets) {
    size += (await fs.stat(asset.path)).size;
    if (size > META_VIDEO_REFERENCE_LIMIT) throw new Error("参考素材合计超过本地扩展的 32 MiB 上限。");
    const type = asset.mimeType;
    const subtype = type.split("/")[1];
    // Use stable ordered names. User filenames need not leave the machine.
    references.push({ name: `ref-${references.length + 1}.${extensions[subtype] || subtype}`, type, data: (await fs.readFile(asset.path)).toString("base64") });
  }
  const prompt = `请生成 ${request.parameters.durationSeconds} 秒、画幅 ${request.parameters.aspectRatio} 的视频。\n${request.prompt}`;
  const api = await connect();
  const id = request.metaRequestId || randomUUID();
  const jobPath = "/jobs/" + id;
  const started = Date.now();
  await assertWorkspaceMediaLifetime(options.lifetimeFile);
  let job;
  try {
    job = await (await api("/jobs", { requestId: id, prompt, references })).json();
    while (job.id === id && ["preparing", "sending", "generating"].includes(job.state)) {
      if (Date.now() - started > 16 * 60000) throw new Error("等待成片超时，请在已连接的 Meta AI 标签页核对任务。");
      await sleep(interval);
      await assertWorkspaceMediaLifetime(options.lifetimeFile);
      job = await (await api(jobPath)).json();
    }
    if (job.id !== id || job.state !== "done") throw new Error(job.message || "本地接口没有返回当前任务的成片。");
    const response = await api(jobPath + "/video");
    const length = Number(response.headers.get("content-length"));
    if (!(length > 0 && length <= 256 * 1024 * 1024)) throw new Error("本地接口返回了无效的视频文件大小。");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== length) throw new Error("成片下载不完整。");
    if (options.lifetimeFile) await requireWorkspaceMediaDirectory(path.dirname(path.resolve(options.output)), options.lifetimeFile);
    else await fs.mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
    const source = options.output + "." + randomUUID() + ".partial";
    try {
      await fs.writeFile(source, bytes, { flag: "wx", mode: 0o600 });
      // The bridge can return MP4, MOV or Matroska. Remux to the promised MP4 container.
      await run("ffmpeg", ["-nostdin", "-loglevel", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-i", source, "-map", "0:v:0", "-map", "0:a?", "-c", "copy", "-movflags", "+faststart", "-f", "mp4", "-n", options.output], {timeout: 60000});
    } finally { await fs.rm(source, { force: true }); }
  } catch (error) {
    throw new Error(`Meta AI 任务 ${id} · ${error.message}`, { cause: error });
  }
  return { provider: "generic-http-worker", videoProvider: "MetaAI", model: META_VIDEO_MODEL, providerTaskId: id, taskId: request.taskId,
    capability: request.capability, outputKey: request.outputKey, resultKind: "binary", referenceCount: references.length,
    outputPath: options.output, elapsedMs: Date.now() - started, generatedAt: new Date().toISOString() };
}
