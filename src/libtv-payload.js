import {randomUUID} from "node:crypto";
import models from "./libtv-models.json" with {type:"json"};

// Snapshot of the generation settings published with the LibTV canvas, 2026-12-15.
// Keep persisted IDs from the initial two-model release usable.
export const modelKey = id => String(id || "").replace(/^direct-(?=z-image$|viduq3-pro$)/,"");
export function modelInfo(type,id) {
  const model = modelKey(id);
  const info = models[model];
  if (!Object.hasOwn(models,model) || info.type !== type) throw Error("请在画布中重新选择支持的 LibTV 模型。");
  return {...info,model};
}
export function modelList(type) {
  return Object.entries(models).filter(([,m])=>m.type===type).map(([id,m])=>({id,name:m.name}));
}
export function modelFormats(type,id,reference) {
  const {ratios,sizes,mode,max} = modelInfo(type,id);
  return reference && (!mode || !max) ? [] : [{ratios,sizes}];
}

export function referenceSlots(spec) {
  const slots = [];
  const count = spec.imageCount ?? (spec.reference && spec.type==="image" ? 1 : 0);
  if (!Number.isInteger(count) || count<0 || count>64) throw Error("参考图片数量无效。");
  for (let i=0;i<count;i++) slots.push({type:"image"});
  for (const type of ["video","audio"]) {
    const durations = spec[type+"Durations"] ?? [];
    if (!Array.isArray(durations) || durations.length>10) throw Error("请核对参考素材数量。");
    for (const duration of durations) {
      if (!Number.isFinite(duration) || duration<=0) throw Error("参考素材时长未知，请重新选择。");
      slots.push({type,duration});
    }
  }
  if (spec.reference && !slots.length) throw Error("缺少参考素材信息。");
  return slots.map((s,i)=>({...s,url:"https://mimo.invalid/reference/"+i}));
}

export function payload(spec,prompt="",refs=referenceSlots(spec)) {
  const {type}=spec;
  const m=modelInfo(type,spec.model);
  const size=spec.resolution || m.size;
  if (!m.ratios.includes(spec.ratio) || !m.sizes.includes(size)) throw Error(m.name+" 不支持该画幅或分辨率。");
  if (spec.reference && !refs.length) throw Error("未能读取参考素材。");
  const video=type==="video";
  const modeType=refs.length ? m.mode : video ? "text2video" : "text2image";
  if (!modeType || refs.length > m.max || refs.some(r=>!["image","video","audio"].includes(r.type) || !r.url))
    throw Error(m.name+" 不支持当前参考素材组合。");
  const params={prompt,model:m.model,count:1,modeType,ratio:refs.length && m.auto || spec.ratio,
    [m.sizeField]:size,...m.defaults,textList:[],imageLabelList:[],infiniteSwitch:0};
  if (video) {
    const [min,max]=m.duration;
    if (!Number.isInteger(spec.duration) || spec.duration<min || spec.duration>max) throw Error(m.name+" 时长须为 "+min+"–"+max+" 秒。");
    params.duration=spec.duration;
    params.portraitGridRetry=0;
  }
  const mixed=modeType==="mixed2video";
  if (refs.length && refs.every(r=>r.type==="audio") && !m.limits?.allowAudioOnly) throw Error("当前模型需要同时提供图片或视频。");
  for (const kind of ["image","video","audio"]) {
    const list=refs.filter(r=>r.type===kind);
    const max=video ? m.limits?.[kind+"Max"] : kind==="image" ? m.max : 0;
    if (list.length>(max ?? 0)) throw Error(m.name+" 不支持此数量的"+({image:"图片",video:"视频",audio:"音频"})+"参考。");
    params[kind+"List"]=mixed ? [] : list.map(r=>r.url);
    if (list.length) params[kind+"ListV2"]=list.map(({url,duration})=>({url,...(duration ? {duration} : {})}));
  }
  if (mixed) params.mixedList=refs.map(({type,url})=>({type,url}));
  else params.imageLabelList=params.imageList.map(()=>null);
  return {provider:m.provider,model:m.model,taskType:type,requestId:randomUUID(),params};
}
