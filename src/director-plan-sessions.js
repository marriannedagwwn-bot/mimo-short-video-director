// 故事规划助手（2026-12-06）服务端会话持久化存储：
// 独立落盘在故事库目录的 SQLite 中，不写浏览器存储，也不进入生产 Run 的 Task Store 或 Artifact。
// 每次规划对话、选题、策划单、成稿（含初稿/精修稿）与采纳关联都在这里自动保存与恢复。
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PLAN_SERIES, planSeries } from "./director-plan-library.js";
import { InputError } from "./validation.js";
import {
  DIRECTOR_PLAN_LIMITS,
  createEmptyDirectorPlanState,
  normalizeDirectorPlanState
} from "../public/director-plan-state.js";
import { normalizeStoryText } from "../public/story-entry.js";

const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{4,80}$/u;
const MEDIA_HASH_PATTERN = /^[a-f0-9]{64}$/u;
const IMAGE_DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+=*)$/u;
const VALID_STATUSES = new Set(["planning", "drafted", "adopted"]);
const MAX_TITLE_CHARS = 80;
const MAX_SNIPPET_CHARS = 160;
const MAX_MESSAGES = 120;
const MAX_LIST_LIMIT = 200;
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

export function computeDirectorPlanStoryDigest(text) {
  const normalized = normalizeStoryText(String(text || ""));
  if (!normalized) return "";
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function truncateText(text, max) {
  const value = String(text || "").replace(/\s+/gu, " ").trim();
  if (!value) return "";
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}

function normalizeId(value) {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (!SESSION_ID_PATTERN.test(clean)) throw new InputError("会话编号格式无效");
  return clean;
}

function normalizeCustomTitle(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new InputError("会话标题必须是字符串");
  return value.replace(/[\u0000-\u001f]/gu, "").trim().slice(0, MAX_TITLE_CHARS);
}

function normalizeDigest(value) {
  const clean = String(value || "").trim().toLowerCase();
  if (!clean) return "";
  if (!MEDIA_HASH_PATTERN.test(clean)) throw new InputError("故事摘要格式无效");
  return clean;
}

function normalizeRunId(value) {
  if (value === undefined || value === null) return "";
  return String(value).replace(/[\u0000-\u001f]/gu, "").trim().slice(0, 120);
}

function normalizeAdoptedTopicRef(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const messageId = String(raw.messageId || "").replace(/[\u0000-\u001f]/gu, "").trim().slice(0, 64);
  const topicId = String(raw.topicId || "").replace(/[\u0000-\u001f]/gu, "").trim().slice(0, 32);
  if (!messageId || !topicId) return null;
  return { messageId, topicId };
}

function normalizeUsageTotal(value) {
  const src = value && typeof value === "object" ? value : {};
  return {
    calls: Math.max(0, Math.floor(Number(src.calls) || 0)),
    promptTokens: Math.max(0, Math.floor(Number(src.promptTokens) || 0)),
    completionTokens: Math.max(0, Math.floor(Number(src.completionTokens) || 0)),
    totalTokens: Math.max(0, Math.floor(Number(src.totalTokens) || 0)),
    estimatedCostCny: Number.isFinite(Number(src.estimatedCostCny)) && Number(src.estimatedCostCny) > 0
      ? Number(src.estimatedCostCny)
      : 0,
    hasCost: Boolean(src.hasCost)
  };
}

function deriveTitle({ customTitle, draft, planState, messages }) {
  if (customTitle) return customTitle;
  const draftTitle = truncateText(draft?.title, MAX_TITLE_CHARS);
  if (draftTitle) return draftTitle;
  const workingTitle = truncateText(planState?.workingTitle, MAX_TITLE_CHARS);
  if (workingTitle) return workingTitle;
  const firstUser = (messages || []).find((m) => m?.role === "user" && String(m.text || "").trim());
  if (firstUser) return truncateText(firstUser.text, 28);
  const premise = truncateText(planState?.premise, 28);
  if (premise) return premise;
  return "未命名规划";
}

function deriveSnippet({ planState, draft, messages }) {
  const premise = truncateText(planState?.premise, MAX_SNIPPET_CHARS);
  if (premise) return premise;
  const firstConfirmed = planState?.confirmed?.[0]?.statement;
  if (firstConfirmed) return truncateText(firstConfirmed, MAX_SNIPPET_CHARS);
  const draftExcerpt = truncateText(draft?.storyText, MAX_SNIPPET_CHARS);
  if (draftExcerpt) return draftExcerpt;
  const lastUser = [...(messages || [])].reverse().find((m) => m?.role === "user" && String(m.text || "").trim());
  if (lastUser) return truncateText(lastUser.text, MAX_SNIPPET_CHARS);
  const firstAgent = (messages || []).find((m) => m?.role === "agent" && String(m.text || "").trim());
  if (firstAgent) return truncateText(firstAgent.text, MAX_SNIPPET_CHARS);
  return "";
}

function countUserTurns(messages) {
  return (messages || []).filter((m) => m?.role === "user").length;
}

function hasPersistableContent(snapshot) {
  const messages = Array.isArray(snapshot?.messages) ? snapshot.messages : [];
  const planState = snapshot?.planState || {};
  const draft = snapshot?.draft || null;
  if (messages.length > 0) return true;
  if (draft && String(draft.storyText || "").trim()) return true;
  if (String(planState.workingTitle || "").trim() || String(planState.premise || "").trim()) return true;
  if (Array.isArray(planState.confirmed) && planState.confirmed.length > 0) return true;
  if (Array.isArray(planState.beatPreview) && planState.beatPreview.length > 0) return true;
  return false;
}

export class DirectorPlanSessionStore {
  constructor(filePath) {
    if (!filePath) throw new Error("DirectorPlanSessionStore 需要提供数据库文件路径");
    mkdirSync(path.dirname(filePath), { recursive: true });
    this.filePath = filePath;
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS plan_media (
        hash TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        bytes BLOB NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS plan_sessions (
        id TEXT PRIMARY KEY,
        series TEXT NOT NULL,
        title TEXT NOT NULL,
        custom_title TEXT NOT NULL DEFAULT '',
        snippet TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'planning',
        turn_count INTEGER NOT NULL DEFAULT 0,
        open_topic_count INTEGER NOT NULL DEFAULT 0,
        has_draft INTEGER NOT NULL DEFAULT 0,
        adopted_run_id TEXT NOT NULL DEFAULT '',
        adopted_story_digest TEXT NOT NULL DEFAULT '',
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS plan_session_media (
        session_id TEXT NOT NULL,
        hash TEXT NOT NULL,
        PRIMARY KEY (session_id, hash),
        FOREIGN KEY (session_id) REFERENCES plan_sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_plan_sessions_series_updated ON plan_sessions(series, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_plan_sessions_updated ON plan_sessions(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_plan_sessions_run ON plan_sessions(adopted_run_id);
      CREATE INDEX IF NOT EXISTS idx_plan_sessions_digest ON plan_sessions(adopted_story_digest);
    `);
  }

  close() {
    try {
      this.db.close();
    } catch {}
  }

  #storeDataUrl(dataUrl, referencedHashes) {
    const match = IMAGE_DATA_URL_PATTERN.exec(String(dataUrl || "").trim());
    if (!match) return null;
    const [, mime, b64] = match;
    const bytes = Buffer.from(b64, "base64");
    if (!bytes.length || bytes.length > MAX_MEDIA_BYTES) return null;
    const hash = createHash("sha256").update(bytes).digest("hex");
    this.db.prepare(
      "INSERT OR IGNORE INTO plan_media(hash, mime, bytes, created_at) VALUES(?, ?, ?, ?)"
    ).run(hash, mime, bytes, new Date().toISOString());
    referencedHashes.add(hash);
    return { hash, mime };
  }

  #readMediaDataUrl(hash) {
    if (!hash || !MEDIA_HASH_PATTERN.test(hash)) return null;
    const row = this.db.prepare("SELECT mime, bytes FROM plan_media WHERE hash = ?").get(hash);
    if (!row) return null;
    const buf = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes);
    return {
      mime: row.mime,
      dataUrl: `data:${row.mime};base64,${buf.toString("base64")}`,
      previewUrl: `/api/director-agent/plan/sessions/media/${hash}`
    };
  }

  #dehydrateMediaAssets(assets, referencedHashes) {
    if (!Array.isArray(assets) || !assets.length) return [];
    const stored = [];
    for (const item of assets.slice(0, 8)) {
      if (!item || typeof item !== "object") continue;
      const id = String(item.id || "").trim().slice(0, 40);
      const kind = item.kind === "video" ? "video" : item.kind === "image" ? "image" : "";
      const label = String(item.label || "").trim().slice(0, 24);
      if (!id || !kind || !label) continue;
      const name = String(item.name || "").trim().slice(0, 120);
      if (kind === "image") {
        let hash = MEDIA_HASH_PATTERN.test(String(item.mediaHash || "")) ? String(item.mediaHash) : "";
        let mime = String(item.mime || "");
        if (item.dataUrl) {
          const saved = this.#storeDataUrl(item.dataUrl, referencedHashes);
          if (saved) {
            hash = saved.hash;
            mime = saved.mime;
          }
        } else if (hash) {
          referencedHashes.add(hash);
        }
        if (!hash) continue;
        stored.push({ id, kind: "image", label, name, mediaHash: hash, mime });
        continue;
      }
      const frames = [];
      for (const frame of (Array.isArray(item.frames) ? item.frames : []).slice(0, 6)) {
        if (!frame || typeof frame !== "object") continue;
        const ts = Number.isFinite(Number(frame.timestamp)) && Number(frame.timestamp) >= 0
          ? Number(Number(frame.timestamp).toFixed(2))
          : 0;
        let hash = MEDIA_HASH_PATTERN.test(String(frame.mediaHash || "")) ? String(frame.mediaHash) : "";
        if (frame.dataUrl) {
          const saved = this.#storeDataUrl(frame.dataUrl, referencedHashes);
          if (saved) hash = saved.hash;
        } else if (hash) {
          referencedHashes.add(hash);
        }
        if (hash) frames.push({ timestamp: ts, mediaHash: hash });
      }
      let thumbnailHash = MEDIA_HASH_PATTERN.test(String(item.thumbnailHash || "")) ? String(item.thumbnailHash) : "";
      if (item.thumbnailDataUrl) {
        const saved = this.#storeDataUrl(item.thumbnailDataUrl, referencedHashes);
        if (saved) thumbnailHash = saved.hash;
      } else if (thumbnailHash) {
        referencedHashes.add(thumbnailHash);
      }
      if (!frames.length && !thumbnailHash) continue;
      const durationSeconds = Number.isFinite(Number(item.durationSeconds)) && Number(item.durationSeconds) > 0
        ? Number(Number(item.durationSeconds).toFixed(2))
        : null;
      stored.push({
        id,
        kind: "video",
        label,
        name,
        ...(durationSeconds !== null ? { durationSeconds } : {}),
        ...(thumbnailHash ? { thumbnailHash } : {}),
        frames
      });
    }
    return stored;
  }

  #hydrateMediaAssets(storedAssets) {
    if (!Array.isArray(storedAssets) || !storedAssets.length) return [];
    const hydrated = [];
    for (const item of storedAssets) {
      if (!item || typeof item !== "object") continue;
      if (item.kind === "image") {
        const media = this.#readMediaDataUrl(item.mediaHash);
        if (!media) continue;
        hydrated.push({
          id: item.id,
          kind: "image",
          label: item.label,
          name: item.name || "",
          mediaHash: item.mediaHash,
          dataUrl: media.dataUrl,
          previewUrl: media.previewUrl
        });
      } else if (item.kind === "video") {
        const frames = [];
        for (const frame of item.frames || []) {
          const media = this.#readMediaDataUrl(frame.mediaHash);
          if (media) frames.push({ timestamp: frame.timestamp ?? 0, dataUrl: media.dataUrl, mediaHash: frame.mediaHash });
        }
        const thumb = item.thumbnailHash ? this.#readMediaDataUrl(item.thumbnailHash) : null;
        if (!frames.length && !thumb) continue;
        hydrated.push({
          id: item.id,
          kind: "video",
          label: item.label,
          name: item.name || "",
          ...(item.durationSeconds ? { durationSeconds: item.durationSeconds } : {}),
          frames,
          ...(thumb ? { thumbnailDataUrl: thumb.dataUrl, previewUrl: thumb.previewUrl, thumbnailHash: item.thumbnailHash } : {})
        });
      }
    }
    return hydrated;
  }

  #syncSessionMediaLinks(sessionId, referencedHashes) {
    this.db.prepare("DELETE FROM plan_session_media WHERE session_id = ?").run(sessionId);
    const insert = this.db.prepare("INSERT OR IGNORE INTO plan_session_media(session_id, hash) VALUES(?, ?)");
    for (const hash of referencedHashes) {
      insert.run(sessionId, hash);
    }
  }

  #pruneUnusedMedia() {
    this.db.prepare(`
      DELETE FROM plan_media
      WHERE hash NOT IN (SELECT DISTINCT hash FROM plan_session_media)
    `).run();
  }

  #rowToSummary(row, { matchedId = "" } = {}) {
    return {
      id: row.id,
      series: row.series,
      title: row.title,
      customTitle: row.custom_title || "",
      snippet: row.snippet || "",
      status: row.status,
      turnCount: Number(row.turn_count) || 0,
      openTopicCount: Number(row.open_topic_count) || 0,
      hasDraft: Boolean(row.has_draft),
      adoptedRunId: row.adopted_run_id || "",
      adoptedStoryDigest: row.adopted_story_digest || "",
      isCurrentStory: Boolean(matchedId && row.id === matchedId),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  #findCurrentStoryMatch({ runId = "", storyDigest = "" } = {}) {
    const cleanRunId = normalizeRunId(runId);
    const cleanDigest = storyDigest ? normalizeDigest(storyDigest) : "";
    if (cleanRunId) {
      const byRun = this.db.prepare(`
        SELECT id, series FROM plan_sessions
        WHERE adopted_run_id = ?
        ORDER BY updated_at DESC LIMIT 1
      `).get(cleanRunId);
      if (byRun) return { id: byRun.id, series: byRun.series, matchedBy: "runId" };
    }
    if (cleanDigest) {
      const byDigest = this.db.prepare(`
        SELECT id, series FROM plan_sessions
        WHERE adopted_story_digest = ?
        ORDER BY updated_at DESC LIMIT 1
      `).get(cleanDigest);
      if (byDigest) return { id: byDigest.id, series: byDigest.series, matchedBy: "storyDigest" };
    }
    return null;
  }

  list({ series = DEFAULT_PLAN_SERIES, allSeries = false, q = "", runId = "", storyDigest = "", limit = 80 } = {}) {
    const normalizedSeries = allSeries ? "" : planSeries(series || DEFAULT_PLAN_SERIES);
    const search = String(q || "").trim().toLowerCase();
    const boundedLimit = Math.min(MAX_LIST_LIMIT, Math.max(1, Math.floor(Number(limit) || 80)));
    const match = this.#findCurrentStoryMatch({ runId, storyDigest });

    const where = [];
    const params = [];
    if (!allSeries && normalizedSeries) {
      where.push("series = ?");
      params.push(normalizedSeries);
    }
    if (search) {
      where.push("(LOWER(title) LIKE ? OR LOWER(snippet) LIKE ? OR LOWER(series) LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const rows = this.db.prepare(`
      SELECT id, series, title, custom_title, snippet, status, turn_count, open_topic_count,
             has_draft, adopted_run_id, adopted_story_digest, created_at, updated_at
      FROM plan_sessions
      ${whereSql}
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(...params, boundedLimit);

    const totalAll = Number(this.db.prepare("SELECT COUNT(*) AS c FROM plan_sessions").get()?.c || 0);
    const totalInSeries = normalizedSeries
      ? Number(this.db.prepare("SELECT COUNT(*) AS c FROM plan_sessions WHERE series = ?").get(normalizedSeries)?.c || 0)
      : totalAll;

    return {
      sessions: rows.map((row) => this.#rowToSummary(row, { matchedId: match?.id || "" })),
      totalAll,
      totalInSeries,
      matchedSessionId: match?.id || "",
      matchedSessionSeries: match?.series || "",
      matchedBy: match?.matchedBy || ""
    };
  }

  get(id) {
    const cleanId = normalizeId(id);
    if (!cleanId) throw new InputError("缺少会话编号");
    const row = this.db.prepare("SELECT * FROM plan_sessions WHERE id = ?").get(cleanId);
    if (!row) return null;
    let parsed;
    try {
      parsed = JSON.parse(row.snapshot_json);
    } catch {
      parsed = {};
    }
    const mediaAssets = this.#hydrateMediaAssets(parsed.mediaAssets);
    const adoptedTopicRef = normalizeAdoptedTopicRef(parsed.adoptedTopicRef);
    const snapshot = {
      sequence: Math.max(0, Math.floor(Number(parsed.sequence) || 0)),
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      planState: parsed.planState || createEmptyDirectorPlanState(),
      draft: parsed.draft || null,
      draftVersion: parsed.draftVersion === "initial" ? "initial" : "polished",
      finalReviewEnabled: Boolean(parsed.finalReviewEnabled),
      viewMode: parsed.viewMode === "draft" && parsed.draft ? "draft" : "plan",
      activeQuestions: parsed.activeQuestions || null,
      usageTotal: normalizeUsageTotal(parsed.usageTotal),
      mediaAssets,
      imageSeq: Math.max(0, Math.floor(Number(parsed.imageSeq) || 0)),
      videoSeq: Math.max(0, Math.floor(Number(parsed.videoSeq) || 0)),
      ...(adoptedTopicRef ? { adoptedTopicRef } : {})
    };
    return {
      session: this.#rowToSummary(row),
      snapshot
    };
  }

  save(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new InputError("保存规划会话需要提供对象数据");
    }
    const rawSnapshot = input.snapshot;
    if (!rawSnapshot || typeof rawSnapshot !== "object" || Array.isArray(rawSnapshot)) {
      throw new InputError("缺少规划快照 snapshot");
    }
    if (!hasPersistableContent(rawSnapshot)) {
      throw new InputError("空白规划无需保存");
    }

    const id = normalizeId(input.id) || `plan-${randomUUID().replace(/-/gu, "").slice(0, 16)}`;
    const existing = this.db.prepare("SELECT * FROM plan_sessions WHERE id = ?").get(id);
    const series = planSeries(input.series || existing?.series || DEFAULT_PLAN_SERIES);

    let normalizedPlanState;
    try {
      normalizedPlanState = normalizeDirectorPlanState(rawSnapshot.planState);
    } catch {
      normalizedPlanState = createEmptyDirectorPlanState();
    }

    const messages = Array.isArray(rawSnapshot.messages)
      ? rawSnapshot.messages.slice(-MAX_MESSAGES)
      : [];
    const draft = rawSnapshot.draft && typeof rawSnapshot.draft === "object" ? rawSnapshot.draft : null;
    const hasDraft = Boolean(draft && String(draft.storyText || "").trim());

    const customTitle = input.customTitle !== undefined
      ? normalizeCustomTitle(input.customTitle)
      : (existing?.custom_title || "");

    const adoptedRunId = input.adoptedRunId !== undefined
      ? normalizeRunId(input.adoptedRunId)
      : (existing?.adopted_run_id || "");
    const adoptedStoryDigest = input.adoptedStoryText !== undefined
      ? computeDirectorPlanStoryDigest(input.adoptedStoryText)
      : input.adoptedStoryDigest !== undefined
        ? normalizeDigest(input.adoptedStoryDigest)
        : (existing?.adopted_story_digest || "");

    let status;
    if (input.status && VALID_STATUSES.has(input.status)) {
      status = input.status;
    } else if (existing?.status === "adopted" || adoptedRunId || adoptedStoryDigest) {
      status = "adopted";
    } else if (hasDraft) {
      status = "drafted";
    } else {
      status = "planning";
    }

    const title = deriveTitle({ customTitle, draft, planState: normalizedPlanState, messages });
    const snippet = deriveSnippet({ planState: normalizedPlanState, draft, messages });
    const turnCount = countUserTurns(messages);
    const openTopicCount = Array.isArray(normalizedPlanState.openTopics) ? normalizedPlanState.openTopics.length : 0;

    const referencedHashes = new Set();
    const storedMediaAssets = this.#dehydrateMediaAssets(rawSnapshot.mediaAssets, referencedHashes);

    const adoptedTopicRef = normalizeAdoptedTopicRef(rawSnapshot.adoptedTopicRef);

    const storedSnapshot = {
      sequence: Math.max(0, Math.floor(Number(rawSnapshot.sequence) || messages.length)),
      messages,
      planState: normalizedPlanState,
      draft,
      draftVersion: rawSnapshot.draftVersion === "initial" ? "initial" : "polished",
      finalReviewEnabled: Boolean(rawSnapshot.finalReviewEnabled),
      viewMode: rawSnapshot.viewMode === "draft" && hasDraft ? "draft" : "plan",
      activeQuestions: rawSnapshot.activeQuestions || null,
      usageTotal: normalizeUsageTotal(rawSnapshot.usageTotal),
      mediaAssets: storedMediaAssets,
      imageSeq: Math.max(0, Math.floor(Number(rawSnapshot.imageSeq) || 0)),
      videoSeq: Math.max(0, Math.floor(Number(rawSnapshot.videoSeq) || 0)),
      ...(adoptedTopicRef ? { adoptedTopicRef } : {})
    };

    const now = new Date().toISOString();
    const createdAt = existing?.created_at || now;
    const snapshotJson = JSON.stringify(storedSnapshot);

    this.db.exec("BEGIN");
    try {
      this.db.prepare(`
        INSERT INTO plan_sessions(
          id, series, title, custom_title, snippet, status, turn_count, open_topic_count,
          has_draft, adopted_run_id, adopted_story_digest, snapshot_json, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          series = excluded.series,
          title = excluded.title,
          custom_title = excluded.custom_title,
          snippet = excluded.snippet,
          status = excluded.status,
          turn_count = excluded.turn_count,
          open_topic_count = excluded.open_topic_count,
          has_draft = excluded.has_draft,
          adopted_run_id = excluded.adopted_run_id,
          adopted_story_digest = excluded.adopted_story_digest,
          snapshot_json = excluded.snapshot_json,
          updated_at = excluded.updated_at
      `).run(
        id, series, title, customTitle, snippet, status, turnCount, openTopicCount,
        hasDraft ? 1 : 0, adoptedRunId, adoptedStoryDigest, snapshotJson, createdAt, now
      );
      this.#syncSessionMediaLinks(id, referencedHashes);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    const savedRow = this.db.prepare("SELECT * FROM plan_sessions WHERE id = ?").get(id);
    return { session: this.#rowToSummary(savedRow) };
  }

  patch(id, updates = {}) {
    const cleanId = normalizeId(id);
    if (!cleanId) throw new InputError("缺少会话编号");
    if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
      throw new InputError("更新参数必须是对象");
    }
    const existing = this.db.prepare("SELECT * FROM plan_sessions WHERE id = ?").get(cleanId);
    if (!existing) return null;

    let parsed = {};
    try { parsed = JSON.parse(existing.snapshot_json); } catch {}

    const series = updates.series !== undefined ? planSeries(updates.series) : existing.series;
    const customTitle = updates.customTitle !== undefined
      ? normalizeCustomTitle(updates.customTitle)
      : (existing.custom_title || "");
    const adoptedRunId = updates.adoptedRunId !== undefined
      ? normalizeRunId(updates.adoptedRunId)
      : (existing.adopted_run_id || "");
    const adoptedStoryDigest = updates.adoptedStoryText !== undefined
      ? computeDirectorPlanStoryDigest(updates.adoptedStoryText)
      : updates.adoptedStoryDigest !== undefined
        ? normalizeDigest(updates.adoptedStoryDigest)
        : (existing.adopted_story_digest || "");

    let status = existing.status;
    if (updates.status !== undefined) {
      if (!VALID_STATUSES.has(updates.status)) throw new InputError("无效的规划状态");
      status = updates.status;
    } else if (adoptedRunId || adoptedStoryDigest) {
      status = "adopted";
    }

    const title = deriveTitle({
      customTitle,
      draft: parsed.draft,
      planState: parsed.planState,
      messages: parsed.messages
    });
    const now = new Date().toISOString();

    this.db.prepare(`
      UPDATE plan_sessions
      SET series = ?, title = ?, custom_title = ?, status = ?, adopted_run_id = ?, adopted_story_digest = ?, updated_at = ?
      WHERE id = ?
    `).run(series, title, customTitle, status, adoptedRunId, adoptedStoryDigest, now, cleanId);

    const row = this.db.prepare("SELECT * FROM plan_sessions WHERE id = ?").get(cleanId);
    return { session: this.#rowToSummary(row) };
  }

  clone(id, { titleSuffix = "（修订版）" } = {}) {
    const cleanId = normalizeId(id);
    if (!cleanId) throw new InputError("缺少会话编号");
    const existing = this.db.prepare("SELECT * FROM plan_sessions WHERE id = ?").get(cleanId);
    if (!existing) return null;

    const newId = `plan-${randomUUID().replace(/-/gu, "").slice(0, 16)}`;
    const baseTitle = String(existing.title || "未命名规划").replace(/（修订版\d*）$/u, "").trim() || "未命名规划";
    const suffix = String(titleSuffix || "（修订版）").slice(0, 20);
    const customTitle = `${baseTitle.slice(0, Math.max(1, MAX_TITLE_CHARS - suffix.length))}${suffix}`;
    const status = existing.has_draft ? "drafted" : "planning";
    const now = new Date().toISOString();

    const mediaHashes = this.db.prepare("SELECT hash FROM plan_session_media WHERE session_id = ?")
      .all(cleanId)
      .map((r) => r.hash);

    this.db.exec("BEGIN");
    try {
      this.db.prepare(`
        INSERT INTO plan_sessions(
          id, series, title, custom_title, snippet, status, turn_count, open_topic_count,
          has_draft, adopted_run_id, adopted_story_digest, snapshot_json, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?)
      `).run(
        newId,
        existing.series,
        customTitle,
        customTitle,
        existing.snippet,
        status,
        existing.turn_count,
        existing.open_topic_count,
        existing.has_draft,
        existing.snapshot_json,
        now,
        now
      );
      const insertMedia = this.db.prepare("INSERT OR IGNORE INTO plan_session_media(session_id, hash) VALUES(?, ?)");
      for (const hash of mediaHashes) insertMedia.run(newId, hash);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    return this.get(newId);
  }

  delete(id) {
    const cleanId = normalizeId(id);
    if (!cleanId) throw new InputError("缺少会话编号");
    const existing = this.db.prepare("SELECT id FROM plan_sessions WHERE id = ?").get(cleanId);
    if (!existing) return { deleted: false, id: cleanId };

    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM plan_sessions WHERE id = ?").run(cleanId);
      this.#pruneUnusedMedia();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return { deleted: true, id: cleanId };
  }

  media(hash) {
    const clean = String(hash || "").trim().toLowerCase();
    if (!MEDIA_HASH_PATTERN.test(clean)) return null;
    const row = this.db.prepare("SELECT mime, bytes FROM plan_media WHERE hash = ?").get(clean);
    if (!row) return null;
    return {
      mime: row.mime,
      bytes: Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes)
    };
  }
}

export { DIRECTOR_PLAN_LIMITS };
