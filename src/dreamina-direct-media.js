import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID, randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { beforeDurableProviderCall, currentDurableTaskContext, durableTaskHeartbeat } from "./durable-task-context.js";
import { DreaminaError, dreaminaFetch, dreaminaHistory, dreaminaPost } from "./dreamina-http.js";
import { ProductionStateError } from "./production-lineage.js";
import { dreaminaAuthDir } from "./dreamina-direct.js";
import { directImageSize, directModelSpec, directResolution, dreaminaPublicCatalogSpecs, validateDirectVideo } from "./dreamina-direct-models.js";
import { uploadDreaminaImage, uploadDreaminaVod } from "./dreamina-upload.js";
import { ALL_REFERENCE_MEDIA_TOTAL_SECONDS } from "../public/all-reference-limits.js";

const timeout = 30 * 60_000;
const generateQuery = "aid=513695&device_platform=web&region=cn&da_version=3.3.42&os=mac&web_component_open_flag=1&web_version=7.5.0&aigc_features=app_lip_sync";
export const unverifiedReference = "直连 HTTP 暂未核验该参考素材草稿结构，请改用即梦 CLI 或暂不附带该类素材";
const part = fields => ({type:"",id:randomUUID(),...fields});
const seed = () => randomInt(2 ** 32);

function draft(kind, abilities) {
  const video = kind === "video";
  const component = {
    type:kind + "_base_component",id:randomUUID(),min_version:video ? "1.0.0" : "3.0.2",
    aigc_mode:"workbench",metadata:part({created_platform:3,created_platform_version:"",created_time_in_ms:String(Date.now()),created_did:""}),
    ...(video ? {gen_type:10,generate_type:"gen_video"} : abilities.blend ? {gen_type:12,generate_type:"blend"} : {generate_type:"generate"}),
    abilities:part(abilities)
  };
  return JSON.stringify({
    type:"draft",id:randomUUID(),is_from_tsn:true,main_component_id:component.id,component_list:[component],
    ...(video ? {min_version:"3.3.9",min_features:["AIGC_Video_UnifiedEdit"],version:"3.3.9"}
      : abilities.blend ? {min_version:"3.3.11",min_features:["AIGC_Image_BlendUnifiedEdit"],version:"3.3.11"}
      : {min_version:"3.3.32",min_features:["AIGC_Image_GenerationParams"],version:"3.3.40"})
  });
}

function imageDraft({model,width,height,resolution_type},prompt,count) {
  return draft("image",{
    generate:part({core_param:part({
      model,background:"auto",prompt,negative_prompt:"",seed:seed(),sample_strength:0.5,
      large_image_info:part({width,height,resolution_type}),intelligent_ratio:false,generate_type:0
    })}),
    gen_option:part({gen_count:count,generate_all:false})
  });
}

function imageInfo({uri,width,height,format}) {
  return {type:"image",id:randomUUID(),source_from:"upload",platform_type:1,name:"",image_uri:uri,width,height,format,uri};
}

function materialRef(meta_type,material_idx) {
  return part({meta_type,text:"",material_ref:part({material_idx})});
}

function blendDraft({model,width,height,resolution_type},prompt,count,uploaded) {
  return draft("image",{
    blend:part({
      min_version:"3.3.11",min_features:["AIGC_Image_BlendUnifiedEdit"],
      core_param:part({model,prompt:"##"+prompt,sample_strength:0.5,
        large_image_info:part({width,height,resolution_type}),intelligent_ratio:false,generate_type:0}),
      ability_list:[part({name:"byte_edit",image_uri_list:[uploaded.uri],image_list:[imageInfo(uploaded)],strength:0.5})],
      prompt_placeholder_info_list:[part({ability_index:0})],
      postedit_param:part({generate_type:0}),
      unified_edit_input:part({
        material_list:[part({material_type:"image",image_info:{...imageInfo(uploaded),aigc_image:part({})}})],
        meta_list:[materialRef("image",0),part({meta_type:"text",text:prompt})]
      })
    }),
    gen_option:part({gen_count:count,generate_all:false})
  });
}

