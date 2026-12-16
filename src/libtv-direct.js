import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { beforeDurableProviderCall, currentDurableTaskContext, durableTaskHeartbeat } from "./durable-task-context.js";
import { payload, modelInfo, modelKey } from "./libtv-payload.js";
import { uploadReference } from "./libtv-upload.js";

const loginBase = "https://passport.liblib.art/api/www/weixin/login/v2/qrcode/";
const mediaBase = "https://api.liblib.tv/api/task/generation/";
const memberUrl = "https://api2.liblib.art/api/www/member/account";
const digest = value => createHash("sha256").update(value).digest("hex");
const valid = value => Number.isFinite(value) && value >= 0;
async function request(url, body, token, signal) {
  const timeout = AbortSignal.timeout(20000);
  const res = await fetch(url, {
    method:body ? "POST" : "GET", redirect:"error",
    headers:{"Content-Type":"application/json", ...(token ? {token} : {})},
    body:body ? JSON.stringify(body) : undefined,
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout
  });
  if (!res.ok) throw Error("LibTV 直连 HTTP " + res.status);
  const result = await res.json();
  if ([401,10001].includes(result.code)) throw Error("LibTV 直连登录已失效，请重新扫码。");
  if (result.code !== 0 || !result.data) throw Error("LibTV 直连请求未通过，业务码 " + result.code);
  return result.data;
}

const flows = new Map();
export async function beginDirect(version) {
  const now = Date.now();
  for (const [id, f] of flows) if (f.until <= now || f.version !== version) flows.delete(id);
  if (flows.size >= 6) throw Error("请等待已有二维码过期后再重试。");
  const data = await request(loginBase+"create", {});
  const url = new URL(data.qrCodeUrl);
  if (!data.ticket || url.hostname !== "mp.weixin.qq.com" || url.pathname !== "/cgi-bin/showqrcode" || !(data.expiresIn > 0)) throw Error("LibTV 登录二维码无效。");
  const res = await fetch("https://mp.weixin.qq.com/cgi-bin/showqrcode"+url.search, {redirect:"error",signal:AbortSignal.timeout(12000)});
  const bytes = Buffer.from(await res.arrayBuffer());
  const mime = bytes[0]===255 && bytes[1]===216 ? "jpeg" : bytes.toString("ascii",1,4)==="PNG" ? "png" : "";
  if (!res.ok || !mime || bytes.length > 1024*1024) throw Error("微信二维码加载失败。");
  const flowId = randomUUID();
  const until = now + Math.min(data.expiresIn,120)*1000;
  flows.set(flowId,{version,until,ticket:data.ticket});
  return {flowId,until,qr:"data:image/"+mime+";base64,"+bytes.toString("base64")};
}
export async function pollDirect(version, flowId, cancel) {
  const flow = flows.get(flowId);
  if (!flow || flow.version !== version || flow.until <= Date.now()) throw Error("LibTV 二维码已失效，请重新扫码。");
  if (cancel) { flows.delete(flowId); return null; }
  const data = await request(loginBase+"poll",{ticket:flow.ticket});
  if (data.errorCode || data.loginStatus === "EXPIRED") throw Error("LibTV 验证未通过，请重新授权。");
  if (data.loginStatus !== "LOGGED_IN" || !data.token) return null;
  const auth = {token:data.token};
  const info = await member(auth);
  if (!flows.delete(flowId) || Date.now() >= flow.until) throw Error("登录已取消或过期。");
  return {...auth, user:info.user, account:info.account};
}
export async function member(auth,signal) {
  const data = await request(memberUrl,null,auth.token,signal);
  const attr = data.attr || {};
  if (!data.userId && !data.ownerUuid) throw Error("LibTV 未返回账户身份。");
  const user = digest(JSON.stringify([data.userId,data.ownerUuid,data.teamId]));
  if (auth.user && auth.user !== user) throw Error("LibTV 账号或团队已变化，请重新扫码。");
  const parts = [attr.usablePower,attr.libtvUsablePower ?? 0,attr.exPowerSummary?.usablePower ?? 0];
  if (!parts.every(valid)) throw Error("LibTV 未返回有效积分。");
  return {user, owner:data.teamId > 0 ? null : data.ownerUuid, account:"API 直连 · "+(data.accountLevelName || "个人账户")+" · "+user.slice(0,6),
    balance:parts.reduce((a,b)=>a+b), free:attr.freeUsablePower};
}

export async function stopDirect({auth,signal},projectId,taskId) {
  if (!taskId || projectId!=="direct-"+auth.user) return {requested:false,ok:false,error:"没有匹配的直连订单。"};
  const answer=await request(mediaBase+"stop/batch",{taskIds:[taskId]},auth.token,signal);
  const match=answer.results?.find(r=>r.taskId===taskId);
  const finished=match?.state==="already_finished";
  return {requested:true,ok:!finished && match?.success===true,alreadyFinished:finished,remoteTaskId:taskId};
}

