import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { preparePreviousShotFrameArtifacts } from "./shot-video-generator.js";
import { geminiImageAspectRatioFromSize, jimengCanvasDimensions } from "../public/gemini-image-models.js";

const exec = promisify(execFile);
export const tailDenoisePrompt = "对所附视频尾帧做保真降噪。清除皮肤、眼白、头发和衣物平涂色块里的灰斑、云状杂色和压缩噪点，恢复均匀色面。保留原始构图、人物身份、表情、手势、道具、线稿、色相、明暗边界、渐变与背景光影。不要重画造型、磨平轮廓、裁切、加字或添加新细节。输出同一帧的干净版本。";

export async function editTailFrame({ reference, client, setting, runId, accountVersion, persist, assertCurrent }) {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "tail-denoise-"));
  let image;
  try {
    const raw = await preparePreviousShotFrameArtifacts({ reference, workDir, nativePng: true });
    const frame = raw.artifacts[0];
    const png = await fs.readFile(frame.path);
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    const ratio = geminiImageAspectRatioFromSize(width + "x" + height);
    await assertCurrent();
    await client.generateImagesStream({
      ...(["Lovart", "Dreamina"].includes(setting.provider) ? {runId, accountVersion, label:"尾帧降噪"} : {}),
      model: setting.model, count: 1, prompt: tailDenoisePrompt, libTvRunId: runId,
      size: setting.provider === "Jimeng" ? jimengCanvasDimensions(ratio, "2K") : ratio,
      requireReferenceEdit: true, referenceImageDataUrl: "data:image/png;base64," + png.toString("base64")
    }, async event => {
      if (event.error) throw new Error(event.error.message || "尾帧降噪失败");
      if (event.type === "image_generation.partial_succeeded") {
        if (image) throw new Error("尾帧降噪返回了多张图片。");
        await assertCurrent();
        image = await persist(event);
      }
    });
    if (!image) throw new Error("图片模型没有返回尾帧降噪结果。");
    const { stdout } = await exec("ffprobe", ["-v","error","-select_streams","v:0","-show_entries","stream=width,height,codec_name","-of","json",image.path], {timeout:15000});
    const output = JSON.parse(stdout).streams[0];
    const extension = {png:"png", mjpeg:"jpg", webp:"webp"}[output?.codec_name];
    if (!extension || !output.height || Math.abs(output.width / output.height / (width / height) - 1) > 0.03) {
      throw new Error("降噪图的格式或画幅与尾帧不符，请更换图片模型后重试。");
    }
    const bytes = await fs.readFile(image.path);
    await assertCurrent();
    return { url:image.url, filename:image.filename, extension, mimeType:"image/" + (extension === "jpg" ? "jpeg" : extension),
      width:output.width, height:output.height, provider:setting.provider, model:setting.model,
      sourceShotId:reference.sourceShotId, sourceArtifact:reference.sourceArtifact, selectedIndex:reference.selectedIndex,
      sourceVideoSha256:raw.sourceVideoSha256, rawFrameSha256:frame.sha256, timestampSeconds:frame.timestampSeconds,
      durationSeconds:raw.durationSeconds, sha256:createHash("sha256").update(bytes).digest("hex") };
  } catch (error) {
    if (image) await fs.rm(image.path, {force:true});
    throw error;
  } finally {
    await fs.rm(workDir, {recursive:true,force:true});
  }
}
