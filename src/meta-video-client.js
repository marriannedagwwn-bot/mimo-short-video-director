import { homedir } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";

const port = Number(process.env.MUSE_LOCAL_PORT || 4197);
export const META_VIDEO_ENDPOINT = Number.isInteger(port) && port > 0 && port <= 65535 ? `http://127.0.0.1:${port}` : "";
export const META_VIDEO_KEY_FILE = path.join(homedir(), "Library", "Application Support", "MuseLocalVideo", "local-api-key");

export async function metaVideoClient() {
  if (!META_VIDEO_ENDPOINT) throw new Error("MUSE_LOCAL_PORT 必须是有效本机端口。");
  let key;
  try {
    key = (await readFile(META_VIDEO_KEY_FILE, "utf8")).trim();
  } catch {
    throw new Error("找不到本地接口密钥，请先启动 Mac 上的「启动 Muse 接口.command」。");
  }
  return async (route, payload) => {
    let response;
    try {
      response = await fetch(META_VIDEO_ENDPOINT + route, {
        method: payload ? "POST" : "GET",
        headers: { authorization: "Bearer " + key, ...(payload && { "content-type": "application/json" }) },
        body: payload && JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(route.endsWith("/video") ? 120000 : payload ? 60000 : 4000)
      });
    } catch (cause) {
      throw new Error("无法连接 Meta AI 本地接口，请检查 Mac 上的「启动 Muse 接口.command」。", { cause });
    }
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw new Error(failure.error || `Meta AI 本地接口返回 HTTP ${response.status}`);
    }
    return response;
  };
}

export async function metaVideoStatus() {
  const api = await metaVideoClient();
  const info = await (await api("/status")).json();
  if (info.service !== "muse-local-video" || info.mode !== "selected_tab") throw new Error("请启动使用选定 Chrome 标签页的 Meta AI 本地接口。");
  if (info.active) throw new Error("Meta AI 标签页已有视频任务，请等它完成。");
  if (info.browser !== "ready") throw new Error(info.browser === "draft_present" ? "Meta AI 输入框已有草稿，请先处理草稿。" : "请在已登录、可以发消息的 Meta AI 标签页点击 M 扩展并保持页面打开。");
  if (!info.referenceUpload) throw new Error("请刷新 Meta AI 标签页并重新连接 M 扩展，以启用参考素材上传。");
  return api;
}
