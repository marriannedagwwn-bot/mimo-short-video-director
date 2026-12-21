import {
  ALL_REFERENCE_MAX_AUDIOS,
  ALL_REFERENCE_MAX_IMAGES,
  ALL_REFERENCE_MAX_VIDEO_BYTES,
  ALL_REFERENCE_MAX_VIDEOS,
  ALL_REFERENCE_MEDIA_MAX_SECONDS,
  ALL_REFERENCE_MEDIA_MIN_SECONDS
} from "../public/all-reference-limits.js";
import { DreaminaError, readDreaminaCatalogRows } from "./dreamina-http.js";

// get_agent_config snapshot (2026-12-18, sample 07). Pixel pairs are the
// provider's image_ratio_sizes, including the non-square 1K and 3K tiers.
const ratios = ["1:1","3:4","16:9","4:3","9:16","2:3","3:2","21:9"];
const pixels = {
  "1k": [[1328,1328],[1104,1472],[1664,936],[1472,1104],[936,1664],[1056,1584],[1584,1056],[2016,864]],
  "1.5k": [[1536,1536],[1296,1728],[1920,1080],[1728,1296],[1080,1920],[1248,1872],[1872,1248],[2268,972]],
  "2k": [[2048,2048],[1728,2304],[2560,1440],[2304,1728],[1440,2560],[1664,2496],[2496,1664],[3024,1296]],
  "3k": [[2880,2880],[2448,3264],[3840,2160],[3264,2448],[2160,3840],[2336,3504],[3504,2336],[4368,1872]]
};
const images = new Map([
  ["5.5", ["high_aes_general_v55",["1.5k","2k","3k"]]],
  ["5.0Pro", ["high_aes_general_v50p_large",["1.5k","2k"]]],
  ["5.0", ["high_aes_general_v50",["2k"]]],
  ["4.7", ["high_aes_general_v43",["2k"]]],
  ["4.5", ["high_aes_general_v40l",["2k"]]],
  ["3.1", ["high_aes_general_v30l_art_fangzhou:general_v3.0_18b",["1k","2k"]]],
  ["3.0", ["high_aes_general_v30l:general_v3.0_18b",["1k","2k"]]]
]);
const videos = new Map([
  ["seedance2.5","dreamina_seedance_45_pro"],
  ["seedance2.0_vip","dreamina_seedance_40_pro_vision"],
  ["seedance2.0fast_vip","dreamina_seedance_40_vision"],
  ["seedance2.0mini","dreamina_seedance_40_mini"],
  ["seedance2.0","dreamina_seedance_40_pro_vision"],
  ["seedance2.0fast","dreamina_seedance_40_vision"]
]);

// Older abbreviated responses carry just a key and a display name. Never
// supplement a partial live specification with fields from this snapshot.
function imageSnapshot(key) {
  const spec = [...images.values()].find(([name])=>name === key);
  if (!spec) throw new DreaminaError("图片模型缺少 resolution_map。");
  const resolutions = spec[1];
  const ratioSizes = Object.fromEntries(resolutions.map(res=>[res,
    Object.fromEntries(ratios.map((ratio,index)=>[ratio,pixels[res][index]]))]));
  if (key === "high_aes_general_v50p_large") {
    ratioSizes["1.5k"]["9:21"] = [972,2268];
    ratioSizes["2k"]["9:21"] = [1296,3024];
  }
  return {resolutions,defaultResolution:resolutions.includes("1.5k") ? "1.5k" : "2k",ratioSizes,source:"snapshot"};
}

function videoSnapshot(key) {
  if (![...videos.values()].includes(key)) throw new DreaminaError("视频模型缺少 options。");
  const pro = key === "dreamina_seedance_45_pro";
  const resolutions = pro || key === "dreamina_seedance_40_pro_vision" ? ["480p","720p","1080p","4k"] : ["480p","720p"];
  const maxDuration = pro ? 30 : 15;
  return {resolutions,defaultResolution:"720p",ratios:["21:9","16:9","4:3","1:1","3:4","9:16"],
    fps:24,minDuration:4,maxDuration,allowedDurations:Array.from({length:maxDuration-3},(_,i)=>4+i),source:"snapshot"};
}

