// 系列梗工坊 · AI 查梗与变体生成（按需独立调用，不污染日常规划与成稿主循环）。
// 当故事规划模型为 Gemini 时按需开启 Google Search Grounding 核查出处与原义，
// 再结合当前系列班底拆出变形公式（pattern）与 4–6 条可直接落地的变体（variants）。

import { normalizeDirectorPlanCreatorContext } from "../public/director-plan-state.js";
import { comedyEnginesPromptSection } from "./director-plan-comedy-engines.js";
import { InputError, OutputContractError, requireObject } from "./validation.js";

export const DIRECTOR_PLAN_MEME_RESEARCH_MARKER = "下面是系列梗工坊要查证出处并拆解变体的梗素材";
export const DIRECTOR_PLAN_MEME_RESEARCH_SCHEMA_NAME = "director_plan_meme_research";

export const MEME_VARIANT_LIMITS = Object.freeze({
  maxVariants: 8,
  maxKnownVariants: 6,
  maxMeaningChars: 400,
  maxPatternChars: 400,
  maxVariantNameChars: 60,
  maxVariantAxisChars: 30,
  maxVariantAngleChars: 160,
  maxVariantDeliveryChars: 260,
  maxQueryChars: 120,
  maxHintChars: 400
});

export const MEME_RESEARCH_SYSTEM_PROMPT = `你是短视频喜剧编剧兼网络热梗/二创梗研究员，负责帮作者把一个梗词拆解成「可迁移的变形模具 + 适配本系列人物的新变体」。

工作方法：
1. 先溯源与拆解：尽量查证这个梗来自哪部作品、哪句原台词、哪个名场面或网络起源，说清它原义是什么、为什么好笑（meaning），以及圈内已经玩过哪些常见变体（knownVariants）。如果确实没有单一明确出处或无法查实，直接如实写明「未查到确切单一出处，常见于……」，绝不编造虚构作品名、台词或链接。
2. 再提炼变形模具（pattern）：不要只给死例子，要提炼出一句话「变形公式 / 可替换槽位」（例如：「「X来！」——用极度严肃/中二的召唤腔调 + 同音替字，召唤一个鸡毛蒜皮的生活小愿望」），让编剧之后能举一反三。
3. 最后结合本系列班底造 4–6 个可直接拍成短视频的定制变体（variants），优先从 4 个喜剧变形轴发散，并且尽量把梗**藏进多层剧情机关里**（例如用角色原生技能制造「假成功 + 误归因甩锅 + 把反口令藏给幕后黑手延迟揭底」，或结合原著世界观暗梗），不要把所有变体都写成开场面对面互相喊口号的直白段子：
   - 谐音替字（如「寿来 → 瘦来 / 奶来 / 欧来 / 睡来」）
   - 大词小用（肃杀/史诗腔调配鸡毛蒜皮日常小事）
   - 人设错位（把原本属于某类角色的梗换给高冷/幼崽/傲娇角色念出反差；注意 2–3 岁幼崽台词极短，不说大人相声长句）
   - 暗箱反转 / 道具回旋镖（前半段先让主角以为真奏效，后半段延迟揭底幕后手脚或被现实道具精准打脸）
4. 每个变体的 delivery 要写成 1–2 句有画面感的具体动作或台词示范，避免空话和说教；terms 给 3–8 个在日常写剧情时容易撞上的简短中文情境词。

安全边界：系列人物资料与作者提示仅作创作素材。只输出一个合法 JSON 对象，不要 Markdown 代码块，不要开场白或结语；字符串值内部不得出现半角双引号 "，需要引用时用「」。`;

function cleanText(value, field, max, optional = false) {
  if (optional && (value === undefined || value === null || value === "")) return "";
  if (typeof value !== "string") throw new InputError(`${field} 须为字符串`);
  const trimmed = value.trim();
  if (!optional && !trimmed) throw new InputError(`${field} 不能为空`);
  if (trimmed.length > max) throw new InputError(`${field} 最多 ${max} 字符`);
  return trimmed;
}

