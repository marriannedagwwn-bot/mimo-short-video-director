import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { ProductionStateError } from "./production-lineage.js";

const exec = promisify(execFile);
function invalid(message) {
  throw new ProductionStateError(message, {code:"CANVAS_SUBTITLE_REGION_INVALID", httpStatus:400});
}

// Sample both sides of the caption on every frame and interpolate just the selected rectangle.
export function subtitleFilter(region, width, height) {
  if (!region || ![region.x, region.y, region.width, region.height].every(Number.isFinite)
      || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
      || region.x + region.width > 1.000001 || region.y + region.height > 1.000001) invalid("请在画面内框选字幕。");
  const even = n => 2 * Math.floor(n / 2);
  const x = even(region.x * width), y = even(region.y * height);
  const w = even((region.x + region.width) * width) - x, h = even((region.y + region.height) * height) - y;
  if (w < 2 || h < 2 || h > height - 4) invalid("请缩小选区到字幕附近，并保留一些背景。");
  const top = y >= 2 ? y - 2 : y + h, bottom = y + h + 2 <= height ? y + h : top;
  return `[0:v:0]format=yuv420p,split=3[base][a][b];[a]crop=${w}:2:${x}:${top},scale=${w}:${h}[top];[b]crop=${w}:2:${x}:${bottom},scale=${w}:${h}[bottom];[top][bottom]blend=all_expr='A*(1-Y/H)+B*Y/H'[patch];[base][patch]overlay=${x}:${y}[clean]`;
}

export async function renderSubtitleCopy(source, mode, region, publish) {
  const {stdout} = await exec("ffprobe", ["-v","error","-show_streams","-of","json",source], {timeout:15000});
  const streams = JSON.parse(stdout).streams;
  const video = streams.find(s=>s.codec_type === "video");
  if (!video) invalid("没有找到视频轨。");
  const encode = ["-c:v",process.platform === "darwin" ? "h264_videotoolbox" : "libx264",
    "-b:v",String(Math.max(1500000,Number(video.bit_rate) || 8000000)),"-pix_fmt","yuv420p"];
  const audio = streams.filter(s=>s.codec_type === "audio").every(s=>s.codec_name === "aac") ? ["-c:a","copy"] : ["-c:a","aac","-b:a","192k"];
  let args;
  if (mode === "track") {
    if (!streams.some(s=>s.codec_type === "subtitle")) invalid("视频没有独立字幕轨。画面里的字幕请使用框选擦除。");
    args = ["-map","0:v:0",...(["h264","hevc","vp9","av1","mpeg4"].includes(video.codec_name) ? ["-c:v","copy"] : encode)];
  } else if (mode === "region") {
    const rotation = Number(video.side_data_list?.find(row=>row.rotation !== undefined)?.rotation || video.tags?.rotate || 0);
    const rotated = Math.abs(rotation % 180) === 90;
    const filter = subtitleFilter(region, rotated ? video.height : video.width, rotated ? video.width : video.height);
    args = ["-filter_complex",filter,"-map","[clean]",...encode];
  } else invalid("请选择去字幕方式。");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"mimo-subtitles-"));
  try {
    const file = path.join(dir,"clean.mp4");
    await exec("ffmpeg", ["-nostdin","-v","error","-i",source,...args,"-map","0:a?",...audio,"-sn","-movflags","+faststart",file], {timeout:180000,killSignal:"SIGKILL"});
    return await publish(file);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