function videoMetaList(prompt,materials) {
  // Markers number each kind separately. The wire format indexes the whole list.
  const positions = {image:[],video:[],audio:[]};
  materials.forEach(({material_type},index)=>positions[material_type]?.push(index));
  const parts = [];
  let cursor = 0;
  for (const match of prompt.matchAll(/(?:@(图片|视频|音频)|参考(图|视频|音频))([1-9]\d*)/gu)) {
    const token = match[1] || match[2];
    const kind = (token === "图片" || token === "图") ? "image" : token === "视频" ? "video" : "audio";
    const index = positions[kind][Number(match[3])-1];
    if (index === undefined) continue;
    if (cursor < match.index) parts.push(part({meta_type:"text",text:prompt.slice(cursor,match.index)}));
    parts.push(materialRef(kind,index));
    cursor = match.index + match[0].length;
  }
  if (!parts.length) return [{meta_type:"text",text:prompt}];
  if (cursor < prompt.length) parts.push(part({meta_type:"text",text:prompt.slice(cursor)}));
  return parts;
}

function videoDraft({key,fps}, prompt, materials, {resolution,aspectRatio,durationSeconds}) {
  const unified_edit_input = part({material_list:materials,meta_list:videoMetaList(prompt,materials)});
  return draft("video",{gen_video:part({
    text_to_video_params:part({
      video_gen_inputs:[part({min_version:"3.3.9",prompt:"",video_mode:2,fps,
        duration_ms:durationSeconds * 1000,resolution,unified_edit_input})],
      video_aspect_ratio:aspectRatio,seed:seed(),model_req_key:key
    }),
    video_ref_params:part({generate_type:0})
  })});
}

async function check(connection) {
  connection.signal?.throwIfAborted();
  await connection.assertCurrent?.();
  await currentDurableTaskContext()?.assertFrozenContextCurrent?.();
  connection.signal?.throwIfAborted();
}

async function generationCatalog(connection, prompt) {
  if (typeof prompt !== "string" || !prompt.trim()) throw new DreaminaError("即梦提示词不能为空。");
  await check(connection);
  return dreaminaPublicCatalogSpecs(connection);
}

function identifier(value) {
  if (typeof value !== "string" || value === "." || value === ".." || !/^[a-zA-Z0-9._-]{1,160}$/.test(value)) throw new DreaminaError("即梦直连任务编号无效。");
  return value;
}

// Recovery and account history share a private index. Neither contains URLs,
// user inputs, session data or task bodies. No provider list API is assumed.
function receiptDir(connection) {
  return path.join(connection.dir ?? dreaminaAuthDir(),"receipts",identifier(connection.user));
}

// Durable progress is merged, not replaced. Reset only transient telemetry.
// Identifiers and the batch receipt list must survive every subsequent patch.
function heartbeat(progressStage, fields = {}) {
  return durableTaskHeartbeat({
    progressStage, progressSource:"stage", progressPercent:null,
    uploadedReferences:null, totalReferences:null, queueIndex:null, queueLength:null,
    forecastQueueSeconds:null, forecastGenerateSeconds:null,
    estimatedRemainingSeconds:null, elapsedSeconds:null,
    finishedImageCount:null, totalImageCount:null, downloadPercent:null,
    ...fields
  },{stallMs:timeout});
}

const countOrNull = (n,min = 0) => Number.isSafeInteger(n) && n >= min ? n : null;
const seconds = value => Number.isFinite(value) && value >= 0 ? countOrNull(Math.round(value)) : null;

