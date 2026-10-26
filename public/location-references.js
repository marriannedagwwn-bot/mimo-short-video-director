// 场景参考图（2026-10-25）：4.0 分镜的可选顶层键 locationReferences，给 visualDesign.locations 里的
// 地点各配一张图，生成镜头视频时按场次自动附上。起因：run-cf9e4c2c 的 A01、A02 把同一个院子画成了
// 两样——角色有参考图，场景没有，第一镜只靠文字，后面最多拿到上一镜几张抽帧，拍不到的部分全靠模型编。
//
// 页面、分镜契约、提交口与镜头视频的权威解析共用这一份判定。旧分镜没有这个键，照常可用。

// 与人物参考图上传同一个上限。
export const LOCATION_REFERENCE_MAX_BYTES = 8 * 1024 * 1024;
export const LOCATION_REFERENCE_TEXT_MAX = 200;

const ENTRY_KEYS = ["locationName", "referenceImageDataUrl", "referenceImageName", "referenceImageNotes"];
const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u;

// 解码后的字节数；不是合法的图片 data URL 返回 -1。
export function locationReferenceImageBytes(dataUrl) {
  const match = IMAGE_DATA_URL.exec(String(dataUrl || ""));
  if (!match) return -1;
  const body = match[1];
  return Math.floor(body.length * 3 / 4) - (body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0);
}

function planLocations(plan) {
  return Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
}

export function planLocationReferences(plan) {
  return Array.isArray(plan?.locationReferences) ? plan.locationReferences : [];
}

// 空数组即合规。只查形状与对应关系，不判断图里画的是什么。
export function locationReferenceErrors(plan) {
  if (!plan || plan.locationReferences === undefined) return [];
  if (!Array.isArray(plan.locationReferences)) return ["locationReferences 必须是数组"];
  const nameCounts = new Map();
  for (const location of planLocations(plan)) nameCounts.set(location?.name, (nameCounts.get(location?.name) || 0) + 1);
  const errors = [];
  const seen = new Set();
  plan.locationReferences.forEach((entry, index) => {
    const at = `locationReferences[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
      || Object.keys(entry).sort().join(",") !== [...ENTRY_KEYS].sort().join(",")) {
      errors.push(`${at} 必须恰好包含 ${ENTRY_KEYS.join("、")}`);
      return;
    }
    const name = entry.locationName;
    if (typeof name !== "string" || !name.trim()) errors.push(`${at}.locationName 不能为空`);
    else if (!nameCounts.has(name)) errors.push(`${at}.locationName「${name}」不是分镜里的地点`);
    else if (nameCounts.get(name) > 1) errors.push(`${at}.locationName「${name}」在分镜里有 ${nameCounts.get(name)} 个同名地点，对不上是哪一个`);
    if (seen.has(name)) errors.push(`${at}.locationName「${name}」重复`);
    seen.add(name);
    const bytes = locationReferenceImageBytes(entry.referenceImageDataUrl);
    if (bytes < 0) errors.push(`${at}.referenceImageDataUrl 只收 PNG、JPEG、WebP 的 base64 data URL`);
    else if (bytes > LOCATION_REFERENCE_MAX_BYTES) errors.push(`${at} 的图片超过 ${LOCATION_REFERENCE_MAX_BYTES / 1024 / 1024}MB`);
    for (const key of ["referenceImageName", "referenceImageNotes"]) {
      if (typeof entry[key] !== "string") errors.push(`${at}.${key} 必须是字符串`);
      else if (entry[key].length > LOCATION_REFERENCE_TEXT_MAX) errors.push(`${at}.${key} 不能超过 ${LOCATION_REFERENCE_TEXT_MAX} 字`);
    }
  });
  return errors;
}

// 这一镜用到的地点：镜头的 sourceSceneIds 与地点的 sourceSceneIds 有交集。按场次编号对，
// 纯集合运算，不按 beat 里的地点文字猜。顺序取 visualDesign.locations 的顺序。
export function shotLocationNames(plan, shot) {
  const scenes = new Set(Array.isArray(shot?.sourceSceneIds) ? shot.sourceSceneIds : []);
  const names = [];
  for (const location of planLocations(plan)) {
    const ids = Array.isArray(location?.sourceSceneIds) ? location.sourceSceneIds : [];
    if (ids.some((id) => scenes.has(id)) && !names.includes(location.name)) names.push(location.name);
  }
  return names;
}

export function shotLocationReferences(plan, shot) {
  const references = planLocationReferences(plan);
  return shotLocationNames(plan, shot)
    .map((name) => references.find((entry) => entry?.locationName === name))
    .filter((entry) => entry?.referenceImageDataUrl);
}

// 生成某个地点的空景时，能拿来当参照的别的地点（2026-10-26）：名字唯一、不是目标地点本身、
// 已在分镜里设了场景参考图。返回 [{ index, location, reference }]，按 visualDesign.locations 的顺序。
// 页面的「参照已设的场景图」下拉与服务端任务共用这一份。
export function locationReferenceSources(plan, targetIndex) {
  const locations = planLocations(plan);
  const references = planLocationReferences(plan);
  return locations.map((location, index) => ({
    index,
    location,
    reference: references.find((entry) => entry?.locationName === location?.name && entry?.referenceImageDataUrl) || null
  })).filter(({ index, location, reference }) => index !== Number(targetIndex)
    && reference
    && location?.name
    && locations.filter((row) => row?.name === location.name).length === 1);
}

// 会自动用到这个地点的图的镜头，页面上说明用。
export function locationShotIds(plan, locationName) {
  const shots = Array.isArray(plan?.shotPlan) ? plan.shotPlan : [];
  return shots.filter((shot) => shotLocationNames(plan, shot).includes(locationName)).map((shot) => shot.shotId);
}

// 设、换一个地点的图：返回新分镜，不改原对象。
export function withLocationReference(plan, entry) {
  const next = structuredClone(plan);
  const rest = planLocationReferences(plan).filter((row) => row?.locationName !== entry.locationName);
  next.locationReferences = [...rest, {
    locationName: entry.locationName,
    referenceImageDataUrl: entry.referenceImageDataUrl,
    referenceImageName: String(entry.referenceImageName || "").slice(0, LOCATION_REFERENCE_TEXT_MAX),
    referenceImageNotes: String(entry.referenceImageNotes || "").slice(0, LOCATION_REFERENCE_TEXT_MAX)
  }];
  return next;
}

// 移除一个地点的图；一张都不剩时去掉这个键，分镜回到原来的形状。
export function withoutLocationReference(plan, locationName) {
  const next = structuredClone(plan);
  const rest = planLocationReferences(plan).filter((row) => row?.locationName !== locationName);
  if (rest.length) next.locationReferences = rest;
  else delete next.locationReferences;
  return next;
}
