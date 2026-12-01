// 原片只在本轮请求期间落在私有临时目录；文件路径由解析器生成。
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import formidable, { multipart } from "formidable";
import { DIRECTOR_PLAN_MEDIA_LIMITS } from "../public/director-plan-state.js";
import { GEMINI_FILE_API_MAX_BYTES } from "./gemini-client.js";
import { InputError } from "./validation.js";

export async function withDirectorPlanUpload(request, action) {
  if (request.headers["x-director-plan-media"] !== "original") {
    throw new InputError("缺少故事规划原视频上传标记");
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "director-plan-video-"));
  try {
    const form = formidable({
      enabledPlugins: [multipart], uploadDir: dir,
      maxFields: 1, maxFieldsSize: 32 * 1024 * 1024,
      maxFiles: DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos,
      maxFileSize: GEMINI_FILE_API_MAX_BYTES - 1,
      maxTotalFileSize: DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos * (GEMINI_FILE_API_MAX_BYTES - 1)
    });
    let fields, files, body;
    try {
      [fields, files] = await form.parse(request);
      if (fields.request?.length !== 1) throw new Error("缺少故事规划请求");
      body = JSON.parse(fields.request[0]);
    } catch (error) {
      throw new InputError(`读取故事规划视频附件失败：${error.message}`);
    }
    const videos = Array.isArray(body?.media) ? body.media.filter(item => item?.kind === "video") : [];
    if (!videos.length || videos.length !== Object.keys(files).length) {
      throw new InputError("原视频文件与故事规划附件清单不一致");
    }
    const originals = new Map();
    for (const video of videos) {
      const parts = Object.hasOwn(files, video.id) ? files[video.id] : null;
      const file = parts?.[0];
      if (originals.has(video.id) || parts?.length !== 1 || !file?.size || !/^video\/[\w.+-]+$/u.test(file.mimetype)) {
        throw new InputError("每个视频附件都需要一个对应的原视频文件");
      }
      originals.set(video.id, { filePath: file.filepath, mimeType: file.mimetype, displayName: video.name || video.label });
    }
    return await action(body, originals);
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
}