function taskTelemetry(record,kind,state) {
  const fields = {};
  if (kind === "image") {
    const total = countOrNull(record.total_image_count,2);
    if (total !== null) {
      fields.totalImageCount = total;
      const finished = countOrNull(record.finished_image_count);
      fields.finishedImageCount = finished !== null && finished <= total ? finished : null;
    }
  }
  if (state === "queued") {
    const forecastQueueSeconds = seconds(record.forecast_queue_cost);
    return {...fields,queueIndex:countOrNull(record.queue_info?.queue_idx),
      queueLength:countOrNull(record.queue_info?.queue_length,1),
      forecastQueueSeconds,estimatedRemainingSeconds:forecastQueueSeconds};
  }
  if (state !== "running") return fields;
  const forecastGenerateSeconds = countOrNull(seconds(record.forecast_generate_cost),1);
  const remoteCreatedAtMs = Number.isFinite(record.created_time) && record.created_time > 0
    ? countOrNull(Math.round(record.created_time * 1000),1) : null;
  const elapsedSeconds = remoteCreatedAtMs === null ? null : Math.max(0,Math.floor((Date.now()-remoteCreatedAtMs)/1000));
  const estimatedRemainingSeconds = elapsedSeconds !== null && forecastGenerateSeconds !== null && elapsedSeconds < forecastGenerateSeconds
    ? forecastGenerateSeconds - elapsedSeconds : null;
  return {...fields,forecastGenerateSeconds,elapsedSeconds,estimatedRemainingSeconds};
}

async function saveReceipt(connection, receipt, kind, batch, record) {
  const dir = receiptDir(connection);
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const file = path.join(dir,kind + "-" + identifier(receipt.submitId) + ".json");
  const tmp = file + "." + randomUUID();
  try {
    await fs.writeFile(tmp,JSON.stringify(receipt),{mode:0o600,flag:"wx"});
    await fs.rename(tmp,file);
  } finally { await fs.rm(tmp,{force:true}); }
  if (batch) {
    batch.receipts ??= [];
    const i = batch.receipts.findIndex(item => item.submitId === receipt.submitId);
    if (i < 0) batch.receipts.push(receipt);
    else batch.receipts[i] = receipt;
  }
  const queued = record?.queue_info?.queue_status === 1;
  await heartbeat(!record ? "submitting" : queued ? "queued" : "generating",{
    remoteTaskId:receipt.submitId, dreaminaReceipt:receipt,
    ...(batch && {dreaminaReceipts:[...batch.receipts]}),
    ...(record && taskTelemetry(record,kind,queued ? "queued" : "running"))
  });
}

function rejectFailure(data) {
  if (data?.fail_code || data?.fail_starling_key || data?.fail_starling_message || data?.status === 30) {
    throw new DreaminaError("即梦任务失败或审核未通过，已停止，未自动重试。");
  }
}

async function submit(connection, {kind,model,key,resolution,content,count}, batch) {
  const submitId = randomUUID();
  const metrics = kind === "image" ? {generateId:submitId,promptSource:"custom",generateCount:count}
    : {originSubmitId:submitId,functionMode:"omni_reference",generatorFeature:"omniReference",batchNumber:1};
  const body = {extend:{root_model:key},submit_id:submitId,metrics_extra:JSON.stringify(metrics),
    draft_content:content,http_common_info:{aid:513695}};
  const pending = {provider:"Dreamina",submitId,model,resolution};
  await beforeDurableProviderCall("dreamina_direct_" + kind,timeout);
  await check(connection);
  await saveReceipt(connection,pending,kind,batch);
  await check(connection);
  currentDurableTaskContext()?.providerRequestStarted?.();
  const {data} = await dreaminaPost("/mweb/v1/aigc_draft/generate",body,connection,generateQuery);
  rejectFailure(data);
  const record = data?.aigc_data;
  rejectFailure(record);
  rejectFailure(record?.task);
  if (record?.task?.resp_ret && !["","0",0].includes(record.task.resp_ret.ret)) throw new DreaminaError("即梦提交任务失败，未重试。");
  if (record?.submit_id !== submitId || (record.uid !== undefined && record.uid !== connection.uid) ||
      (record.task?.submit_id !== undefined && record.task.submit_id !== submitId) ||
      (record.task?.history_id !== undefined && record.task.history_id !== record.history_record_id)) {
    throw new DreaminaError("即梦提交回执与账号或任务不符。");
  }
  const receipt = {...pending,historyId:identifier(record.history_record_id)};
  const taskId = identifier(record.task?.task_id);
  await saveReceipt(connection,receipt,kind,batch,record);
  return {receipt,taskId};
}

