import { LOCATION_REFERENCE_MAX_BYTES, locationReferenceImageBytes, shotLocationNames } from "../public/location-references.js";
import { openingLocationPropStates } from "../public/location-reference-prompt.js";
import { shotRelatedCharacterReferences } from "../public/shot-reference-images.js";
import { normalizeImageReferenceMode } from "../public/canvas-shot-image-prompt.js";
import { InputError, OutputContractError } from "./validation.js";

const TEXT_ONLY_PROVIDERS = new Set(["DeepSeek", "Claude", "DirectorV7"]);

function pickVisionStage(workflow, input) {
  for (const candidate of ["shotVideoPrompt", "characterReference", "analysis"]) {
    try {
      const resolved = workflow.resolveStage(candidate, input);
      if (resolved?.client && !TEXT_ONLY_PROVIDERS.has(resolved.provider)) {
        return candidate;
      }
    } catch {
      // try next vision-capable stage
    }
  }
  return "characterReference";
}

function buildSubjectPayload(plan, input) {
  const subjectType = String(input.subjectType || "").trim();
  const characterNames = Array.isArray(plan?.productionStrategy?.characterNames)
    ? plan.productionStrategy.characterNames
    : [];

  if (subjectType === "场景") {
    const locations = Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
    const name = String(input.subjectName || "").trim();
    const matched = locations.filter((loc) => loc?.name === name);
    if (matched.length !== 1) {
      throw new InputError(`当前分镜中找不到唯一地点「${name || "(空)"}」。`);
    }
    const location = matched[0];
    const propStates = openingLocationPropStates(location, plan?.visualDesign?.props, characterNames);
    return {
      subjectType,
      targetKind: "无人空景场景参考图（画面中严禁出现任何人物或动物）",
      locationName: location.name,
      originalDraftLayout: String(location.layout || "").trim(),
      openingStaticProps: propStates || "无额外开场静置道具",
      forbiddenCharacterNames: characterNames
    };
  }

  if (subjectType === "角色") {
    const roles = Array.isArray(plan?.characterReferencePrompts) ? plan.characterReferencePrompts : [];
    const byIndex = Number.isInteger(input.roleIndex) && input.roleIndex >= 0 ? roles[input.roleIndex] : null;
    const role = byIndex || roles.find((item) => item?.characterName === String(input.subjectName || "").trim());
    if (!role) {
      throw new InputError("当前分镜中找不到对应角色设定。");
    }
    return {
      subjectType,
      targetKind: "角色全身正面平视设定参考图（干净浅色单色背景，无其他人物、背景杂物或道具）",
      characterName: role.characterName,
      appearancePrompt: role.appearancePrompt,
      consistencyTags: role.consistencyTags || [],
      forbiddenChanges: role.forbiddenChanges || []
    };
  }

  if (subjectType === "镜头") {
    const shotId = String(input.shotId || input.subjectName || "").trim();
    const shot = Array.isArray(plan?.shotPlan) ? plan.shotPlan.find((row) => row?.shotId === shotId) : null;
    if (!shot || !Array.isArray(shot.beats) || !shot.beats.length) {
      throw new InputError(`当前分镜中找不到镜头 ${shotId || "(空)"}。`);
    }
    const firstBeat = shot.beats[0] || {};
    const locations = Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
    const matchedLocations = shotLocationNames(plan, shot)
      .map((name) => locations.find((loc) => loc?.name === name))
      .filter(Boolean)
      .map((loc) => ({ name: loc.name, draftLayout: String(loc.layout || "").trim() }));
    const visibleRoles = shotRelatedCharacterReferences(shot, plan?.characterReferencePrompts)
      .map((role) => ({ name: role.characterName, appearance: role.appearancePrompt }));
    return {
      subjectType,
      targetKind: `镜头 ${shot.shotId} 的单幅完整静态画面参考图（严禁分格漫画或多格拼图，画面中无字幕或台词文字）`,
      shotId: shot.shotId,
      framing: firstBeat.framing || "",
      camera: firstBeat.camera || "",
      visibleAction: firstBeat.visibleAction || shot.storyPurpose || "",
      visibleCharacters: visibleRoles,
      locations: matchedLocations
    };
  }

  throw new InputError("不支持的生图对象类型。");
}

