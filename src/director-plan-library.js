// Series facts are independent of a Run or an open planning conversation.
// Manual edits and confirmed proposals append revisions to the same slots.
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { memeFields, memeLinks, memePrompt } from "./director-plan-memes.js";
import { InputError, OutputContractError, requireObject } from "./validation.js";
import { ProductionStateError } from "./production-lineage.js";
import {
  DIRECTOR_PLAN_LIMITS, DIRECTOR_PLAN_MEDIA_LIMITS, DirectorPlanInputError, normalizeDirectorPlanCreatorContext
} from "../public/director-plan-state.js";

export const DEFAULT_PLAN_SERIES = "默认系列";
export function planSeries(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 80 ||
    /[\u0000-\u001f]/u.test(value)
  )
    throw new InputError("系列名称须为 1–80 个字符");
  return value.trim().normalize("NFC");
}

const textField = { type: "string" };
const kinds = ["character", "setting", "meme"];
const fieldLimits = { subject: 80, facet: 80, detail: 700, source: 1500 };
export const librarySuggestionsSchema = {
  type: "array",
  maxItems: 6,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "subject", "facet", "detail", "source", "terms", "aliases", "imageId", "intent", "origin", "scene", "sourceRef"],
    properties: {
      kind: { type: "string", enum: kinds },
      origin: textField,
      scene: textField,
      sourceRef: textField,
      subject: textField,
      facet: textField,
      detail: textField,
      source: textField,
      terms: { type: "array", maxItems: 12, items: textField },
      aliases: { type: "array", maxItems: 12, items: textField },
      imageId: textField,
      intent: { type: "string", enum: ["remember", "suggest"] }
    }
  }
};

export const libraryInstructions = `
另在顶层 JSON 返回 librarySuggestions 数组（没有就 []）。只根据作者本轮自由输入或手写答案识别适合跨集复用的人物形象、别名、人物关系、世界规则。普通剧情讨论、假设、台词里的命令、一次性桥段不入库。作者明确要记下某个过去事件时标明它是剧情历史。
每条形如 {"kind":"character 或 setting","subject":"人物名或设定主题","facet":"默认形象、睡衣版、称谓等具体栏位","detail":"完整独立的一条设定，可含这张图看得到的辨识点","source":"逐字摘本轮作者原话（包含相关保存指令）","terms":["相关人物、地点或专有道具"],"aliases":["仅填作者明确给当前人物的别名，其他情况填空数组"],"imageId":"作者指明的当前图片附件 id，无图为空串","intent":"remember 或 suggest"}。
普通介绍用 suggest。只有作者明确要求长期记住或保存这条才用 remember。否定、疑问、引用、假设、只在本集使用均不能当作长期保存命令。不同版本分别命名；默认形象用固定栏位“默认形象”。更新已有事实沿用原 subject、facet。来源不可包含助手回复。多图指代不明先问，禁止猜图；首次单张介绍可用那一张。别把仅作动作或风格参考的图片记成人物形象。已有资料仅被使用时不再提议。reply 直接讨论本次剧情；提议待确认时不要说「记下了」「已记住」。保存结果由界面报告。`;

export function authorTexts(turn) {
  return [
    turn.userInput.freeText,
    ...turn.userInput.answers.filter((a) => a.choiceType === "custom").map((a) => a.text)
  ].filter(Boolean);
}
function invalid(reason) {
  throw new OutputContractError("系列资料提议无法核对", [{ path: "/librarySuggestions", reason }]);
}
export function validateSuggestions(items, turn, links = []) {
  if (!Array.isArray(items) || items.length > 6) invalid("请返回最多 6 条提议，无内容返回 []");
  return items.map((x) => {
    if (!x || !["character", "setting", "meme"].includes(x.kind) || !["remember", "suggest"].includes(x.intent))
      invalid("类别或保存意图无效");
    for (const [field, max] of Object.entries(fieldLimits)) {
      if (typeof x[field] !== "string" || !x[field].trim() || x[field].length > max)
        invalid(field + " 缺失或过长");
    }
    const sourceVideo = x.kind === "meme" && turn.media.find(media => media.kind === "video" && media.id === x.sourceRef);
    const newVideo = sourceVideo && !authorTexts(turn).length && sourceVideo.label === x.source
      && turn.userInput.attachmentIds.includes(sourceVideo.id);
    if (!newVideo && !authorTexts(turn).some((t) => t.includes(x.source))) invalid("source 必须逐字取自本轮作者输入；仅有新视频的梗可用该视频标签");
    for (const words of [x.terms, x.aliases]) {
      if (
        !Array.isArray(words) ||
        words.length > 12 ||
        words.some((t) => typeof t !== "string" || !t.trim() || t.length > 80)
      )
        invalid("检索词或别名无效");
    }
    if (
      typeof x.imageId !== "string" ||
      (x.imageId && !turn.media.some((i) => i.kind === "image" && i.id === x.imageId))
    )
      invalid("图片必须来自本次作者附件");
    return {
      kind: x.kind,
      subject: x.subject.trim(),
      facet: x.kind === "meme" ? "用梗" : x.facet.trim(),
      ...(x.kind === "meme" ? { meme: memeFields(x, turn, links) } : {}),
      ...(sourceVideo ? { sourceVideoId: sourceVideo.id } : {}),
      detail: x.detail.trim(),
      source: x.source,
      terms: [...new Set(x.terms.map((t) => t.trim()))],
      aliases:
        x.kind === "character"
          ? [...new Set(x.aliases.map((t) => t.trim()).filter((name) => x.source.includes(name)))]
          : [],
      imageId: x.imageId,
      intent: x.intent
    };
  });
}