async function query(connection, receipt, kind, taskId) {
  await check(connection);
  const submitId = identifier(receipt.submitId);
  const reply = await dreaminaPost("/mweb/v1/get_history_by_ids",{submit_ids:[submitId]},connection);
  await check(connection);
  rejectFailure(reply.data);
  const record = reply.data?.[submitId];
  if (!record || record.uid !== connection.uid || record.submit_id !== submitId) throw new DreaminaError("即梦未返回当前账号的匹配任务。");
  rejectFailure(record);
  rejectFailure(record.task);
  const ids = {submitId,historyId:identifier(record.history_record_id),taskId:identifier(record.task?.task_id)};
  if ((receipt.historyId !== undefined && receipt.historyId !== ids.historyId) || (taskId && ids.taskId !== taskId)) {
    throw new DreaminaError("即梦历史编号或任务编号与提交回执不符。");
  }
  if (!["","0",0].includes(record.task?.resp_ret?.ret)) throw new DreaminaError("即梦任务回执异常，已停止。");
  const state = dreaminaHistory(reply,{uid:connection.uid,receipt:ids,kind});
  if (state.status === 20 && state.queue === 2) state.state = "running";
  if (state.state === "unknown") throw new DreaminaError("即梦返回未经核验的任务与队列状态组合。");
  return {...state,...ids,telemetry:taskTelemetry(record,kind,state.state)};
}

async function poll(connection, {receipt,taskId}, kind) {
  let current = receipt;
  for (;;) {
    const state = await query(connection,current,kind,taskId);
    taskId = state.taskId;
    current = {...current,historyId:state.historyId};
    if (state.state === "succeeded") return {assets:state.assets,receipt:current};
    await heartbeat(state.state === "queued" ? "queued" : "generating",{
      remoteTaskId:current.submitId,...state.telemetry
    });
    await delay(connection.pollMs ?? 3000,undefined,{signal:connection.signal});
  }
}

function downloadUrl(raw) {
  let url;
  try { url = new URL(raw); } catch {}
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !/\.(?:byteimg|bytecdn|byteoversea|ibytedtos|douyinvod|bytedancevod|volces|jianying|jimeng|bytedanceapi|vlabvod|bytetos|douyinpic|capcutvod)\.com$/.test(url.hostname)) {
    throw new DreaminaError("即梦下载域名不在允许范围。");
  }
  return url.href;
}

function mediaType(bytes,kind,source = "下载文件") {
  if (kind === "video") {
    if (bytes.length >= 12 && bytes.toString("latin1",4,8) === "ftyp") return "video/mp4";
  } else if (kind === "audio") {
    if (bytes.length >= 12 && bytes.toString("latin1",0,4) === "RIFF" && bytes.toString("latin1",8,12) === "WAVE") return "audio/wav";
    if (bytes.length >= 3 && bytes.toString("latin1",0,3) === "ID3") return "audio/mpeg";
    if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg";
    if (bytes.length >= 12 && bytes.toString("latin1",4,8) === "ftyp") return "audio/mp4";
    if (bytes.length >= 4 && bytes.toString("latin1",0,4) === "OggS") return "audio/ogg";
    if (bytes.length >= 4 && bytes.toString("latin1",0,4) === "fLaC") return "audio/flac";
  } else {
    if (bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))) return "image/png";
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
    if (bytes.toString("latin1",0,4) === "RIFF" && bytes.toString("latin1",8,12) === "WEBP") return "image/webp";
  }
  throw new DreaminaError("即梦" + source + "为空或媒体魔数不匹配。");
}