const positive = n => Number.isSafeInteger(n) && n > 0;
const ratioPattern = /^[1-9]\d*:[1-9]\d*$/;
function enums(values, pattern, field) {
  if (!Array.isArray(values) || !values.length || !values.every(v=>typeof v === "string" && pattern.test(v)) ||
      new Set(values.map(v=>v.toLowerCase())).size !== values.length) {
    throw new DreaminaError("即梦缺少有效的 " + field + " 枚举。");
  }
  return values;
}

export function directResolution(spec, value) {
  const selected = value === undefined ? spec.defaultResolution : value;
  const exact = typeof selected === "string" && spec.resolutions.find(v=>v.toLowerCase() === selected.toLowerCase());
  if (!exact) throw new DreaminaError("即梦直连分辨率须选择 " + spec.resolutions.join(" / ") + "。");
  return exact;
}

function pixelRatio(width,height) {
  if (!positive(width) || !positive(height)) throw new DreaminaError("即梦图片尺寸无效。");
  let a = width, b = height;
  while (b) [a,b] = [b,a%b];
  return (width/a) + ":" + (height/a);
}

function imageSpec(row) {
  if (row.resolution_map === undefined && row.default_resolution_type === undefined) return imageSnapshot(row.key);
  const resolutions = enums(Object.keys(row.resolution_map ?? {}),/^\d+(?:\.\d+)?k$/i,"resolution_map");
  const defaultResolution = directResolution({resolutions},row.default_resolution_type ?? "2k");
  const ratioSizes = {};
  for (const res of resolutions) {
    const sizes = row.resolution_map[res]?.image_ratio_sizes;
    if (!Array.isArray(sizes) || !sizes.length) throw new DreaminaError("即梦缺少 image_ratio_sizes。");
    const table = {};
    for (const item of sizes) {
      const {width,height,ratio_type} = item ?? {};
      // The official ratio_type is a one-based enum. Pixel dimensions can be rounded.
      const ratio = item?.ratio ?? ratios[ratio_type-1] ?? (ratio_type === 13 ? "9:21" : pixelRatio(width,height));
      if (!positive(width) || !positive(height) || !ratioPattern.test(ratio) || table[ratio]) {
        throw new DreaminaError("即梦图片比例或像素表无效。");
      }
      table[ratio] = [width,height];
    }
    ratioSizes[res] = table;
  }
  return {resolutions,defaultResolution,ratioSizes};
}

function videoSpec(row) {
  if (row.options === undefined) return videoSnapshot(row.key);
  if (Array.isArray(row.options) && row.options.some(o=>typeof o?.key !== "string")) {
    throw new DreaminaError("即梦视频 options 缺少选项键。");
  }
  const opts = Array.isArray(row.options) ? Object.fromEntries(row.options.map(o=>[o.key,o])) : row.options;
  const values = key => {
    const option = opts?.[key];
    return option?.enum_val?.string_value ?? option?.enum_val?.int_value ?? option?.enum_val?.double_value ?? option;
  };
  const media = values("input_media_type");
  const unified = opts?.unified_edit?.unified_edit_config ?? opts?.unified_edit_config;
  if (opts?.unified_edit === false || (!(Array.isArray(media) && media.includes("unified_edit")) && !unified)) return null;
  const resolutions = enums(values("resolution"),/^\d+(?:\.\d+)?[pk]$/i,"resolution");
  const ratios = enums(values("video_aspect_ratio"),ratioPattern,"video_aspect_ratio");
  const index = opts.resolution?.enum_val?.default_val_idx;
  const defaultResolution = resolutions[index] ?? (index == null && resolutions.length === 1 ? resolutions[0] : undefined);
  if (index != null && !defaultResolution) throw new DreaminaError("即梦默认视频分辨率索引无效。");
  const rates = values("fps") ?? row.fps;
  const fps = Array.isArray(rates) ? rates[opts.fps?.enum_val?.default_val_idx ?? (rates.length === 1 ? 0 : -1)] : rates;
  if (!positive(fps)) throw new DreaminaError("即梦视频缺少有效 fps。");
  let frames = values("frames");
  const slider = opts.frames_slide_bar?.slide_bar_val ?? opts.frames_slide_bar;
  if (slider) {
    const {min,max,step = fps} = slider;
    if (![min,max,step].every(positive) || min > max || (max-min)%step || (max-min)/step > 10000) {
      throw new DreaminaError("即梦视频帧数范围无效。");
    }
    if (frames == null) frames = Array.from({length:(max-min)/step+1},(_,i)=>min+i*step);
    if (!Array.isArray(frames) || frames.some(n=>n<min || n>max || (n-min)%step)) throw new DreaminaError("即梦视频帧数枚举与范围冲突。");
  }
  if (!Array.isArray(frames) || !frames.length || !frames.every(positive)) throw new DreaminaError("即梦视频缺少有效帧数。");
  const allowedDurations = [...new Set(frames.map(n=>n/fps))].sort((a,b)=>a-b);
  const perModelLimits = unifiedReferenceLimits(unified);
  return {resolutions,defaultResolution,ratios,fps,allowedDurations,
    minDuration:allowedDurations[0],maxDuration:allowedDurations.at(-1),
    ...(perModelLimits ? {referenceLimits:perModelLimits} : {})};
}