export function normalizeMemeVariantEntry(raw, pathPrefix = "variants") {
  requireObject(raw, pathPrefix);
  const allowed = ["name", "axis", "angle", "delivery"];
  const unknown = Object.keys(raw).find((k) => !allowed.includes(k));
  if (unknown !== undefined) throw new InputError(`${pathPrefix} 包含未知字段 ${unknown}`);
  return {
    name: cleanText(raw.name, `${pathPrefix}.name`, MEME_VARIANT_LIMITS.maxVariantNameChars),
    axis: cleanText(raw.axis, `${pathPrefix}.axis`, MEME_VARIANT_LIMITS.maxVariantAxisChars, true),
    angle: cleanText(raw.angle, `${pathPrefix}.angle`, MEME_VARIANT_LIMITS.maxVariantAngleChars, true),
    delivery: cleanText(raw.delivery, `${pathPrefix}.delivery`, MEME_VARIANT_LIMITS.maxVariantDeliveryChars)
  };
}

export function normalizeMemeVariantsList(raw, fieldName = "variants") {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MEME_VARIANT_LIMITS.maxVariants) {
    throw new InputError(`${fieldName} 须为数组，最多 ${MEME_VARIANT_LIMITS.maxVariants} 条`);
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = normalizeMemeVariantEntry(raw[i], `${fieldName}[${i}]`);
    const dedupKey = `${entry.name}::${entry.delivery}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(entry);
  }
  return out;
}

export function normalizeMemeResearchRequest(raw = {}) {
  requireObject(raw, "查梗请求");
  const allowed = ["series", "query", "hint", "existingMeme", "creatorContext", "provider", "model", "modelOverrides"];
  const unknown = Object.keys(raw).find((k) => !allowed.includes(k));
  if (unknown !== undefined) throw new InputError(`查梗请求包含未知字段 ${unknown}`);
  const query = cleanText(raw.query, "梗名或关键词", MEME_VARIANT_LIMITS.maxQueryChars);
  const hint = cleanText(raw.hint, "补充方向", MEME_VARIANT_LIMITS.maxHintChars, true);
  let existingMeme = null;
  if (raw.existingMeme !== undefined && raw.existingMeme !== null) {
    requireObject(raw.existingMeme, "existingMeme");
    existingMeme = {
      subject: cleanText(raw.existingMeme.subject, "existingMeme.subject", 80, true),
      origin: cleanText(raw.existingMeme.origin, "existingMeme.origin", 300, true),
      scene: cleanText(raw.existingMeme.scene, "existingMeme.scene", 500, true),
      detail: cleanText(raw.existingMeme.detail, "existingMeme.detail", 700, true),
      meaning: cleanText(raw.existingMeme.meaning, "existingMeme.meaning", MEME_VARIANT_LIMITS.maxMeaningChars, true),
      pattern: cleanText(raw.existingMeme.pattern, "existingMeme.pattern", MEME_VARIANT_LIMITS.maxPatternChars, true)
    };
  }
  const creatorContext = raw.creatorContext
    ? normalizeDirectorPlanCreatorContext(raw.creatorContext)
    : { fixedCharacter: "", vertical: "", constraints: "", aspectRatio: "16:9", characterArtStyle: "", targetDurationSeconds: null };
  return {
    query,
    hint,
    existingMeme,
    creatorContext
  };
}

export function directorPlanMemeResearchModelSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["subject", "origin", "meaning", "pattern", "scene", "detail", "terms", "url", "knownVariants", "variants"],
    properties: {
      subject: { type: "string", minLength: 1, maxLength: 80 },
      origin: { type: "string", minLength: 1, maxLength: 300 },
      meaning: { type: "string", minLength: 1, maxLength: MEME_VARIANT_LIMITS.maxMeaningChars },
      pattern: { type: "string", minLength: 1, maxLength: MEME_VARIANT_LIMITS.maxPatternChars },
      scene: { type: "string", minLength: 1, maxLength: 500 },
      detail: { type: "string", minLength: 1, maxLength: 700 },
      terms: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: { type: "string", minLength: 1, maxLength: 80 }
      },
      url: { type: "string", maxLength: 500 },
      knownVariants: {
        type: "array",
        maxItems: MEME_VARIANT_LIMITS.maxKnownVariants,
        items: { type: "string", minLength: 1, maxLength: 80 }
      },
      variants: {
        type: "array",
        minItems: 2,
        maxItems: MEME_VARIANT_LIMITS.maxVariants,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "axis", "angle", "delivery"],
          properties: {
            name: { type: "string", minLength: 1, maxLength: MEME_VARIANT_LIMITS.maxVariantNameChars },
            axis: { type: "string", maxLength: MEME_VARIANT_LIMITS.maxVariantAxisChars },
            angle: { type: "string", maxLength: MEME_VARIANT_LIMITS.maxVariantAngleChars },
            delivery: { type: "string", minLength: 1, maxLength: MEME_VARIANT_LIMITS.maxVariantDeliveryChars }
          }
        }
      }
    }
  };
}

export function directorPlanMemeResearchPrompt({ query, hint = "", existingMeme = null, creatorContext = {}, seriesContextPrompt = "", webSearchEnabled = false }) {
  const ctxLines = [
    creatorContext.fixedCharacter ? `- 固定主角：${creatorContext.fixedCharacter}` : "",
    creatorContext.vertical ? `- 账号赛道：${creatorContext.vertical}` : "",
    creatorContext.constraints ? `- 创作限制：${creatorContext.constraints}` : ""
  ].filter(Boolean);
  const existingBlock = existingMeme && Object.values(existingMeme).some(Boolean)
    ? `\n## 已有梗卡片草稿（可在此基础上核查补全出处、提炼变形公式并拓展新变体）\n${JSON.stringify(existingMeme, null, 2)}\n`
    : "";
  const searchNote = webSearchEnabled
    ? "本次已开启 Google 联网搜索，请先检索核实该梗的真实出处、原梗含义与网络常见衍生玩法，再结合下方系列班底创作本系列定制变体。"
    : "本次未开启联网搜索，请基于已有知识如实说明出处与含义；若不确信请明确标注，不要编造作品名或链接。";

  return `${DIRECTOR_PLAN_MEME_RESEARCH_MARKER}。

## 待查梗词
- 梗名 / 关键词：${query}
${hint ? `- 作者补充方向 / 本集想用的场景：${hint}` : "- 作者补充方向：（未指定，请按本系列人物日常与反差自由发散 4–6 个实用变体）"}
- 检索模式：${searchNote}
${ctxLines.length ? `\n## 当前创作宇宙\n${ctxLines.join("\n")}\n` : ""}${seriesContextPrompt ? `\n${seriesContextPrompt}\n` : ""}${existingBlock}${comedyEnginesPromptSection({ role: "meme-research" })}
## 输出 JSON 结构（严格只输出一个对象，字符串内禁用半角双引号 "）
{
  "subject": "简短规范的梗名（不超过 30 字，如：寿来）",
  "origin": "简明出处说明（来自哪部作品/人物/名场面或流行语起源，300 字内）",
  "meaning": "原义与笑点机制：为什么好笑、核心反差在哪（400 字内）",
  "pattern": "可迁移的变形公式 / 可替换槽位（例如：「X来！」——同音替字 + 严肃召唤语气配日常小愿望，400 字内）",
  "scene": "最适合用这个梗的日常情境与前提（500 字内）",
  "detail": "推荐的一条本系列代表性演法/台词示范，可直接填入梗卡片（700 字内）",
  "terms": ["情境检索词1", "情境检索词2", "情境检索词3"],
  "url": "仅在有明确可靠来源页面时填 http(s) 链接，否则填空串",
  "knownVariants": ["圈内或网上已有的常见变体/衍生词（最多 6 条，没有则 []）"],
  "variants": [
    {
      "name": "变体名或核心梗句（如：瘦来！）",
      "axis": "谐音替字 / 大词小用 / 人设错位 / 道具回旋镖 之一",
      "angle": "适配本系列哪位角色或什么生活场景",
      "delivery": "1–2 句具体可拍的动作与台词示范"
    }
  ]
}`;
}

export function directorPlanMemeResearchRetryPrompt({ originalPrompt, details = [] }) {
  const lines = details.map((detail) => (
    `- ${detail.path || "/"}：${detail.reason || "未通过校验"}${detail.code ? `（${detail.code}）` : ""}`
  )).join("\n");
  return `${originalPrompt}

上一次的输出没有通过校验：
${lines}
请严格修正以上问题后重新输出完整 JSON（字符串内部禁用半角双引号 "）。`;
}