async function downloadBytes(response, signal) {
  const interrupted = () => {
    signal?.throwIfAborted();
    throw new DreaminaError("即梦媒体下载中断。");
  };
  if (typeof response.body?.getReader !== "function") {
    try { return Buffer.from(await response.arrayBuffer()); }
    catch { interrupted(); }
  }
  // Fetch may expose decoded bytes while Content-Length describes compressed bytes.
  const encoding = response.headers?.get?.("content-encoding");
  const length = response.headers?.get?.("content-length");
  const total = (!encoding || encoding === "identity") && /^\d+$/.test(length) ? countOrNull(Number(length),1) : null;
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0, lastPercent = 0, lastAt = Date.now();
  try {
    for (;;) {
      signal?.throwIfAborted();
      let chunk;
      try { chunk = await reader.read(); }
      catch { interrupted(); }
      if (chunk.done) break;
      const {value} = chunk;
      chunks.push(value);
      loaded += value.byteLength;
      if (!total) continue;
      if (loaded > total) interrupted();
      const downloadPercent = Math.min(99,Math.floor(loaded / total * 100));
      const now = Date.now();
      if (downloadPercent > lastPercent && (downloadPercent-lastPercent >= 5 || now-lastAt >= 400 || downloadPercent === 99)) {
        await heartbeat("downloading",{downloadPercent});
        lastPercent = downloadPercent;
        lastAt = now;
      }
    }
    if (total && loaded !== total) interrupted();
    return Buffer.concat(chunks,loaded);
  } catch (error) {
    try { await reader.cancel?.(); } catch { /* Preserve the original read or heartbeat error. */ }
    throw error;
  } finally {
    reader.releaseLock?.();
  }
}

async function download(connection, asset) {
  await check(connection);
  await heartbeat("downloading");
  const response = await dreaminaFetch(downloadUrl(asset.url),{method:"GET"},connection);
  if (!response.ok) throw new DreaminaError("即梦下载 HTTP " + response.status);
  const bytes = await downloadBytes(response,connection.signal);
  await check(connection);
  return {bytes,type:mediaType(bytes,asset.kind)};
}

const referenceCache = new Map();
const injectedCaches = new WeakMap();

async function uploadReference(connection,kind,bytes,artifact = null) {
  await check(connection);
  const {fetchImpl,user} = connection;
  if (fetchImpl && !injectedCaches.has(fetchImpl)) injectedCaches.set(fetchImpl,new Map());
  const cache = fetchImpl ? injectedCaches.get(fetchImpl) : referenceCache;
  const key = identifier(user) + ":" + kind + ":" + createHash("sha256").update(bytes).digest("hex");
  const now = Date.now();
  for (const [id,entry] of cache) if (entry.expiresAt <= now) cache.delete(id);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key,hit);
    return hit.material;
  }
  let material;
  if (kind === "image") {
    material = await uploadDreaminaImage(bytes,connection);
  } else if (kind === "audio") {
    const {vid,videoMeta} = await uploadDreaminaVod(bytes,{...connection,fileType:"video"});
    const metaDuration = Number(videoMeta?.Duration);
    const fallbackDuration = Number(artifact?.durationSeconds);
    const duration = Number.isFinite(metaDuration) && metaDuration > 0
      ? Math.round(metaDuration * 1000)
      : (Number.isFinite(fallbackDuration) && fallbackDuration > 0 ? Math.round(fallbackDuration * 1000) : 0);
    if (!vid || !Number.isSafeInteger(duration) || duration <= 0) {
      throw new DreaminaError("即梦 VOD 参考音频缺少有效 Vid 或时长。");
    }
    material = {vid,duration};
  } else {
    const {vid,videoMeta} = await uploadDreaminaVod(bytes,{...connection,fileType:"video"});
    const {Width:width,Height:height,Duration} = videoMeta ?? {};
    const duration = Number.isFinite(Duration) && Math.round(Duration * 1000);
    if (!vid || ![width,height,duration].every(n=>Number.isSafeInteger(n) && n > 0)) {
      throw new DreaminaError("即梦 VOD 参考视频缺少有效 Vid、宽高或时长。");
    }
    material = {vid,width,height,duration,fps:0};
  }
  await check(connection);
  cache.set(key,{material,expiresAt:Date.now()+20*60_000});
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  return material;
}

function referenceImageBytes(data) {
  const match = typeof data === "string" && /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/u.exec(data);
  if (!match) throw new DreaminaError("即梦参考图须为 PNG、JPEG 或 WebP 的 Base64 数据。");
  const bytes = Buffer.from(match[2],"base64");
  if (bytes.toString("base64") !== match[2] || mediaType(bytes,"image","参考图") !== match[1]) {
    throw new DreaminaError("即梦参考图编码或声明格式与内容不符。");
  }
  return bytes;
}