function unifiedReferenceLimits(unified) {
  if (!Array.isArray(unified?.supported_materials)) return undefined;
  const byType = new Map();
  for (const item of unified.supported_materials) {
    if (Number.isSafeInteger(item?.material_type) && item?.limit && typeof item.limit === "object") {
      byType.set(item.material_type, item.limit);
    }
  }
  const countOf = (limit, fallback) => (Number.isSafeInteger(limit?.max_count) && limit.max_count >= 0 ? limit.max_count : fallback);
  const posNum = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
  const withTail = v => (Number.isInteger(v) ? v + 0.05 : v);
  const img = byType.get(1);
  const vid = byType.get(2);
  const aud = byType.get(3);
  const maxImages = img ? countOf(img, ALL_REFERENCE_MAX_IMAGES) : 0;
  const maxVideos = vid ? countOf(vid, ALL_REFERENCE_MAX_VIDEOS) : 0;
  const maxAudios = aud ? countOf(aud, ALL_REFERENCE_MAX_AUDIOS) : 0;
  const maxTotal = Number.isSafeInteger(unified.max_total_count) && unified.max_total_count > 0
    ? unified.max_total_count
    : maxImages + maxVideos + maxAudios;
  const vidMin = posNum(vid?.min_duration) ?? ALL_REFERENCE_MEDIA_MIN_SECONDS;
  const vidMaxRaw = posNum(vid?.max_duration) ?? ALL_REFERENCE_MEDIA_MAX_SECONDS;
  const vidTotalRaw = posNum(unified.max_total_video_duration) ?? vidMaxRaw;
  const audMin = posNum(aud?.min_duration) ?? ALL_REFERENCE_MEDIA_MIN_SECONDS;
  const audMaxRaw = posNum(aud?.max_duration) ?? ALL_REFERENCE_MEDIA_MAX_SECONDS;
  const audTotalRaw = posNum(unified.max_total_audio_duration) ?? audMaxRaw;
  return {
    maxImages,
    maxVideos,
    maxAudios,
    maxTotal,
    videoMinSeconds: vidMin,
    videoDisplayMinSeconds: Math.ceil(vidMin),
    videoMaxSeconds: withTail(vidMaxRaw),
    videoDisplayMaxSeconds: Math.floor(vidMaxRaw),
    videoTotalSeconds: withTail(vidTotalRaw),
    videoDisplayTotalSeconds: Math.floor(vidTotalRaw),
    videoMaxBytes: posNum(vid?.max_file_size) ? posNum(vid.max_file_size) * 1024 * 1024 : ALL_REFERENCE_MAX_VIDEO_BYTES,
    audioMinSeconds: audMin,
    audioDisplayMinSeconds: Math.ceil(audMin),
    audioMaxSeconds: withTail(audMaxRaw),
    audioDisplayMaxSeconds: Math.floor(audMaxRaw),
    audioTotalSeconds: withTail(audTotalRaw),
    audioDisplayTotalSeconds: Math.floor(audTotalRaw),
    ...(posNum(aud?.max_file_size) ? { audioMaxBytes: posNum(aud.max_file_size) * 1024 * 1024 } : {})
  };
}

function referenceLimits(config) {
  const limits = {
    max_image_count: ALL_REFERENCE_MAX_IMAGES,
    max_video_count: ALL_REFERENCE_MAX_VIDEOS,
    max_audio_count: ALL_REFERENCE_MAX_AUDIOS,
    max_resource_count: ALL_REFERENCE_MAX_IMAGES + ALL_REFERENCE_MAX_VIDEOS
  };
  for (const field of Object.keys(limits)) {
    if (config?.[field] === undefined) continue;
    if (!Number.isSafeInteger(config[field]) || config[field] < 0) throw new DreaminaError("即梦参考素材上限无效：" + field);
    limits[field] = Math.min(limits[field],config[field]);
  }
  return limits;
}

