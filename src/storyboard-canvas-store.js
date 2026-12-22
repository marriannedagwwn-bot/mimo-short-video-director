import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { ProductionStateError } from "./production-lineage.js";
import { replaceFile } from "./atomic-file.js";

const hashPattern = /^[0-9a-f]{64}$/;
const segment = /^[a-z0-9_-][a-z0-9._-]{0,159}$/i;
function fail(message, status = 400) {
  throw new ProductionStateError(message, {code: "CANVAS_" + status, httpStatus: status});
}
async function readDraft(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
async function directories(dir) {
  try { return (await fs.readdir(dir, {withFileTypes:true})).filter(e => e.isDirectory() && segment.test(e.name)); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}
async function writeFile(file, contents) {
  await fs.mkdir(path.dirname(file), {recursive:true, mode:0o700});
  const temp = file + "." + randomUUID() + ".tmp";
  await fs.writeFile(temp, contents, {mode:0o600});
  await replaceFile(temp, file);
}
function mediaKeys(draft) {
  const refs = new Set();
  JSON.stringify(draft, (key, value) => {
    if (value && typeof value === "object" && Object.hasOwn(value,"canvasMedia")) {
      if (!hashPattern.test(value.canvasMedia) || Object.keys(value).length !== 1) fail("画布素材标识无效。");
      refs.add(value.canvasMedia);
    }
    return value;
  });
  return refs;
}
function validateDraft(draft, shots) {
  const number = n => typeof n === "number" && Number.isFinite(n);
  if (draft?.schema !== 1 || !shots.has(draft.shotId) || (draft.x !== null && !number(draft.x)) || !number(draft.y)
      || !number(draft.scale) || draft.scale <= 0 || draft.scale > 8 || !Array.isArray(draft.nodes)
      || !Array.isArray(draft.offsets) || !Array.isArray(draft.prompts)) fail("画布草稿格式无效。");
  const ids = new Set();
  const nodeById = new Map();
  for (const n of draft.nodes) {
    if (!n || typeof n.id !== "string" || !n.id || ids.has(n.id) || !shots.has(n.home)
        || !["text","image","referenceVideo","referenceAudio"].includes(n.type) || typeof n.text !== "string" || typeof n.label !== "string"
        || !Array.isArray(n.targets) || n.targets.some(id => !shots.has(id))
        || ![n.dx ?? 0,n.dy ?? 0].every(number)) fail("节点或连线无效。");
    if (n.imageReferenceMode !== undefined && !["style", "content"].includes(n.imageReferenceMode)) {
      fail("图片参考模式无效。");
    }
    if (n.imageTargets !== undefined) {
      if (!Array.isArray(n.imageTargets) || n.imageTargets.some(id => typeof id !== "string" || !id)) {
        fail("图片节点连线无效。");
      }
      if (n.imageTargets.length > 0 && (n.type !== "image" || n.removed === true)) {
        fail("只有有效图片节点可以连接到其他图片节点。");
      }
    }
    if (n.type === "referenceVideo") {
      const a = n.asset;
      if (n.custom !== true || a?.mediaType !== "video" || a.source !== "upload"
          || !hashPattern.test(a.dataUrl?.canvasMedia) || !hashPattern.test(a.poster?.dataUrl?.canvasMedia)
          || ![a.width, a.height, a.durationSeconds, a.sizeBytes].every(v => number(v) && v > 0)) {
        fail("参考视频缺少原片、封面、尺寸或时长。");
      }
    }
    if (n.type === "referenceAudio") {
      if (n.custom !== true) fail("参考音频节点必须为自定义节点。");
      const a = n.asset;
      if (a !== undefined && a !== null) {
        if (a?.mediaType !== "audio" || a.source !== "upload"
            || !hashPattern.test(a.dataUrl?.canvasMedia)
            || ![a.durationSeconds, a.sizeBytes].every(v => number(v) && v > 0)) {
          fail("参考音频缺少原音频、文件大小或时长。");
        }
      }
      if (n.replacesDialogue !== undefined && n.replacesDialogue !== null) {
        const rd = n.replacesDialogue;
        if (!rd || typeof rd !== "object" || typeof rd.shotId !== "string" || !shots.has(rd.shotId)
            || typeof rd.speaker !== "string" || !rd.speaker.trim() || rd.speaker.length > 80
            || typeof rd.text !== "string" || !rd.text.trim() || rd.text.length > 400) {
          fail("参考音频绑定的替换台词格式无效。");
        }
      }
    }
    if (n.type !== "referenceAudio" && n.replacesDialogue !== undefined) {
      fail("只有参考音频节点可以绑定替换台词。");
    }
    ids.add(n.id);
    nodeById.set(n.id, n);
  }
  const incomingImageSource = new Map();
  for (const n of draft.nodes) {
    if (!Array.isArray(n.imageTargets) || !n.imageTargets.length) continue;
    const seenTargets = new Set();
    for (const targetId of n.imageTargets) {
      if (seenTargets.has(targetId)) fail("图片节点连线包含重复目标。");
      seenTargets.add(targetId);
      const target = nodeById.get(targetId);
      if (!target || target.type !== "image" || target.removed === true || targetId === n.id) {
        fail("图片节点连线目标无效。");
      }
      if (incomingImageSource.has(targetId)) {
        fail("每个目标图片节点最多只能连接一张上游参考图。");
      }
      incomingImageSource.set(targetId, n.id);
    }
  }
  for (const startId of incomingImageSource.keys()) {
    let cursor = incomingImageSource.get(startId);
    let steps = 0;
    while (cursor) {
      if (cursor === startId || ++steps > incomingImageSource.size) {
        fail("图片节点连线不能形成环路。");
      }
      cursor = incomingImageSource.get(cursor);
    }
  }
  if (draft.groups !== undefined) {
    const grouped = new Set();
    if (!Array.isArray(draft.groups)) fail("画布分组无效。");
    for (const group of draft.groups) {
      if (!Array.isArray(group) || group.length < 2) fail("画布分组至少需要两个节点。");
      for (const id of group) {
        if ((!ids.has(id) && !shots.has(id)) || grouped.has(id)) fail("分组包含重复或未知的节点。");
        grouped.add(id);
      }
    }
  }
  if (draft.offsets.some(row => !Array.isArray(row) || !shots.has(row[0]) || !number(row[1]?.x) || !number(row[1]?.y))
      || draft.prompts.some(row => !Array.isArray(row) || typeof row[0] !== "string" || typeof row[1]?.text !== "string")) fail("镜头位置或提示词无效。");
}

export function createCanvasStore(store, workspaces, chooseCameras, adaptImagePrompt) {
  async function list() {
    const canvases = [];
    for (const project of await directories(store.rootDir)) {
      for (const run of await directories(path.join(store.rootDir, project.name))) {
        const dir = path.join(store.rootDir, project.name, run.name, "canvas");
        let files;
        try { files = await fs.readdir(dir, {withFileTypes:true}); }
        catch (error) { if (error.code === "ENOENT") continue; throw error; }
        for (const file of files.filter(e => e.isFile() && e.name.endsWith(".json"))) {
          const bookmark = (await readDraft(path.join(dir, file.name)))?.bookmark;
          // 剪辑时间线和画布草稿共用目录，只有草稿保存了画布书签。
          if (typeof bookmark?.updatedAt !== "string" || file.name !== bookmark.variantId + ".json") continue;
          canvases.push({projectId:project.name, runId:run.name, ...bookmark});
        }
      }
    }
    return {canvases:canvases.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))};
  }
  async function request(action, input) {
    if (action === "list") return list();
    const {projectId, runId, variantId, revision} = input;
    if (![projectId,runId,variantId,revision].every(s => typeof s === "string" && segment.test(s))) fail("画布项目标识无效。");
    const dir = path.join(store.runDirectory(projectId,runId),"canvas");
    const file = path.join(dir,variantId + ".json");
    const mediaFile = key => path.join(dir,"media",key);
    const getPlan = async () => {
      const manifest = await store.readManifest(projectId,runId);
      const artifactId = "animationPlan:" + variantId;
      const artifact = manifest.artifacts.find(a => a.artifactId === artifactId && a.revision === revision);
      if (manifest.latest[artifactId] !== revision || artifact?.status !== "current") fail("分镜版本已变化，请重新打开画布。",409);
      return {manifest,artifact};
    };
    const {manifest, artifact} = await getPlan();
    const workspaceId = manifest.metadata?.browserWorkspaceId;
    if (action === "choose-cameras") {
      const plan = await store.readArtifactContent(manifest, artifact);
      const checkSource = async () => {
        const record = await readDraft(file);
        const source = record?.draft.nodes.find(node => node.id === input.nodeId &&
          node.type === "image" && !node.removed && node.targets.includes(input.shotId));
        const location = source && plan.locationReferences?.find(ref => source.id === JSON.stringify([source.home,"场景",ref.locationName]));
        const plainImage = input.sourceKind === "image" && !source?.asset?.projection && (source?.custom || location);
        const data = source?.asset?.dataUrl || location?.referenceImageDataUrl;
        // Inline images are stored by digest; generated media can also be stored by URL.
        const key = typeof data === "string" ? createHash("sha256").update(data).digest("hex") : data?.canvasMedia;
        if (record?.revision !== revision || (!plainImage && source?.asset?.projection !== "equirectangular") ||
            !hashPattern.test(input.sourceKey || "") || input.sourceKey !== key) {
          fail("本镜连接的全景图已变化，请重新选取。", 409);
        }
      };
      await checkSource();
      const shot = plan.shotPlan.find(row => row.shotId === input.shotId);
      if (!shot) fail("当前分镜中找不到这个镜头。");
      const choices = await chooseCameras(shot, input);
      await getPlan();
      await checkSource();
      return {choices};
    }
    if (action === "adapt-image-prompt") {
      if (typeof adaptImagePrompt !== "function") fail("当前服务未启用参考图提示词改写。", 501);
      const plan = await store.readArtifactContent(manifest, artifact);
      const resolveConnectedSourceDataUrl = async () => {
        const record = await readDraft(file);
        if (record?.revision !== revision) fail("画布草稿已变化，请刷新后重试。", 409);
        const target = record?.draft.nodes.find(node => node.id === input.targetNodeId
          && node.type === "image" && !node.removed);
        const source = target && record?.draft.nodes.find(node => node.id === input.sourceNodeId
          && node.type === "image" && !node.removed
          && Array.isArray(node.imageTargets) && node.imageTargets.includes(target.id));
        if (!source) fail("参考图片连线已变化，请重新连接后再试。", 409);
        const location = plan.locationReferences?.find(ref => source.id === JSON.stringify([source.home, "场景", ref.locationName]));
        const character = plan.characterReferencePrompts?.find(ref => source.id === JSON.stringify([source.home, "角色", ref.characterName]));
        const rawData = source.asset?.dataUrl || location?.referenceImageDataUrl || character?.referenceImageDataUrl;
        let dataUrl = "";
        let key = "";
        if (typeof rawData === "string" && rawData.startsWith("data:image/")) {
          dataUrl = rawData;
          key = createHash("sha256").update(dataUrl).digest("hex");
        } else if (rawData?.canvasMedia && hashPattern.test(rawData.canvasMedia)) {
          key = rawData.canvasMedia;
          dataUrl = await fs.readFile(mediaFile(key), "utf8");
        }
        if (!dataUrl || !hashPattern.test(input.sourceKey || "") || input.sourceKey !== key) {
          fail("已连接的参考图片已变化，请稍后重试。", 409);
        }
        return dataUrl;
      };
      const referenceDataUrl = await resolveConnectedSourceDataUrl();
      const prompt = await adaptImagePrompt(plan, input, referenceDataUrl);
      await getPlan();
      await resolveConnectedSourceDataUrl();
      return {prompt};
    }
    if (action === "load") {
      const record = await readDraft(file);
      const media = {};
      if (record) await Promise.all([...mediaKeys(record.draft)].map(async key => { media[key] = await fs.readFile(mediaFile(key),"utf8"); }));
      return {version:record?.version || 0, draft:record?.draft || null, media, workspaceId};
    }
    if (action === "asset") {
      const data = input.dataUrl;
      if (typeof data !== "string" || !/^data:(?:image|video|audio)\/[\w.+-]+;base64,[a-zA-Z0-9+/=]+$/.test(data)) fail("画布素材格式无效。");
      const key = createHash("sha256").update(data).digest("hex");
      await store.withRunLock(projectId,runId,async () => {
        await getPlan();
        try { await fs.access(mediaFile(key)); }
        catch (error) { if (error.code !== "ENOENT") throw error; await writeFile(mediaFile(key),data); }
      });
      return {key};
    }
    if (action !== "save") fail("画布接口不存在。",404);
    const save = pin => store.withRunLock(projectId,runId,async () => {
      const {artifact,manifest:current} = await getPlan();
      const record = await readDraft(file);
      if (!Number.isSafeInteger(input.version) || input.version < 0 || typeof input.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(input.requestId)) fail("草稿版本无效。");
      if (record?.requestId === input.requestId) return {version:record.version};
      // A final pagehide save may overtake, or immediately follow, that page's
      // in-flight request. Never let it advance over another writer's revision.
      const currentVersion = record?.version || 0;
      const followsOwnWrite = record && currentVersion === input.version + 1 && record.requestId === input.afterRequest;
      if (currentVersion !== input.version && !followsOwnWrite) fail("另一页面已保存更新。请重新打开画布后继续。",409);
      // The same immutable Plan can contain many megabytes of reference images.
      // Reuse the server-derived shot ids while that exact revision is current.
      let shotIds = record?.shotIds, title = record?.bookmark.title;
      if (!shotIds || record.revision !== revision) {
        const plan = await store.readArtifactContent(current,artifact);
        shotIds = plan.shotPlan.map(s => s.shotId);
        title = plan.title || variantId;
      }
      validateDraft(input.draft,new Set(shotIds));
      for (const key of mediaKeys(input.draft)) {
        try { await fs.access(mediaFile(key)); } catch (error) { if (error.code === "ENOENT") fail("素材尚未保存，请重试。"); throw error; }
      }
      await pin?.();
      const version = currentVersion + 1;
      const bookmark = {variantId, workspaceId, title, updatedAt:new Date().toISOString()};
      await writeFile(file,JSON.stringify({version,requestId:input.requestId,revision,shotIds,bookmark,draft:input.draft}));
      return {version};
    });
    return workspaceId ? workspaces.keepCanvasRun(workspaceId,{projectId,runId},save) : save();
  }
  return {request};
}