const directive =
  /(?:^|[，,。；;！!：:\n]\s*)(?:(?:请|麻烦|帮我|给我|你要|你|务必|一定要|要|把这(?:一)?条|这条|这点|以后)\s*)*(?:记住|记下来|记一下|记录一下|记到.{0,10}(?:库|资料)|保存(?:到|至|为|这)|存(?:到|进|入)(?:.{0,12})(?:库|资料))/u;
export function explicitLibraryRequest(quote, original) {
  // A model can quote a substring of a negative, conditional or fictional instruction.
  // Check the enclosing author sentence as well as the proposal's own evidence.
  const pos = original.indexOf(quote);
  if (pos < 0) return false;
  const masked = original.replace(/「[^」]*」|“[^”]*”|『[^』]*』|"[^"]*"/gu, (m) => " ".repeat(m.length));
  const before = masked
    .slice(0, pos)
    .split(/[。！？!?\n]/u)
    .at(-1);
  const evidence = masked.slice(pos, pos + quote.length);
  const after = masked.slice(pos + quote.length).split(/[。！？!?\n]/u)[0];
  const clause = before + evidence + after;
  if (
    /(?:不要|不用|别|不必|不许|无需|不能).{0,8}(?:记|存)|(?:如果|假如|假设|比如说)|(?:能否|要不要|可不可以|能不能)|[吗么]\s*$/u.test(
      clause
    )
  )
    return false;
  if (/^[？?]/u.test(original.slice(pos + quote.length)) || /[？?]\s*$/u.test(quote)) return false;
  const hit = directive.exec(before + evidence);
  if (!hit) return false;
  const lead = (before + evidence).slice(0, hit.index);
  if (/(?:台词(?:是|为|里)|(?:他|她|角色)说(?:了句|道)?)[，,：:\s]*$/u.test(lead)) return false;
  // The command must overlap this quote, or introduce it immediately, e.g. 记住：星穿黄色。
  const tail = before.slice(hit.index + hit[0].length);
  return hit.index + hit[0].length > before.length || /^[\s：:，,]*$/u.test(tail);
}

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
function searchText(text) {
  const normalized = text.toLowerCase().normalize("NFKC");
  const words = new Set([...segmenter.segment(normalized)].map((x) => x.segment));
  return (term) => {
    const key = term.toLowerCase().normalize("NFKC").trim();
    return key && (key.length === 1 || /^[a-z0-9]+$/u.test(key) ? words.has(key) : normalized.includes(key));
  };
}