function imageInputLimits(row) {
  if (!Array.isArray(row.input_image_limit)) return [];
  return row.input_image_limit
    .filter(item=>typeof item?.ability_name === "string" && Number.isSafeInteger(item.max_image_num) && item.max_image_num >= 0)
    .map(({ability_name,max_image_num})=>({ability_name,max_image_num}));
}

export function dreaminaDirectCatalog(catalog) {
  const unavailable = [];
  function models(kind, rows, aliases, parse) {
    const list = [];
    for (const row of rows) {
      const {key,name} = row;
      if (!/^[\w.:-]{1,160}$/.test(key) || list.some(item=>item.key === key)) throw new DreaminaError("即梦目录模型键无效或重复。");
      const ids = [...aliases].filter(([,spec])=>(Array.isArray(spec) ? spec[0] : spec) === key).map(([id])=>id);
      const id = ids[0] ?? key;
      try {
        const spec = parse(row);
        if (kind === "image") spec.input_image_limit = imageInputLimits(row);
        if (spec) list.push({id,key,name,aliases:ids.slice(1),premium:id.endsWith("_vip") || id === "seedance2.5",...spec});
      } catch (error) {
        if (!(error instanceof DreaminaError)) throw error;
        unavailable.push({kind,key,reason:error.message});
      }
    }
    return list;
  }
  const result = {mode:"direct",reference_resource_config:referenceLimits(catalog.reference_resource_config),images:models("image",catalog.images,images,imageSpec),
    videos:models("video",catalog.videos,videos,videoSpec),unavailable};
  if (!result.images.length && !result.videos.length) throw new DreaminaError(unavailable[0]?.reason ?? "即梦目录无可用型号。");
  result.resolutionDefaults = Object.fromEntries(result.videos.map(row=>[row.id,row.defaultResolution
    ? {value:row.defaultResolution} : {error:"官网未声明默认分辨率，请选择。"}]));
  return result;
}

export async function dreaminaPublicCatalogSpecs(options) {
  return dreaminaDirectCatalog(await readDreaminaCatalogRows(options));
}

export function directModelSpec(catalog,kind,model) {
  const key = (kind === "image" ? images.get(model)?.[0] : videos.get(model)) ?? model;
  const spec = catalog[kind+"s"].find(row=>row.key === key);
  if (spec) return spec;
  const invalid = catalog.unavailable?.find(row=>row.key === key && row.kind === kind);
  throw new DreaminaError(invalid?.reason ?? "即梦官网目录未返回支持所选模式的模型。");
}

export function directImageSize(model, size, tier, catalog) {
  const key = images.get(model)?.[0] ?? model;
  const spec = catalog ? directModelSpec(catalog,"image",model) : imageSnapshot(key);
  const resolution_type = directResolution(spec,tier);
  const table = spec.ratioSizes[resolution_type];
  const dimensions = /^([1-9]\d{0,4})[x×]([1-9]\d{0,4})$/.exec(size);
  const ratio = dimensions ? Object.keys(table).find(r=>{
    const [w,h] = r.split(":").map(Number);
    return w*Number(dimensions[2]) === h*Number(dimensions[1]);
  }) : size;
  if (!Object.hasOwn(table,ratio)) throw new DreaminaError("即梦直连图片画幅未经核验。");
  const [width,height] = table[ratio];
  return {model:key,width,height,resolution_type};
}

export function directVideoModel(model,catalog) {
  if (catalog) return directModelSpec(catalog,"video",model).key;
  if (!videos.has(model)) throw new DreaminaError("即梦直连视频模型未经核验。");
  return videos.get(model);
}

export function validateDirectVideo(spec, {aspectRatio,durationSeconds,resolution}) {
  if (!spec.ratios.includes(aspectRatio)) throw new DreaminaError("即梦直连视频画幅须选择 " + spec.ratios.join(" / ") + "。");
  if (!spec.allowedDurations.includes(durationSeconds)) throw new DreaminaError("即梦直连视频时长不在官网可选范围内。");
  return directResolution(spec,resolution);
}
