// Series facts are independent of a Run or an open planning conversation.
// A proposed write travels in a signed ticket. Only approved revisions go on disk.
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { memeFields, memePrompt } from "./director-plan-memes.js";
import { InputError, OutputContractError } from "./validation.js";
import { DIRECTOR_PLAN_MEDIA_LIMITS } from "../public/director-plan-state.js";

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
export const librarySuggestionsSchema = {
  type: "array",
  maxItems: 6,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "subject", "facet", "detail", "source", "terms", "aliases", "imageId", "intent", "origin", "scene", "sourceRef"],
    properties: {
      kind: { type: "string", enum: ["character", "setting", "meme"] },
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
    for (const [field, max] of Object.entries({ subject: 80, facet: 80, detail: 700, source: 1500 })) {
      if (typeof x[field] !== "string" || !x[field].trim() || x[field].length > max)
        invalid(field + " 缺失或过长");
    }
    const newVideo = x.kind === "meme" && !authorTexts(turn).length && turn.media.some(media =>
      media.kind === "video" && media.id === x.sourceRef && media.label === x.source && turn.userInput.attachmentIds.includes(media.id));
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
function decodeImage(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxImageDataUrlChars)
    throw new InputError("资料图片过大或缺失");
  const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-zA-Z0-9+/]+=*)$/u.exec(dataUrl);
  if (!match) throw new InputError("资料图片格式无效");
  return { mime: match[1], bytes: Buffer.from(match[2], "base64") };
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
        CREATE TABLE IF NOT EXISTS revisions(seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, series TEXT NOT NULL,
          kind TEXT NOT NULL, subject TEXT NOT NULL, facet TEXT NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS series_slots ON revisions(series, kind, subject, facet, seq);`);
    }
    return this.database;
  }
  seriesNames() {
    return [
      ...new Set([
        DEFAULT_PLAN_SERIES,
        ...this.db
          .prepare("SELECT name FROM series ORDER BY name")
          .all()
          .map((x) => x.name)
      ])
    ];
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
      .map((row) => ({ ...JSON.parse(row.data), seq: row.seq }));
  }
  picture(series, id) {
    return this.db
      .prepare(
        "SELECT p.mime,p.bytes FROM revisions r JOIN pictures p ON p.hash=json_extract(r.data,'$.imageHash') WHERE r.series=? AND r.id=?"
      )
      .get(series, id);
  }
  context(series, input, visual) {
    const catalog = this.current(series);
    const facts = rankedRecords(catalog.filter(row => row.kind !== "meme"), input);
    const memes = catalog.filter(row => row.kind === "meme");
    const relatedMemes = rankedRecords(memes, input, catalog);
    const relatedMemeIds = new Set(relatedMemes.map(row => row.id));
    // The writer can discover a premise from any card. Only load reference pixels for relevant cards.
    const otherMemes = memes.filter(row => !relatedMemeIds.has(row.id));
    const memeCandidates = [];
    const media = [],
      refs = [];
    const sentPictures = new Set(
      input.media.filter((item) => item.kind === "image").map((item) => hash(item.dataUrl))
    );
    const wording = input.userInput?.freeText || input.revisionInstruction || "";
    const textOnly = /(?:只|仅)(?:需|要|用)?(?:改|写|看|调整)?(?:一句|下|一段)?(?:台词|对白|称谓|文字)/u.test(
      wording
    );
    for (const row of [...facts, ...relatedMemes, ...otherMemes]) {
      let imageSent = visual && sentPictures.has(row.imageHash);
      if (
        visual &&
        row.imageHash &&
        (row.kind !== "meme" || relatedMemeIds.has(row.id)) &&
        !imageSent &&
        !textOnly &&
        sentPictures.size < DIRECTOR_PLAN_MEDIA_LIMITS.maxImages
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
      if (row.kind === "meme") memeCandidates.push({ ...ref, meme: row.meme });
      else refs.push(ref);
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
    return { catalog, media, refs, memeCandidates, prompt: prompt + memePrompt(memeCandidates) };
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
    const owners = new Set(
      catalog
        .filter((row) => row.kind === "character" && row.aliases?.includes(item.subject))
        .map((row) => row.subject)
    );
    const knownName = catalog.some((row) => row.kind === "character" && row.subject === item.subject);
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
      imageHash: img ? hash(img.dataUrl) : "",
      imageName: img?.name || img?.label || ""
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
      imageId: item.imageId,
      imageName: record.imageName,
      previous: old?.detail || "",
      previousImage: old?.imageName || ""
    };
    if (
      item.intent === "remember" &&
      authorTexts(input).some((text) => explicitLibraryRequest(item.source, text))
    ) {
      const result = this.accept(offer.ticket, img?.dataUrl);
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
    const db = this.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const slot = db
        .prepare(
          "SELECT id,data FROM revisions WHERE series=? AND kind=? AND subject=? AND facet=? ORDER BY seq DESC LIMIT 1"
        )
        .get(r.series, r.kind, r.subject, r.facet);
      const existing = db.prepare("SELECT id FROM revisions WHERE id=?").get(r.id);
      if (!existing && (slot?.id || "") !== previous) {
        db.exec("ROLLBACK");
        const current = slot && JSON.parse(slot.data);
        return {
          conflict: true,
          ticket: this.ticket(r, slot?.id || ""),
          previous: current?.detail || "",
          previousImage: current?.imageName || ""
        };
      }
      if (!existing) {
        if (slot) {
          const old = JSON.parse(slot.data);
          if (!r.aliases.length) r.aliases = old.aliases || [];
          if (!r.imageHash) {
            r.imageHash = old.imageHash;
            r.imageName = old.imageName;
          }
        }
        this.addSeries(r.series);
        if (pic)
          db.prepare("INSERT OR IGNORE INTO pictures VALUES(?,?,?)").run(r.imageHash, pic.mime, pic.bytes);
        db.prepare("INSERT INTO revisions(id,series,kind,subject,facet,data) VALUES(?,?,?,?,?,?)").run(
          r.id,
          r.series,
          r.kind,
          r.subject,
          r.facet,
          JSON.stringify(r)
        );
      }
      db.exec("COMMIT");
      return { saved: true };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}