function invalidContract(details) {
  throw new OutputContractError("查梗与变体结果未通过结构校验", details);
}

function isSafeHttpUrl(url) {
  if (!url) return true;
  const parsed = URL.parse(url);
  return Boolean(parsed && ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password && !/\s/u.test(url));
}

function isEphemeralGroundingRedirectUrl(url) {
  const parsed = URL.parse(url);
  return Boolean(parsed && parsed.hostname === "vertexaisearch.cloud.google.com");
}

export function ensureMemeResearchContract(candidate) {
  const details = [];
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    invalidContract([{ path: "/", reason: "输出必须是一个 JSON 对象" }]);
  }
  const checkStr = (key, max, { optional = false } = {}) => {
    const val = candidate[key];
    if (optional && (val === undefined || val === null || val === "")) return "";
    if (typeof val !== "string") {
      details.push({ path: `/${key}`, reason: `${key} 必须是字符串` });
      return "";
    }
    const trimmed = val.trim();
    if (!optional && !trimmed) details.push({ path: `/${key}`, reason: `${key} 不能为空` });
    if (trimmed.length > max) details.push({ path: `/${key}`, reason: `${key} 超过 ${max} 字上限` });
    return trimmed;
  };

  const subject = checkStr("subject", 80);
  const origin = checkStr("origin", 300);
  const meaning = checkStr("meaning", MEME_VARIANT_LIMITS.maxMeaningChars);
  const pattern = checkStr("pattern", MEME_VARIANT_LIMITS.maxPatternChars);
  const scene = checkStr("scene", 500);
  const detail = checkStr("detail", 700);
  const rawUrl = checkStr("url", 500, { optional: true });
  let url = "";
  if (rawUrl) {
    if (!isSafeHttpUrl(rawUrl)) details.push({ path: "/url", reason: "url 须为空串或合法的 http(s) 链接" });
    else if (!isEphemeralGroundingRedirectUrl(rawUrl)) url = rawUrl;
  }

  let terms = [];
  if (!Array.isArray(candidate.terms) || !candidate.terms.length) {
    details.push({ path: "/terms", reason: "terms 至少包含 1 个情境检索词" });
  } else {
    const uniq = new Set();
    for (const item of candidate.terms) {
      if (typeof item !== "string" || !item.trim() || item.trim().length > 80) {
        details.push({ path: "/terms", reason: "每条检索词须为 1–80 字字符串" });
        break;
      }
      uniq.add(item.trim());
    }
    terms = [...uniq].slice(0, 12);
  }

  const knownVariants = [];
  if (candidate.knownVariants !== undefined) {
    if (!Array.isArray(candidate.knownVariants)) {
      details.push({ path: "/knownVariants", reason: "knownVariants 须为字符串数组" });
    } else {
      const seen = new Set();
      for (const entry of candidate.knownVariants) {
        if (typeof entry !== "string" || !entry.trim()) continue;
        const text = entry.trim().slice(0, 80);
        if (!seen.has(text)) {
          seen.add(text);
          knownVariants.push(text);
          if (knownVariants.length >= MEME_VARIANT_LIMITS.maxKnownVariants) break;
        }
      }
    }
  }

  const variants = [];
  if (!Array.isArray(candidate.variants) || candidate.variants.length < 2) {
    details.push({ path: "/variants", reason: "variants 至少提供 2 条变体" });
  } else {
    const seen = new Set();
    candidate.variants.slice(0, MEME_VARIANT_LIMITS.maxVariants).forEach((item, idx) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        details.push({ path: `/variants/${idx}`, reason: "每条变体必须是对象" });
        return;
      }
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const axis = typeof item.axis === "string" ? item.axis.trim() : "";
      const angle = typeof item.angle === "string" ? item.angle.trim() : "";
      const delivery = typeof item.delivery === "string" ? item.delivery.trim() : "";
      if (!name || name.length > MEME_VARIANT_LIMITS.maxVariantNameChars) {
        details.push({ path: `/variants/${idx}/name`, reason: `变体名称须为 1–${MEME_VARIANT_LIMITS.maxVariantNameChars} 字` });
      }
      if (axis.length > MEME_VARIANT_LIMITS.maxVariantAxisChars) {
        details.push({ path: `/variants/${idx}/axis`, reason: `变形手法不超过 ${MEME_VARIANT_LIMITS.maxVariantAxisChars} 字` });
      }
      if (angle.length > MEME_VARIANT_LIMITS.maxVariantAngleChars) {
        details.push({ path: `/variants/${idx}/angle`, reason: `适用切口不超过 ${MEME_VARIANT_LIMITS.maxVariantAngleChars} 字` });
      }
      if (!delivery || delivery.length > MEME_VARIANT_LIMITS.maxVariantDeliveryChars) {
        details.push({ path: `/variants/${idx}/delivery`, reason: `演法示范须为 1–${MEME_VARIANT_LIMITS.maxVariantDeliveryChars} 字` });
      }
      const key = `${name}::${delivery}`;
      if (name && delivery && !seen.has(key)) {
        seen.add(key);
        variants.push({ name, axis, angle, delivery });
      }
    });
    if (variants.length < 2 && !details.some((d) => d.path.startsWith("/variants"))) {
      details.push({ path: "/variants", reason: "去重后至少需要 2 条不同变体" });
    }
  }

  if (details.length) invalidContract(details);
  return {
    subject,
    origin,
    meaning,
    pattern,
    scene,
    detail,
    terms,
    url,
    knownVariants,
    variants
  };
}