export async function generateDreaminaDirectImages(request, onEvent, connection) {
  const data = request.referenceImageDataUrl;
  const reference = data == null || data === "" ? null : referenceImageBytes(data);
  const {model,count,prompt} = request;
  if (!Number.isInteger(count) || count < 1 || count > 4) throw new DreaminaError("即梦直连画布图片数量须为 1–4。");
  const catalog = await generationCatalog(connection,prompt);
  const spec = directImageSize(model,request.size,request.imageSize,catalog);
  let content;
  if (reference) {
    const limits = directModelSpec(catalog,"image",model).input_image_limit;
    if (!limits.some(item=>item.ability_name === "byte_edit" && item.max_image_num >= 1)) {
      throw new DreaminaError("即梦所选模型未声明支持图生图（byte_edit），请更换模型或移除参考图。");
    }
    await heartbeat("uploading",{uploadedReferences:0,totalReferences:1});
    const uploaded = await uploadReference(connection,"image",reference);
    await heartbeat("uploading",{uploadedReferences:1,totalReferences:1});
    content = blendDraft(spec,prompt,count,uploaded);
  } else {
    content = imageDraft(spec,prompt,count);
  }
  const order = await submit(connection,{kind:"image",model,key:spec.model,count,resolution:spec.resolution_type,content});
  const {assets} = await poll(connection,order,"image");
  if (assets.length < count) throw new DreaminaError("即梦返回的图片少于申请数量。");
  for (let i=0; i<count; i++) {
    const {bytes,type} = await download(connection,assets[i]);
    await onEvent({type:"image_generation.partial_succeeded",provider:"Dreamina",model,image_index:i,
      b64_json:bytes.toString("base64"),mime_type:type});
  }
  await check(connection);
  await onEvent({type:"image_generation.completed",provider:"Dreamina",model});
}

async function finishVideo(connection, order, outputPath) {
  return writeVideo(connection,await poll(connection,order,"video"),outputPath);
}

async function writeVideo(connection, {assets,receipt}, outputPath) {
  if (assets.length !== 1) throw new DreaminaError("即梦未返回本候选唯一的视频。");
  const {bytes} = await download(connection,assets[0]);
  await fs.writeFile(outputPath,bytes,{mode:0o600,signal:connection.signal});
  await check(connection);
  return receipt;
}