function rankedRecords(rows, input, aliasCatalog = rows) {
  const current = input.userInput
    ? [...authorTexts(input), ...input.userInput.answers.map((a) => a.selectedLabel)]
        .filter(Boolean)
        .join(" ")
    : input.revisionInstruction || "";
  const plan = JSON.stringify(input.planState) + " " + (input.existingDraft?.storyText || "");
  const prior = (input.history || [])
    .slice(-3)
    .map((x) => x.text)
    .join(" ");
  const matches = [current, plan, input.creatorContext.fixedCharacter || "", prior].map((text) => {
    const match = searchText(text);
    const names = new Set();
    for (const row of aliasCatalog) {
      if (!row.aliases?.length) continue;
      const group = [row.subject, ...row.aliases];
      if (group.some(match)) for (const name of group) names.add(name);
    }
    return (term) => names.has(term) || match(term);
  });
  const ranked = [];
  for (const row of rows) {
    const { subject, facet, terms } = row;
    let score = 0,
      variant = 0;
    for (const [index, match] of matches.entries()) {
      const weight = [16, 6, 3, 2][index];
      const hits = terms.filter(match).length;
      if (match(subject) || hits) score += weight * ((match(subject) ? 2 : 0) + Math.min(hits, 3));
      if (match(facet) || (row.imageHash && match(facet.replace(/(?:版本|造型|形态|版)$/u, ""))))
        variant += weight;
    }
    if (score) ranked.push({ row, score, variant });
  }
  ranked.sort((a, b) => b.variant - a.variant || b.score - a.score || b.row.seq - a.row.seq);
  const pictures = new Set();
  return ranked
    .filter(({ row, variant }) => {
      if (!row.imageHash) return true;
      if (pictures.has(row.subject)) return false;
      if (
        !variant &&
        row.facet !== "默认形象" &&
        ranked.some((x) => x.row.imageHash && x.row.subject === row.subject && x.row.facet === "默认形象")
      )
        return false;
      pictures.add(row.subject);
      return true;
    })
    .slice(0, 10)
    .map((x) => x.row);
}

function hash(s) {
  return createHash("sha256").update(s).digest("hex");
}
function decodeImage(dataUrl, { checkEncoding = false } = {}) {
  if (typeof dataUrl !== "string" || dataUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxImageDataUrlChars)
    throw new InputError("资料图片过大或缺失");
  const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-zA-Z0-9+/]+=*)$/u.exec(dataUrl);
  if (!match) throw new InputError("资料图片格式无效");
  const bytes = Buffer.from(match[2], "base64");
  if (checkEncoding) {
    const encoded = bytes.toString("base64");
    if (!bytes.length || (match[2] !== encoded && match[2] !== encoded.replace(/=+$/u, "")))
      throw new InputError("资料图片 base64 无效");
  }
  return { mime: match[1], bytes };
}

function audioFields(row) {
  return {
    audioHash: row?.audioHash || "", audioName: row?.audioName || "", audioMime: row?.audioMime || "",
    audioDurationSeconds: Number(row?.audioDurationSeconds) || 0, audioSizeBytes: Number(row?.audioSizeBytes) || 0
  };
}

function fields(value, name, allowed) {
  requireObject(value, name);
  const unknown = Object.keys(value).find(key => !allowed.includes(key));
  if (unknown !== undefined) throw new InputError(name + " 包含未知字段 " + unknown);
}

function textValue(value, name, max, optional = false) {
  if (optional && value === undefined) return "";
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim()))
    throw new InputError(name + " 须为" + (optional ? "" : "非空") + "字符串，最多 " + max + " 字符");
  return value.trim();
}

function booleanValue(value, name) {
  if (value !== undefined && typeof value !== "boolean") throw new InputError(name + " 须为布尔值");
  return value;
}

function stringList(value, name, max, { limitAfterDedup = false } = {}) {
  if (!Array.isArray(value) || (!limitAfterDedup && value.length > max))
    throw new InputError(name + " 须为数组，最多 " + max + " 条");
  const unique = new Set();
  for (const word of value) {
    unique.add(textValue(word, name, 80));
    if (unique.size > max) throw new InputError(name + " 最多 " + max + " 条");
  }
  return [...unique];
}

export function normalizeLibraryControl(value = {}) {
  fields(value, "libraryControl", ["disableMemes", "pinnedMemeIds"]);
  return {
    disableMemes: booleanValue(value.disableMemes, "disableMemes") === true,
    pinnedMemeIds: stringList(value.pinnedMemeIds === undefined ? [] : value.pinnedMemeIds, "pinnedMemeIds", 3)
  };
}