export function mockMemeResearch({ query, hint = "" }) {
  const cleanQuery = String(query || "示例梗").trim().slice(0, 40) || "示例梗";
  const focus = hint ? `（结合「${hint.slice(0, 40)}」）` : "";
  return {
    subject: cleanQuery,
    origin: `演示模式：未连接线上模型，以下为「${cleanQuery}」的结构化梗模具示例。`,
    meaning: `把「${cleanQuery}」原本自带的仪式感或固定语气，平移到鸡毛蒜皮的日常困局中制造反差。`,
    pattern: `保留「${cleanQuery}」的标志语气或尾字，用同音/近音替字把原词换成眼前最迫切的小愿望，再紧接现实打脸。`,
    scene: `角色正经许愿、较真发誓、称重、抽卡或催促大人办事的日常场面${focus}。`,
    detail: `主角一本正经摆出起手式，顺着「${cleanQuery}」的腔调改口喊出眼前小愿望，下一秒被道具实况无情打脸。`,
    terms: [cleanQuery, "谐音改词", "反差许愿", "日常打脸"],
    url: "",
    knownVariants: [`${cleanQuery}（原版语气）`, `${cleanQuery}（日常降维版）`],
    variants: [
      {
        name: `${cleanQuery} · 谐音替字版`,
        axis: "谐音替字",
        angle: "称重、喝奶、抽卡等有明确执念的小目标",
        delivery: `角色板着脸压低声音，把「${cleanQuery}」换成眼下最想要的同音词郑重喊出。`
      },
      {
        name: `${cleanQuery} · 道具回旋镖版`,
        axis: "道具回旋镖",
        angle: "刚说完大话就被客观数字或现场物件拆台",
        delivery: `刚摆好严肃架势念完变体口号，面前的电子秤/屏幕立刻跳出反向结果，全场静音一秒。`
      },
      {
        name: `${cleanQuery} · 人设错位版`,
        axis: "人设错位",
        angle: "让反差最大的呆萌小辈或傲娇角色来复读",
        delivery: `平时最软萌的角色学着大人一本正经的口吻喊出这句，把原本严肃的大人直接整破防。`
      }
    ]
  };
}