export async function generateDreaminaDirectVideo(request, connection, batch = {}) {
  const {model,prompt,inputArtifacts = [],parameters} = request;
  if (inputArtifacts.some(a => !["image","video","audio"].includes(a.mediaType))) throw new DreaminaError(unverifiedReference);
  const catalog = await generationCatalog(connection,prompt);
  const spec = directModelSpec(catalog,"video",model);
  const rl = spec.referenceLimits;
  const max_image_count = rl ? rl.maxImages : catalog.reference_resource_config.max_image_count;
  const max_video_count = rl ? rl.maxVideos : catalog.reference_resource_config.max_video_count;
  const max_audio_count = rl ? rl.maxAudios : (catalog.reference_resource_config.max_audio_count ?? 3);
  const max_resource_count = rl ? rl.maxTotal : catalog.reference_resource_config.max_resource_count;
  const images = inputArtifacts.filter(a=>a.mediaType === "image").length;
  const videos = inputArtifacts.filter(a=>a.mediaType === "video").length;
  const audios = inputArtifacts.filter(a=>a.mediaType === "audio").length;
  if (rl && rl.maxVideos === 0 && videos > 0) throw new DreaminaError("所选即梦模型不支持参考视频。");
  if (rl && rl.maxAudios === 0 && audios > 0) throw new DreaminaError("所选即梦模型不支持参考音频。");
  if (images > max_image_count || videos > max_video_count || audios > max_audio_count || inputArtifacts.length > max_resource_count) {
    throw new DreaminaError(`即梦全能参考最多 ${max_image_count} 张图片、${max_video_count} 段视频、${max_audio_count} 段音频，共 ${max_resource_count} 项素材。`);
  }
  const resolution = validateDirectVideo(spec,parameters);
  const materials = [];
  const totalReferences = inputArtifacts.length;
  const maxVideoTotalMs = (rl ? rl.videoTotalSeconds : ALL_REFERENCE_MEDIA_TOTAL_SECONDS) * 1000;
  const displayVideoTotalSec = rl ? rl.videoDisplayTotalSeconds : 15;
  const maxAudioTotalMs = (rl ? rl.audioTotalSeconds : ALL_REFERENCE_MEDIA_TOTAL_SECONDS) * 1000;
  const displayAudioTotalSec = rl ? rl.audioDisplayTotalSeconds : 15;
  let videoMs = 0;
  let audioMs = 0;
  for (const [i,artifact] of inputArtifacts.entries()) {
    await check(connection);
    await heartbeat("uploading",{uploadedReferences:i,totalReferences});
    const bytes = await fs.readFile(artifact.path,{signal:connection.signal});
    const kind = artifact.mediaType;
    mediaType(bytes,kind,"参考素材");
    const uploaded = await uploadReference(connection,kind,bytes,artifact);
    if (kind === "video") {
      if (rl && (uploaded.duration < rl.videoMinSeconds * 1000 || uploaded.duration > rl.videoMaxSeconds * 1000)) {
        throw new DreaminaError(`即梦参考视频单段时长须在 ${rl.videoDisplayMinSeconds}–${rl.videoDisplayMaxSeconds} 秒之间。`);
      }
      videoMs += uploaded.duration;
      if (videoMs > maxVideoTotalMs) throw new DreaminaError(`即梦参考视频总时长超过 ${displayVideoTotalSec} 秒。`);
      materials.push(part({material_type:kind,video_info:{type:"video",id:randomUUID(),source_from:"upload",name:"",...uploaded}}));
    } else if (kind === "audio") {
      if (rl && (uploaded.duration < rl.audioMinSeconds * 1000 || uploaded.duration > rl.audioMaxSeconds * 1000)) {
        throw new DreaminaError(`即梦参考音频单段时长须在 ${rl.audioDisplayMinSeconds}–${rl.audioDisplayMaxSeconds} 秒之间。`);
      }
      audioMs += uploaded.duration;
      if (audioMs > maxAudioTotalMs) throw new DreaminaError(`即梦参考音频总时长超过 ${displayAudioTotalSec} 秒。`);
      const rawName = String(artifact.name || "").trim();
      const name = rawName ? path.parse(rawName).name.slice(0,80) : "";
      materials.push(part({material_type:kind,audio_info:{type:"audio",id:randomUUID(),source_from:"upload",vid:uploaded.vid,duration:uploaded.duration,name}}));
    } else {
      materials.push(part({material_type:kind,image_info:imageInfo(uploaded)}));
    }
    await heartbeat("uploading",{uploadedReferences:i+1,totalReferences});
  }
  const order = await submit(connection,{kind:"video",model,key:spec.key,resolution,
    content:videoDraft(spec,prompt,materials,{...parameters,resolution})},batch);
  return finishVideo(connection,order,request.outputPath);
}

async function videoReceipts(connection,receipts,model,parameters = {}) {
  if (!Array.isArray(receipts) || !receipts.length) throw new DreaminaError("即梦缺少直连回执。");
  await check(connection);
  const catalog = await dreaminaPublicCatalogSpecs(connection);
  const batch = receipts.map(raw => {
    const selected = raw?.model ?? model;
    const spec = directModelSpec(catalog,"video",selected);
    if (raw?.provider !== "Dreamina" || (model && directModelSpec(catalog,"video",model) !== spec)) {
      throw new DreaminaError("即梦找回模型或供应商不匹配。");
    }
    for (const {aspectRatio,durationSeconds} of [raw,parameters]) {
      if (aspectRatio !== undefined && !spec.ratios.includes(aspectRatio)) throw new DreaminaError("即梦找回画幅不匹配。");
      if (durationSeconds !== undefined && !spec.allowedDurations.includes(durationSeconds)) throw new DreaminaError("即梦找回时长不匹配。");
    }
    const tier = raw.resolution ?? parameters.resolution;
    const resolution = tier === undefined ? undefined : directResolution(spec,tier);
    if (parameters.resolution !== undefined && directResolution(spec,parameters.resolution) !== resolution) {
      throw new DreaminaError("即梦找回回执与原任务分辨率冲突。");
    }
    return {provider:"Dreamina",submitId:identifier(raw.submitId),model:selected,
      ...(raw.historyId !== undefined && {historyId:identifier(raw.historyId)}),...(resolution && {resolution})};
  });
  if (new Set(batch.map(row => row.submitId)).size !== batch.length) throw new DreaminaError("即梦找回回执重复。");
  return batch;
}

