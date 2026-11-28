import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startStaticServer(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-static-range-"));
  const reservation = http.createServer();
  const port = await listen(reservation);
  await new Promise((resolve) => reservation.close(resolve));
  const child = spawn(process.execPath, ["--use-env-proxy", "server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      MIMO_BASE_URL: "",
      MIMO_API_KEY: "",
      QWEN_BASE_URL: "",
      QWEN_API_KEY: "",
      DEFAULT_LLM_PROVIDER: "",
      DEEPSEEK_API_KEY: "",
      CLAUDE_API_KEY: "",
      GEMINI_API_KEY: "",
      VERTEX_PROJECT_ID: "",
      GOOGLE_CLOUD_PROJECT: "",
      GCLOUD_PROJECT: "",
      VERTEX_ACCESS_TOKEN: "",
      VERTEX_SERVICE_ACCOUNT_KEY_FILE: "",
      GOOGLE_APPLICATION_CREDENTIALS: "",
      VERTEX_USE_GCLOUD_AUTH: "",
      VEO_VIDEO_ENDPOINT: "",
      VEO_VIDEO_RESOLUTION: "",
      JIMENG_API_KEY: "",
      MINIMAX_API_KEY: "",
      LOCAL_H3_COMFYUI_URL: "",
      SEEDANCE_API_KEY: "",
      KLING_API_KEY: "",
      KLING_ACCESS_KEY: "",
      KLING_SECRET_KEY: "",
      WORKFLOW_PRODUCTION_STATE_DIR: path.join(root, "state"),
      FULL_STORY_MODEL_OUTPUT_LOG_DIR: path.join(root, "logs/story"),
      ANIMATION_PLAN_MODEL_OUTPUT_LOG_DIR: path.join(root, "logs/plan"),
      STAGE_MODEL_OUTPUT_LOG_DIR: path.join(root, "logs/stages"),
      PARTIAL_REPAIR_DEBUG_DIR: path.join(root, "logs/repair")
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk; });
  child.stderr.on("data", (chunk) => { logs += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error(logs);
    try {
      if ((await fetch(base)).ok) break;
    } catch {}
    await pause(50);
    if (i === 99) throw new Error(`Server startup timed out: ${logs}`);
  }
  t.after(async () => {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  return base;
}

test("静态视频与媒体支持 HTTP Range (206)、HEAD 与 Content-Length，缺失媒体返回 404 而非 index.html", async (t) => {
  const base = await startStaticServer(t);
  const subName = `__test_range_${randomUUID()}`;
  const mediaDir = path.resolve(import.meta.dirname, "..", "public", "generated-videos", subName);
  await fs.mkdir(mediaDir, { recursive: true });
  t.after(() => fs.rm(mediaDir, { recursive: true, force: true }));

  const sampleBytes = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_");
  const fileName = "clip.mp4";
  await fs.writeFile(path.join(mediaDir, fileName), sampleBytes);
  const videoUrl = `${base}/generated-videos/${subName}/${fileName}`;

  const getFull = await fetch(videoUrl);
  assert.equal(getFull.status, 200);
  assert.equal(getFull.headers.get("content-type"), "video/mp4");
  assert.equal(getFull.headers.get("accept-ranges"), "bytes");
  assert.equal(getFull.headers.get("content-length"), String(sampleBytes.length));
  assert.deepEqual(Buffer.from(await getFull.arrayBuffer()), sampleBytes);

  const head = await fetch(videoUrl, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "video/mp4");
  assert.equal(head.headers.get("accept-ranges"), "bytes");
  assert.equal(head.headers.get("content-length"), String(sampleBytes.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);

  for (const [header, start, end] of [
    ["bytes=0-1", 0, 1],
    ["bytes=10-", 10, sampleBytes.length - 1],
    ["bytes=-16", sampleBytes.length - 16, sampleBytes.length - 1],
    ["bytes=12-9999", 12, sampleBytes.length - 1]
  ]) {
    const partial = await fetch(videoUrl, { headers: { Range: header } });
    assert.equal(partial.status, 206, header);
    assert.equal(partial.headers.get("accept-ranges"), "bytes");
    assert.equal(partial.headers.get("content-range"), `bytes ${start}-${end}/${sampleBytes.length}`);
    assert.equal(partial.headers.get("content-length"), String(end - start + 1));
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), sampleBytes.subarray(start, end + 1));
  }

  for (const badRange of ["bytes=9999-10000", "bytes=5-2", "bytes=-0", "bytes=1-2,3-4"]) {
    const res = await fetch(videoUrl, { headers: { Range: badRange } });
    assert.equal(res.status, 416, badRange);
    assert.equal(res.headers.get("content-range"), `bytes */${sampleBytes.length}`);
  }

  const missingVideo = await fetch(`${base}/generated-videos/${subName}/does-not-exist.mp4`);
  assert.equal(missingVideo.status, 404);
  assert.match(missingVideo.headers.get("content-type") || "", /application\/json/);

  const spaRoute = await fetch(`${base}/story/V4`);
  assert.equal(spaRoute.status, 200);
  assert.match(spaRoute.headers.get("content-type") || "", /text\/html/);
});
