// Each browser plan holds a random capability. Only server-owned Google resource names
// are resolved from its attachment references. Operations on the same plan serialize
// so removing a file cannot interrupt a generation or race an in-flight upload.
import { isGemini4Model } from "../public/gemini-models.js";
import { DIRECTOR_PLAN_MEDIA_LIMITS } from "../public/director-plan-state.js";
import { InputError } from "./validation.js";
import { ProductionStateError } from "./production-lineage.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const FILE_LIFETIME_MS = 48 * 3600_000;
const CACHE_TTL_SECONDS = 1800;

function validateKey(value) {
  if (typeof value !== "string" || !UUID.test(value)) throw new InputError("故事规划视频引用无效");
}

export class DirectorPlanGeminiSessions {
  constructor(client) {
    this.client = client;
    this.sessions = new Map();
  }

  async use(key, action) {
    validateKey(key);
    let session = this.sessions.get(key);
    if (!session) {
      session = new PlanSession(this.client);
      this.sessions.set(key, session);
    }
    const previous = session.pending;
    let unlock;
    const current = new Promise(resolve => { unlock = resolve; });
    session.pending = current;
    await previous;
    try {
      await session.pruneExpired();
      return await action(session);
    } finally {
      if (session.pending === current) {
        session.pending = null;
        if (!session.files.size) this.sessions.delete(key);
      }
      unlock();
    }
  }

  sweep() {
    for (const [key, session] of this.sessions) {
      if (!session.pending && [...session.files.values()].some(file => file.expires <= Date.now())) {
        void this.use(key, () => {}).catch(() => {});
      }
    }
  }
}

class PlanSession {
  constructor(client) {
    this.client = client;
    this.files = new Map();
    this.cache = null;
    this.pending = null;
  }

  async upload(ref, spec) {
    validateKey(ref);
    if (this.files.has(ref)) return;
    if (this.files.size >= DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos) throw new InputError("本次规划的视频数量已达上限");
    if (!this.client) throw new InputError("Gemini 尚未配置");
    const uploaded = await this.client.uploadFile(spec);
    try {
      const file = await this.client.waitForFileActive(uploaded);
      this.files.set(ref, { ...file, expires: Date.parse(uploaded.expirationTime) || Date.now() + FILE_LIFETIME_MS });
    } catch (error) {
      await this.client.deleteFile(uploaded.name).catch(() => {});
      throw error;
    }
  }

  resolve(body) {
    const originals = new Map();
    const missing = [];
    const media = body.media.map(item => {
      if (item?.kind !== "video" || !Object.hasOwn(item, "videoRef")) return item;
      const { videoRef, ...info } = item;
      validateKey(videoRef);
      const file = this.files.get(videoRef);
      if (file) originals.set(info.id, { fileUri: file.uri, mimeType: file.mimeType });
      else missing.push(videoRef);
      return info;
    });
    if (missing.length) throw new ProductionStateError("视频引用已过期，请重新连接原视频", {
      httpStatus: 409, code: "STORY_PLANNER_VIDEO_REF_EXPIRED", details: missing
    });
    return { body: { ...body, media }, originals };
  }

  async context(model, systemPrompt, videos) {
    // Gemini 4 reuses identical prefixes implicitly. cachedContents.create is unsupported.
    if (isGemini4Model(model)) {
      if (this.cache) await this.clearCache();
      return "";
    }
    const key = JSON.stringify([model, systemPrompt, videos]);
    if (this.cache?.key === key && this.cache.expires > Date.now() + 15_000) return this.cache.name;
    await this.clearCache();
    try {
      const cache = await this.client.createCachedContent({ model, systemPrompt, videos, ttlSeconds: CACHE_TTL_SECONDS });
      this.cache = { key, name: cache.name, expires: Date.parse(cache.expireTime) || Date.now() + CACHE_TTL_SECONDS * 1000 };
    } catch (error) {
      // Models and short clips which cannot use explicit caching can still use the uploaded file.
      if (![400, 404, 501].includes(error.status) ||
          !/too (?:small|short|few)|minimum.*token|not (?:supported|available)|does not support|not implemented/i.test(error.raw || "")) throw error;
      this.cache = { key, name: "", expires: Infinity };
    }
    return this.cache.name;
  }

  async clearCache() {
    const cache = this.cache;
    this.cache = null;
    if (cache?.name) await this.client.deleteCachedContent(cache.name).catch(() => {});
  }

  async release(ref) {
    if (ref !== undefined) validateKey(ref);
    const refs = ref === undefined ? [...this.files.keys()] : [ref];
    for (const id of refs) {
      const file = this.files.get(id);
      if (!file) continue;
      await this.clearCache();
      this.files.delete(id);
      await this.client.deleteFile(file.name).catch(() => {});
    }
  }

  async pruneExpired() {
    for (const [ref, file] of this.files) {
      if (file.expires <= Date.now()) await this.release(ref);
    }
  }
}