export async function resumeDreaminaDirectShotVideo({connection,receipts,model,parameters,outputPathForCandidate}) {
  const batch = await videoReceipts(connection,receipts,model,parameters);
  const videos = [];
  for (const [candidateIndex,receipt] of batch.entries()) {
    const outputPath = outputPathForCandidate(candidateIndex);
    await heartbeat("generating",{remoteTaskId:receipt.submitId,dreaminaReceipt:receipt,
      dreaminaReceipts:[...batch],completedCandidates:candidateIndex,candidateCount:batch.length});
    const completed = await finishVideo(connection,{receipt},outputPath);
    batch[candidateIndex] = completed;
    videos.push({candidateIndex,outputPath,receipt:completed});
  }
  return {videos};
}

// A manual HTTP recovery checks each candidate once. Do not create partial
// output files if another candidate in the same batch is still pending.
export async function recoverDreaminaDirectShotVideo({connection,receipts,model,parameters,outputPathForCandidate}) {
  const ready = [];
  for (const receipt of await videoReceipts(connection,receipts,model,parameters)) {
    const state = await query(connection,receipt,"video");
    if (state.state !== "succeeded") {
      throw new ProductionStateError("即梦尚未完成生成，请稍后重新获取结果。", {httpStatus:409});
    }
    ready.push({assets:state.assets,receipt:{...receipt,historyId:state.historyId}});
  }
  const videos = [];
  for (const [candidateIndex,result] of ready.entries()) {
    const outputPath = outputPathForCandidate(candidateIndex);
    const receipt = await writeVideo(connection,result,outputPath);
    videos.push({candidateIndex,outputPath,receipt});
  }
  return {videos};
}

export async function directTaskHistory(connection,limit,offset) {
  const dir = receiptDir(connection);
  let files;
  try { files = await fs.readdir(dir); }
  catch (error) { if (error.code === "ENOENT") return {tasks:[]}; throw error; }
  const rows = await Promise.all(files.filter(name => /^(image|video)-[\w-]+\.json$/.test(name)).map(async name => {
    const file = path.join(dir,name);
    return {file,mtime:(await fs.stat(file)).mtimeMs,type:name.split("-")[0]};
  }));
  const tasks = [];
  for (const {file,type} of rows.sort((a,b)=>b.mtime-a.mtime).slice(offset,offset+limit)) {
    const {submitId} = JSON.parse(await fs.readFile(file,"utf8"));
    tasks.push({submitId:identifier(submitId),type,status:"unknown"});
  }
  await check(connection);
  return {tasks};
}

export async function directTaskStatus(connection,submitId,downloadRequest) {
  for (const kind of ["image","video"]) {
    const file = path.join(receiptDir(connection),kind + "-" + identifier(submitId) + ".json");
    let receipt;
    try { receipt = JSON.parse(await fs.readFile(file,"utf8")); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    if (receipt.submitId !== submitId) throw new DreaminaError("即梦本地回执编号冲突。");
    const result = await query(connection,receipt,kind);
    if (downloadRequest) {
      const asset = result.assets?.[downloadRequest.index];
      if (kind !== downloadRequest.kind || !asset) throw new DreaminaError("即梦未找到匹配的已完成素材。");
      return download(connection,asset);
    }
    return {submitId,type:kind,status:result.state === "succeeded" ? "success" : result.state,
      queueStatus:result.queue,[kind+"s"]:result.assets?.length ?? 0,
      ...Object.fromEntries(["queueIndex","queueLength","estimatedRemainingSeconds"]
        .filter(key=>result.telemetry[key] != null).map(key=>[key,result.telemetry[key]]))};
  }
  throw new DreaminaError("当前即梦账号没有此直连任务回执。");
}