export async function prepareDirectReferences({auth,signal},assets,cache) {
  if (!assets.length) return [];
  const {owner}=await member(auth,signal);
  const post=(url,body)=>request(url,body,auth.token,signal);
  const refs=[];
  for (const asset of assets) {
    signal.throwIfAborted();
    await durableTaskHeartbeat({progressStage:"uploading",progressSource:"stage",libTvProjectId:"direct-"+auth.user},{stallMs:1200000});
    const bytes=asset.bytes || await fs.readFile(asset.path,{signal});
    refs.push(await uploadReference({bytes,mimeType:asset.mimeType,type:asset.mediaType,duration:asset.durationSeconds},owner,post,signal,cache));
  }
  return refs;
}

export async function directPrice(auth,spec,signal,prompt="",refs) {
  const body = spec && payload(spec,prompt,refs);
  const {balance,free} = await member(auth,signal);
  if (!body) return {balance,free};
  if (!Number.isSafeInteger(spec.count) || spec.count < 1 || spec.count > 4) throw Error("直连候选数量无效。");
  const result = await request(mediaBase+"power/calculator",body,auth.token,signal);
  if (!valid(result.power)) throw Error("LibTV 直连报价无效。");
  return {balance,free,cost:result.power*spec.count};
}

// Keep a local receipt per candidate, including the ambiguous case where creation timed out.
export async function directResult({auth,dir,signal}, {spec,prompt,key,index,count,assertCurrent,recover=false,assets=[],cache=new Map()}) {
  const projectId = "direct-"+auth.user;
  const file = path.join(dir,"receipts",digest(key)+".json");
  const beat = patch => durableTaskHeartbeat({libTvProjectId:projectId,candidateIndex:index,candidateCount:count,...patch},{stallMs:1200000});
  let receipt;
  try { receipt = JSON.parse(await fs.readFile(file,"utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  if (!receipt && recover) return null;
  if (recover && !spec.model) spec={...spec,model:receipt.model};
  if (!receipt) {
    await assertCurrent();
    payload(spec,prompt); // Reject unsupported combinations before uploading.
    const refs=await prepareDirectReferences({auth,signal},assets,cache);
    const body = payload(spec,prompt,refs);
    const quote = await directPrice(auth,{...spec,count:1},signal,prompt,refs);
    if (quote.cost > quote.balance) throw Error("LibTV 可用积分不足。");
    await assertCurrent();
    await beforeDurableProviderCall("libtv_direct_"+spec.type+"_"+index,1200000);
    await beat({progressStage:"submitting",progressSource:"stage"});
    await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
    signal.throwIfAborted();
    receipt = {projectId,requestId:body.requestId,type:spec.type,model:spec.model,resolution:spec.resolution || modelInfo(spec.type,spec.model).size};
    await fs.writeFile(file,JSON.stringify(receipt),{flag:"wx",mode:0o600});
    signal.throwIfAborted();
    currentDurableTaskContext()?.providerRequestStarted?.();
    const result = await request(mediaBase+"create",body,auth.token,signal);
    if (typeof result.taskId === "string" && result.taskId.trim()) {
      receipt.taskId = result.taskId;
      const tmp = file+"."+randomUUID();
      await fs.writeFile(tmp,JSON.stringify(receipt),{flag:"wx",mode:0o600});
      await fs.rename(tmp,file);
    }
  }
  if (receipt.projectId !== projectId || receipt.type !== spec.type || modelKey(receipt.model) !== modelKey(spec.model)) throw Error("LibTV 直连回执与当前账号或模型不符。");
  const {taskId} = receipt;
  if (!taskId) throw Error("LibTV 提交结果未知，请核对官网订单，未重复扣费提交。");
  await beat({remoteTaskId:taskId,progressStage:"generating",progressSource:"stage"});
  let errors = 0;
  for (;;) {
    signal.throwIfAborted();
    let result;
    try { result = await request(mediaBase+"progress",{taskIds:[taskId]},auth.token,signal); }
    catch (e) {
      if (signal.aborted || !(e instanceof TypeError || e.name === "TimeoutError") || ++errors > 3) throw e;
      await delay(2500,undefined,{signal});
      continue;
    }
    errors = 0;
    const task = result.progresses?.find(t=>t.taskId===taskId);
    if (!task) throw Error("LibTV 未返回匹配的任务。");
    if (task.status === 2) {
      const data = typeof task.taskResult === "string" ? JSON.parse(task.taskResult) : task.taskResult;
      const item = data?.[spec.type+"s"]?.[0];
      if (!item?.previewPath || !item.resourceId) throw Error("LibTV 直连任务未返回完整素材。");
      return {url:item.previewPath,receipt:{provider:"LibTV",projectId,taskId,nodeId:item.resourceId,resolution:receipt.resolution || modelInfo(spec.type,spec.model).size}};
    }
    if (![0,1].includes(task.status)) throw Error("LibTV 直连任务未成功，状态 "+task.status);
    if (recover) throw Error("LibTV 仍在生成中，请稍后重新获取。");
    const pct = task.progressPercent;
    if (valid(pct) && pct<=100) await beat({remoteTaskId:taskId,progressStage:"generating",progressSource:"provider",
      candidateProgressPercent:pct,progressPercent:Math.min(99,Math.round((index*100+pct)/count))});
    await delay(3000,undefined,{signal});
  }
}