export async function adaptCanvasImagePrompt(workflow, plan, input, referenceImageDataUrl) {
  const bytes = locationReferenceImageBytes(referenceImageDataUrl);
  if (bytes < 0 || bytes > LOCATION_REFERENCE_MAX_BYTES) {
    throw new InputError("已连接的参考图须为不超过 8MB 的 PNG、JPEG 或 WebP 图片。");
  }
  const referenceMode = normalizeImageReferenceMode(input.referenceMode);
  const count = Math.max(1, Math.min(4, Math.round(Number(input.count) || 1)));
  const subjectPayload = buildSubjectPayload(plan, input);
  const stage = pickVisionStage(workflow, input);
  const settings = workflow.resolveStage(stage, input);
  if (!workflow.hasLiveClient || TEXT_ONLY_PROVIDERS.has(settings.provider)) {
    throw new InputError("按参考图融合生图提示词需要支持视觉输入的模型（如 Gemini、MiMo 或 Qwen）。");
  }

  const modeInstruction = referenceMode === "content"
    ? "【当前模式：参考画面内容】直接以所附参考图中的真实建筑空间、环境结构、天幕/墙地/架格陈设与色彩光影画风作为场地/主体母本（清除参考图中原有的人物与动物），在此空间内自然布置目标对象必需的核心表演家具或主体。"
    : "【当前模式：参考画风】提取所附参考图的渲染着色技法（如无黑色勾线描边的三维手绘材质渲染、水彩、厚涂或二维赛璐璐等）、主色调冷暖色盘、环境光色温氛围，以及所属世界观的建筑材质、石木织物肌理与装饰纹样语言，用这套视觉美学全新设计目标对象的画面（不照搬参考图的旧构图）。";

  return workflow.generateStageJson(stage, input, {
    frames: [{ label: "已连接参考图", dataUrl: referenceImageDataUrl }],
    systemPrompt: [
      "你是动画与影视分镜美术指导。请仔细观察所附参考图片的真实画面风格，将给定的分镜生图对象改写为一条可直接交给图像生成模型执行的中文生图提示词。",
      "核心铁律：",
      "1. 彻底剔除初稿中的盲猜冲突家装词：分镜初稿（originalDraftLayout）是在未见参考图前编写的，往往含有默认现代精装木屋模板词（如胡桃木/橡木护墙板、暖棕实木地板、长毛地毯、亚麻窗帘木格栅窗、窗外晴空绿树、水墨山水挂画、琴叶榕盆栽、午后暖黄阳光等）。凡与所附参考图的色彩色温、建筑世界观或渲染风格不一致的初稿装饰词、墙地窗景与日照描写，必须彻底删除，严禁出现在输出提示词中（哪怕作为反例提及也不允许，以免激活生图模型的错误视觉元素）！",
      "2. 精准保留表演走位与身份骨架：",
      "   - 场景空景：只从 originalDraftLayout 中提炼演员表演真正需要用到的核心家具拓扑与走位关系（例如一张圆桌居中偏前、桌面干净无杂物，三把靠背座椅在左、中、右呈面向镜头的敞开半弧形摆放并留出起身行动空隙），将这些桌椅家具以及四周地面、背景结构、顶棚/天幕、书架器物与环境光源全部设计成所附参考图同款的美术材质、纹样与光影色调；必须写明是空景、画面中没有任何人物或动物。",
      "   - 角色参考图：完整保留角色不可更改的外貌、发型瞳色与服装核心设定、全身正面平视站立及干净浅色背景，将其渲染着色工艺、光影质感与线条处理统一为参考图的视觉画风。",
      "   - 镜头画面图：完整保留本镜景别机位、在场角色外观特征与核心动作瞬间，将场景环境材质、色温光影与整体渲染技法统一为参考图风格，单幅完整画面。",
      "3. 纯粹美术描写、严禁触发版权词：只使用客观视觉美术词汇（如「无黑色轮廓描边的三维手绘材质渲染质感」「靛蓝与紫罗兰星夜冷调暮色」「雕纹灰蓝石砖与几何图腾织锦天幕」等）精确描述参考图的风格与材质；严禁在提示词中出现任何商业游戏名称、动漫作品名称、品牌名（即使认出参考图角落的水印也绝不可写出作品名），严禁写「1:1复刻」「游戏截图」「游戏引擎」等字眼；末尾写明「画面中不要出现任何文字、图标或水印」。",
      '4. 只输出 JSON：{"prompt":"改写后的完整中文生图提示词"}。'
    ].join("\n"),
    prompt: [
      modeInstruction,
      count > 1 ? `候选数量要求：在提示词末尾说明本次输出 ${count} 张保持同一风格与设定的候选图。` : "",
      "目标对象分镜数据：",
      JSON.stringify(subjectPayload, null, 2)
    ].filter(Boolean).join("\n\n"),
    validate(value) {
      const text = typeof value?.prompt === "string" ? value.prompt.trim() : "";
      if (text.length < 20 || text.length > 2400) {
        throw new OutputContractError("AI 返回的图片提示词长度无效。");
      }
      if (subjectPayload.subjectType === "场景") {
        for (const roleName of subjectPayload.forbiddenCharacterNames || []) {
          if (roleName && text.includes(roleName)) {
            throw new OutputContractError(`场景空景提示词不得包含角色名「${roleName}」。`);
          }
        }
      }
      return text;
    }
  });
}