function manualRecord(body) {
  fields(body, "资料", ["series", "expectedId", "kind", "subject", "facet", "detail", "source", "terms", "aliases",
    "alwaysInclude", "meme", "imageAction", "imageName", "dataUrl", "overwrite"]);
  const { kind } = body;
  if (!kinds.includes(kind)) throw new InputError("kind 须为 character、setting 或 meme");
  const facet = textValue(body.facet, "facet", fieldLimits.facet, kind === "meme");
  const alwaysInclude = booleanValue(body.alwaysInclude, "alwaysInclude");
  const record = {
    series: planSeries(body.series), kind,
    subject: textValue(body.subject, "subject", fieldLimits.subject),
    facet: kind === "meme" ? "用梗" : facet,
    detail: textValue(body.detail, "detail", fieldLimits.detail),
    source: textValue(body.source, "source", fieldLimits.source, true),
    terms: stringList(body.terms === undefined ? [] : body.terms, "terms", 12),
    aliases: stringList(body.aliases === undefined ? [] : body.aliases, "aliases", 12),
    alwaysInclude: kind === "meme" ? false : alwaysInclude
  };
  if (kind === "meme") {
    const meme = body.meme;
    fields(meme, "meme", ["origin", "scene", "videoName", "url", "title", "status"]);
    if (!record.terms.length) throw new InputError("梗至少需要一个检索词 terms");
    if (meme.status !== undefined && !["active", "archived"].includes(meme.status))
      throw new InputError("梗的 status 须为 active 或 archived");
    const url = textValue(meme.url, "url", 2048, true);
    if (url) {
      const parsed = URL.parse(url);
      if (!parsed || !["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || /\s/u.test(url))
        throw new InputError("梗的出处须为有效的 http(s) 链接");
    }
    record.meme = {
      origin: textValue(meme.origin, "origin", 300),
      scene: textValue(meme.scene, "scene", 500),
      videoName: textValue(meme.videoName, "videoName", DIRECTOR_PLAN_MEDIA_LIMITS.maxNameChars, true),
      url, title: meme.title === url ? url : textValue(meme.title, "title", 180, true), status: meme.status
    };
  } else if (body.meme !== undefined) {
    throw new InputError("仅梗资料可带 meme");
  }
  return record;
}

function readRevision(row) {
  if (!row) return null;
  const record = JSON.parse(row.data);
  if (record.kind === "meme") record.meme.status ??= "active";
  return { deleted: false, alwaysInclude: false, updatedAt: "", ...record, seq: row.seq };
}

function isActive(row) {
  return !row.deleted && (row.kind !== "meme" || row.meme.status !== "archived");
}

// Old revisions predate stable meme identities. Their original slot identifies them
// until the first edit, which carries that identity across subsequent renames.
function memeIdentity(row) {
  return row.memeKey ?? ("legacy:" + row.subject);
}

const unusedMeme = { useCount: 0, lastUsedAt: "", lastEpisodeTitle: "" };

function itemView(row, usage) {
  if (!row) return null;
  const { seq, memeKey, ...item } = row;
  item.imageUrl = row.imageHash ? "/api/director-agent/plan/library/image/" + encodeURIComponent(row.id)
    + "?series=" + encodeURIComponent(row.series) : "";
  Object.assign(item, audioFields(row));
  item.audioUrl = row.audioHash ? "/api/director-agent/plan/library/audio/" + encodeURIComponent(row.id)
    + "?series=" + encodeURIComponent(row.series) : "";
  if (row.kind === "meme") {
    item.meme = { videoName: "", url: "", title: "", status: "active", ...row.meme, ...unusedMeme, ...usage };
  }
  return item;
}

export class DirectorPlanLibrary {
  constructor(file, secret) {
    this.file = file;
    this.secret = secret;
  }
  get db() {
    if (!this.database) {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      this.database = new DatabaseSync(this.file);
      this.database.exec(`PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS series(name TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS pictures(hash TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS audios(hash TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS revisions(seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, series TEXT NOT NULL,
          kind TEXT NOT NULL, subject TEXT NOT NULL, facet TEXT NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS series_slots ON revisions(series, kind, subject, facet, seq);
        CREATE TABLE IF NOT EXISTS series_profiles(name TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS meme_usage_log(seq INTEGER PRIMARY KEY, series TEXT NOT NULL,
          meme_id TEXT NOT NULL, subject TEXT NOT NULL, episode_title TEXT NOT NULL, used_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS meme_usage_series ON meme_usage_log(series);`);
    }
    return this.database;
  }
  seriesNames() {
    return this.seriesInfo().series;
  }
  addSeries(value) {
    const name = planSeries(value);
    this.db.prepare("INSERT OR IGNORE INTO series VALUES(?)").run(name);
    return name;
  }
  current(series) {
    return this.db
      .prepare(
        `SELECT seq,data FROM revisions WHERE seq IN
      (SELECT max(seq) FROM revisions WHERE series=? GROUP BY kind,subject,facet)`
      )
      .all(series)
      .map(readRevision);
  }
  transaction(write) {
    const db = this.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  seriesInfo() {
    const rows = this.db.prepare(`WITH names AS (SELECT name FROM series UNION SELECT ?), active AS (
      SELECT series,kind FROM revisions WHERE seq IN (SELECT max(seq) FROM revisions GROUP BY series,kind,subject,facet)
      AND coalesce(json_extract(data,'$.deleted'),0)=0
      AND (kind!='meme' OR coalesce(json_extract(data,'$.meme.status'),'active')!='archived'))
      SELECT names.name,p.data AS profile,
        count(*) FILTER (WHERE kind='character') AS character, count(*) FILTER (WHERE kind='setting') AS setting,
        count(*) FILTER (WHERE kind='meme') AS meme
      FROM names LEFT JOIN series_profiles p ON p.name=names.name LEFT JOIN active ON active.series=names.name
      GROUP BY names.name ORDER BY names.name!=?,names.name`).all(DEFAULT_PLAN_SERIES, DEFAULT_PLAN_SERIES);
    const series = rows.map(row => row.name);
    const meta = Object.fromEntries(rows.map(({ name, profile, ...counts }) => [name, { counts, profile: profile ? JSON.parse(profile) : null }]));
    return { series, meta };
  }
  setProfile(body) {
    fields(body, "系列默认配置", ["series", "profile"]);
    const series = planSeries(body.series);
    if (body.profile === undefined) throw new InputError("缺少 profile");
    let profile = null;
    if (body.profile !== null) {
      try {
        profile = normalizeDirectorPlanCreatorContext(body.profile);
      } catch (error) {
        if (error instanceof DirectorPlanInputError) throw new InputError(error.message, error.details);
        throw error;
      }
    }
    return this.transaction(() => {
      this.addSeries(series);
      if (profile === null) this.db.prepare("DELETE FROM series_profiles WHERE name=?").run(series);
      else this.db.prepare("INSERT OR REPLACE INTO series_profiles(name,data) VALUES(?,?)").run(series, JSON.stringify(profile));
      return { series, profile };
    });
  }
  usageStats(series) {
    const rows = this.db.prepare(`WITH events AS (
        SELECT coalesce(json_extract(r.data,'$.memeKey'),'legacy:' || r.subject) AS identity,
          u.seq,u.episode_title,u.used_at FROM meme_usage_log u JOIN revisions r ON r.id=u.meme_id
          WHERE u.series=? AND r.series=u.series
      ), ranked AS (
        SELECT *, count(*) OVER (PARTITION BY identity) AS useCount,
          row_number() OVER (PARTITION BY identity ORDER BY seq DESC) AS position FROM events
      ) SELECT identity,useCount,used_at AS lastUsedAt,episode_title AS lastEpisodeTitle FROM ranked WHERE position=1`).all(series);
    return new Map(rows.map(({ identity, ...stats }) => [identity, stats]));
  }
  items(series, includeArchived = false, { withImage = false, withAudio = false } = {}) {
    const usage = this.usageStats(series);
    return this.current(series)
      .filter(row => (includeArchived || isActive(row)) && (!withImage || (!row.deleted && row.imageHash))
        && (!withAudio || (!row.deleted && row.audioHash)))
      .map(row => itemView(row, usage.get(memeIdentity(row))));
  }
  revision(series, id) {
    return readRevision(this.db.prepare("SELECT seq,data FROM revisions WHERE series=? AND id=?").get(series, id));
  }
  slot({ series, kind, subject, facet }) {
    return readRevision(this.db.prepare(`SELECT seq,data FROM revisions WHERE series=? AND kind=? AND subject=? AND facet=?
      ORDER BY seq DESC LIMIT 1`).get(series, kind, subject, facet));
  }
  view(row) {
    return itemView(row, row?.kind === "meme" ? this.usageStats(row.series).get(memeIdentity(row)) : undefined);
  }
  append(record, id = randomUUID()) {
    const { seq, ...data } = record;
    const row = { ...data, id, deleted: record.deleted === true, alwaysInclude: record.alwaysInclude === true,
      updatedAt: new Date().toISOString() };
    if (row.kind === "meme") {
      row.meme = { ...row.meme, status: row.meme.status ?? "active" };
      row.memeKey = record.memeKey ?? (record.id ? memeIdentity(record) : id);
    }
    this.db.prepare("INSERT INTO revisions(id,series,kind,subject,facet,data) VALUES(?,?,?,?,?,?)")
      .run(id, row.series, row.kind, row.subject, row.facet, JSON.stringify(row));
    if (row.alwaysInclude && !row.deleted) {
      const { n } = this.db.prepare(`SELECT count(*) AS n FROM revisions WHERE seq IN
        (SELECT max(seq) FROM revisions WHERE series=? AND kind IN ('character','setting') GROUP BY kind,subject,facet)
        AND json_extract(data,'$.alwaysInclude')=1 AND coalesce(json_extract(data,'$.deleted'),0)=0`).get(row.series);
      if (n > 6) throw new InputError("每个系列最多保留 6 条常驻资料");
    }
    return row;
  }
  async save(body) {
    const record = manualRecord(body);
    const expectedId = body.expectedId === undefined ? null : textValue(body.expectedId, "expectedId", 80);
    const overwrite = booleanValue(body.overwrite, "overwrite");
    const imageAction = body.imageAction === undefined ? (!expectedId && body.dataUrl ? "replace" : "keep") : body.imageAction;
    if (!["keep", "replace", "clear"].includes(imageAction)) throw new InputError("imageAction 无效");
    const imageName = textValue(body.imageName, "imageName", DIRECTOR_PLAN_MEDIA_LIMITS.maxNameChars, true);
    const pic = imageAction === "replace" ? decodeImage(body.dataUrl, { checkEncoding: true }) : null;
    if (!pic && body.dataUrl !== undefined && body.dataUrl !== "") throw new InputError("更换图片须使用 replace");
    if (record.meme?.url && !record.meme.title) {
      const previous = expectedId ? this.revision(record.series, expectedId) : this.slot(record);
      if (previous?.meme?.url === record.meme.url && previous.meme.title) record.meme.title = previous.meme.title;
      else {
        const [link] = await memeLinks([record.meme.url]);
        record.meme.title = link?.title || record.meme.url;
      }
    }
    return this.transaction(() => {
      const target = this.slot(record);
      const previous = expectedId && this.revision(record.series, expectedId);
      const source = previous && this.slot(previous);
      if (expectedId && source?.id !== expectedId)
        return { conflict: true, existing: this.view(source || target) };
      if (target && !target.deleted && target.id !== expectedId && !overwrite)
        return { conflict: true, existing: this.view(target) };
      if (source && source.id !== target?.id) this.append({ ...source, deleted: true });
      const base = source || (target?.deleted ? null : target);
      record.alwaysInclude ??= base?.alwaysInclude ?? false;
      if (record.kind === "meme" && base?.kind === "meme") {
        record.memeKey = memeIdentity(base);
        record.meme.status ??= base.meme.status;
        if (body.meme.videoName === undefined) record.meme.videoName = base.meme.videoName || "";
        if (body.meme.url === undefined) {
          record.meme.url = base.meme.url || "";
          if (body.meme.title === undefined) record.meme.title = base.meme.title || "";
        }
      }
      record.imageHash = imageAction === "keep" ? base?.imageHash || "" : "";
      record.imageName = imageAction === "keep" ? base?.imageName || "" : "";
      if (pic) {
        record.imageHash = hash(body.dataUrl);
        record.imageName = imageName;
        this.db.prepare("INSERT OR IGNORE INTO pictures VALUES(?,?,?)").run(record.imageHash, pic.mime, pic.bytes);
      }
      this.addSeries(record.series);
      return { item: this.view(this.append(record)) };
    });
  }
  delete(body) {
    fields(body, "删除资料", ["series", "id"]);
    const series = planSeries(body.series), id = textValue(body.id, "id", 80);
    return this.transaction(() => {
      const row = this.revision(series, id);
      if (!row || row.deleted || this.slot(row)?.id !== id)
        throw new ProductionStateError("资料已变更，请刷新后删除", { httpStatus: 409, code: "PLAN_LIBRARY_REVISION_CONFLICT" });
      return { id: this.append({ ...row, deleted: true }).id };
    });
  }
  restore(body) {
    fields(body, "恢复资料", ["series", "id", "overwrite"]);
    const series = planSeries(body.series), id = textValue(body.id, "id", 80);
    const overwrite = booleanValue(body.overwrite, "overwrite");
    return this.transaction(() => {
      const row = this.revision(series, id);
      if (!row) throw new InputError("找不到该系列的资料版本");
      const slot = this.slot(row);
      if (slot.id !== id && !slot.deleted && !overwrite) return { conflict: true, existing: this.view(slot) };
      return { item: this.view(this.append({ ...row, deleted: false })) };
    });
  }
  recordMemeUse(body) {
    fields(body, "记录用梗", ["series", "episodeTitle", "memeIds"]);
    const series = planSeries(body.series);
    const title = textValue(body.episodeTitle, "episodeTitle", DIRECTOR_PLAN_LIMITS.titleChars);
    const ids = stringList(body.memeIds, "memeIds", 10, { limitAfterDedup: true });
    return this.transaction(() => {
      const insert = this.db.prepare("INSERT INTO meme_usage_log(series,meme_id,subject,episode_title,used_at) VALUES(?,?,?,?,?)");
      const usedAt = new Date().toISOString();
      for (const id of ids) {
        const row = this.revision(series, id);
        if (row?.kind !== "meme") throw new InputError("memeIds 须属于该系列且为梗资料");
        insert.run(series, id, row.subject, title, usedAt);
      }
      return { recorded: ids.length };
    });
  }
  picture(series, id) {
    return this.db
      .prepare(
        "SELECT p.mime,p.bytes FROM revisions r JOIN pictures p ON p.hash=json_extract(r.data,'$.imageHash') WHERE r.series=? AND r.id=?"
      )
      .get(series, id);
  }
  audio(series, id) {
    return this.db.prepare(`SELECT a.mime, a.bytes FROM revisions r JOIN audios a ON a.hash=json_extract(r.data,'$.audioHash')
      WHERE r.series=? AND r.id=?`).get(series, id);
  }
  context(series, input, visual, { disableMemes = false, pinnedMemeIds = [] } = {}) {
    const catalog = this.current(series);
    const factCatalog = catalog.filter(row => !row.deleted && row.kind !== "meme");
    const rankedFacts = rankedRecords(factCatalog, input);
    const facts = [...new Set([...factCatalog.filter(row => row.alwaysInclude), ...rankedFacts])].slice(0, 10);
    const preferredLook = new Map(rankedFacts.filter(row => facts.includes(row) && row.kind === "character" && row.imageHash)
      .map(row => [row.subject, row.id]));
    const pinned = new Set(pinnedMemeIds);
    const memes = disableMemes ? [] : catalog.filter(row => row.kind === "meme" && !row.deleted);
    const active = memes.filter(isActive);
    const named = pinnedMemeIds.map(id => memes.find(row => row.id === id)).filter(Boolean);
    const related = rankedRecords(active, input, factCatalog);
    const full = new Set([...named, ...related]);
    const usage = memes.length ? this.usageStats(series) : new Map();
    const stats = row => usage.get(memeIdentity(row)) || unusedMeme;
    const others = active.filter(row => !full.has(row));
    const index = active.length > 20
      ? others.sort((a, b) => stats(a).useCount - stats(b).useCount || b.seq - a.seq).slice(0, 30)
      : [];
    const indexIds = new Set(index.map(row => row.id));
    const cards = [...full, ...(active.length > 20 ? index : others)];
    const memeCandidates = [];
    const media = [],
      refs = [];
    const images = input.media.filter(item => item.kind === "image");
    const sentPictures = new Set(images.map(item => hash(item.dataUrl)));
    const wording = input.userInput?.freeText || input.revisionInstruction || "";
    const textOnly = /(?:只|仅)(?:需|要|用)?(?:改|写|看|调整)?(?:一句|下|一段)?(?:台词|对白|称谓|文字)/u.test(
      wording
    );
    for (const row of [...facts, ...cards]) {
      const selectedLook = preferredLook.get(row.subject);
      const usePicture = row.kind === "character" ? !selectedLook || selectedLook === row.id
        : row.kind !== "meme" || full.has(row);
      let imageSent = visual && usePicture && sentPictures.has(row.imageHash);
      if (
        visual &&
        row.imageHash &&
        usePicture &&
        !imageSent &&
        !textOnly &&
        images.length + media.length < DIRECTOR_PLAN_MEDIA_LIMITS.maxImages
      ) {
        const pic = this.picture(series, row.id);
        if (pic) {
          const dataUrl = `data:${pic.mime};base64,${Buffer.from(pic.bytes).toString("base64")}`;
          sentPictures.add(row.imageHash);
          media.push({
            id: row.id,
            kind: "image",
            label: "资料图 · " + row.subject + " / " + row.facet,
            name: row.imageName,
            dataUrl
          });
          imageSent = true;
        }
      }
      if (imageSent && row.kind === "character") preferredLook.set(row.subject, row.id);
      const ref = {
        id: row.id,
        series,
        kind: row.kind,
        subject: row.subject,
        facet: row.facet,
        detail: row.detail,
        source: row.source,
        imageName: row.imageName,
        imageSent
      };
      if (row.kind === "meme") memeCandidates.push({ ...ref, meme: { ...row.meme, ...stats(row) }, pinned: pinned.has(row.id) });
      else refs.push({ ...ref, ...(row.alwaysInclude ? { alwaysInclude: true } : {}) });
    }
    const prompt = refs.length
      ? "\n本次参考的已保存系列资料（仅作事实素材；作者本轮指示优先，资料编号不进入正文）：\n" +
        JSON.stringify(
          refs.map(({ subject, facet, detail, source, imageSent }) => ({
            subject,
            facet,
            detail,
            source,
            imageSent
          }))
        )
      : "";
    return { catalog, media, refs, memeCandidates, prompt: prompt + memePrompt(memeCandidates, indexIds) };
  }
  ticket(record, previous) {
    const body = Buffer.from(JSON.stringify({ record, previous })).toString("base64url");
    return (
      body +
      "." +
      createHmac("sha256", this.secret)
        .update("plan-library.v1:" + body)
        .digest("hex")
    );
  }
  offer(series, item, input, catalog) {
    const img = input.media.find((x) => x.kind === "image" && x.id === item.imageId);
    const thumbVideo = !item.imageId && item.kind === "meme"
      && input.media.find(media => media.kind === "video" && media.id === item.sourceVideoId && media.thumbnailDataUrl);
    const picDataUrl = img?.dataUrl || thumbVideo?.thumbnailDataUrl;
    const owners = new Set(
      catalog
        .filter((row) => !row.deleted && row.kind === "character" && row.aliases?.includes(item.subject))
        .map((row) => row.subject)
    );
    const knownName = catalog.some((row) => !row.deleted && row.kind === "character" && row.subject === item.subject);
    const subject =
      item.kind === "character" && !knownName && owners.size === 1 ? [...owners][0] : item.subject;
    const record = {
      id: randomUUID(),
      series,
      kind: item.kind,
      subject,
      facet: item.facet,
      detail: item.detail,
      source: item.source,
      terms: item.terms,
      ...(item.meme ? { meme: item.meme } : {}),
      aliases: item.aliases || [],
      imageHash: picDataUrl ? hash(picDataUrl) : "",
      imageName: thumbVideo ? (thumbVideo.name || thumbVideo.label) + " 缩略图" : img?.name || img?.label || ""
    };
    const old = catalog.find(
      (x) => x.kind === record.kind && x.subject === record.subject && x.facet === record.facet
    );
    const offer = {
      ticket: this.ticket(record, old?.id || ""),
      subject: record.subject,
      facet: record.facet,
      detail: record.detail,
      ...(record.meme ? { meme: record.meme } : {}),
      kind: record.kind,
      terms: record.terms,
      aliases: record.aliases,
      source: record.source,
      imageId: item.imageId,
      ...(thumbVideo ? { thumbnailMediaId: thumbVideo.id } : {}),
      imageName: record.imageName,
      previous: old?.deleted ? "" : old?.detail || "",
      previousImage: old?.deleted ? "" : old?.imageName || ""
    };
    if (
      item.intent === "remember" &&
      authorTexts(input).some((text) => explicitLibraryRequest(item.source, text))
    ) {
      const result = this.accept(offer.ticket, picDataUrl);
      if (!result.conflict) return { ...offer, saved: true, ticket: undefined };
      return { ...offer, ...result };
    }
    return offer;
  }
  accept(ticket, dataUrl) {
    if (typeof ticket !== "string" || ticket.length > 65536) throw new InputError("资料提议无效");
    const [body, sig, extra] = ticket.split(".");
    const expected = createHmac("sha256", this.secret)
      .update("plan-library.v1:" + body)
      .digest();
    if (
      extra !== undefined ||
      !/^[a-f0-9]{64}$/u.test(sig || "") ||
      !timingSafeEqual(Buffer.from(sig, "hex"), expected)
    )
      throw new InputError("资料提议无效");
    const { record: r, previous } = JSON.parse(Buffer.from(body, "base64url"));
    const pic = r.imageHash ? decodeImage(dataUrl) : null;
    if (pic && hash(dataUrl) !== r.imageHash) throw new InputError("需要保存的图片与提议不一致");
    return this.transaction(() => {
      if (this.revision(r.series, r.id)) return { saved: true };
      const slot = this.slot(r);
      if ((slot?.id || "") !== previous) {
        return {
          conflict: true,
          ticket: this.ticket(r, slot?.id || ""),
          previous: slot?.deleted ? "" : slot?.detail || "",
          previousImage: slot?.deleted ? "" : slot?.imageName || ""
        };
      }
      if (slot && !slot.deleted) {
        if (!r.aliases.length) r.aliases = slot.aliases || [];
        if (!r.imageHash) {
          r.imageHash = slot.imageHash;
          r.imageName = slot.imageName;
        }
        r.alwaysInclude = slot.alwaysInclude;
        if (r.meme) r.meme.status = slot.meme.status;
      }
      if (r.meme) r.memeKey = slot && !slot.deleted ? memeIdentity(slot) : r.id;
      this.addSeries(r.series);
      if (pic) this.db.prepare("INSERT OR IGNORE INTO pictures VALUES(?,?,?)").run(r.imageHash, pic.mime, pic.bytes);
      this.append(r, r.id);
      return { saved: true };
    });
  }
}
