import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { lineageRef } from "../src/production-lineage.js";
import { ProductionStateStore } from "../src/production-state-store.js";
import { ProductionRunCoordinator } from "../src/production-run-coordinator.js";
import { STORYBOARD_PLAN_VERSION } from "../public/storyboard-plan.js";
import { DurableTaskStore } from "../src/durable-task-store.js";

const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));
const sha = (s) => createHash("sha256").update(s).digest("hex");

test("端口被占用（EADDRINUSE）时重复启动的 server.js 在对账前即退出，不把在跑任务误标为 TASK_INTERRUPTED；正常重启时孤立 2 字节续接任务可唯一继承上一轮即梦回执，而全新提交无回执任务绝不串回旧回执", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "startup-port-dreamina-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const prodDir = path.join(root, "production");
  const coordinator = new ProductionRunCoordinator();
  const productionStore = new ProductionStateStore({
    rootDir: prodDir,
    coordinator,
    gitCommit: "test-commit",
    buildId: "test-build"
  });
  const taskStore = new DurableTaskStore({ rootDir: prodDir });

  const run = await productionStore.createRun({ projectId: "project-a02-guard" });
  const planCommitted = await productionStore.commitArtifact({
    projectId: run.projectId,
    runId: run.runId,
    artifactId: "animationPlan:V1",
    artifactType: "animationPlan",
    content: {
      promptSchemaVersion: STORYBOARD_PLAN_VERSION,
      productionStrategy: { targetAspectRatio: "16:9" },
      shotPlan: [
        { shotId: "A02", durationSeconds: 8, beats: [] },
        { shotId: "A03", durationSeconds: 8, beats: [] }
      ]
    },
    createMediaNamespace: true,
    dependencies: [],
    expectedCurrentRevision: null,
    requestId: "request-plan-1"
  });
  const planRef = lineageRef(planCommitted.lineage);
  const receiptA02 = {
    provider: "Dreamina",
    submitId: "7a207b9a-321b-4b08-9e7b-2b93b84ad625",
    model: "dreamina_seedance_46_flash",
    resolution: "720p",
    historyId: "56270098528012"
  };
  const receiptA03Old = {
    provider: "Dreamina",
    submitId: "old-a03-submit-id",
    model: "dreamina_seedance_46_flash",
    resolution: "720p",
    historyId: "56270000000001"
  };

  let tick = Date.parse("2026-12-20T21:48:10.000Z");
  const timedStore = new DurableTaskStore({
    rootDir: prodDir,
    now: () => new Date((tick += 1000))
  });
  let index = await timedStore.readIndex(run.projectId, run.runId);
  timedStore.createTaskUnlocked(index, {
    taskId: "task-live-a02",
    requestId: "request-live-a02",
    kind: "shotVideo",
    status: "running",
    pool: "media",
    operationKey: sha("op-live-a02"),
    requestBytes: 10457703,
    targetArtifactIds: ["shotVideo:V1:A02"],
    targetExpectedRevisions: { "shotVideo:V1:A02": null },
    frozenDependencies: [planRef],
    modelSnapshot: { shotVideo: { provider: "Dreamina", model: "dreamina_seedance_46_flash", resolution: "720p" } },
    progress: {
      progressStage: "generating",
      remoteTaskId: receiptA02.submitId,
      dreaminaReceipt: receiptA02,
      dreaminaReceipts: [receiptA02]
    }
  });
  await timedStore.writeIndexUnlocked(index);

  // 1) 模拟残留 node --watch 撞上已占用的端口：必须先因 EADDRINUSE 退出，绝不触碰在跑任务
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, resolve));
  const occupiedPort = blocker.address().port;
  t.after(() => new Promise((resolve) => blocker.close(() => resolve())));

  const baseEnv = {
    PATH: process.env.PATH,
    NODE_ENV: "test",
    PORT: String(occupiedPort),
    WORKFLOW_PRODUCTION_STATE_DIR: prodDir,
    DREAMINA_AUTH_DIR: path.join(root, "dreamina-auth"),
    LIBTV_AUTH_DIR: path.join(root, "libtv-auth"),
    DREAMINA_CLI_BIN: path.join(root, "no-dreamina-cli"),
    WORKFLOW_GROUNDING_KEY: randomBytes(32).toString("hex"),
    WORKFLOW_CHARACTER_BOUNDARY_KEY: randomBytes(32).toString("hex")
  };

  let dupLogs = "";
  const dup = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: baseEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });
  dup.stdout.on("data", (d) => { dupLogs += d.toString(); });
  dup.stderr.on("data", (d) => { dupLogs += d.toString(); });
  const dupExit = await new Promise((resolve) => dup.once("exit", resolve));
  assert.notEqual(dupExit, 0, dupLogs);
  assert.match(dupLogs, /EADDRINUSE/u);

  const afterDupIndex = await taskStore.readIndex(run.projectId, run.runId);
  assert.equal(
    afterDupIndex.tasks["task-live-a02"].status,
    "running",
    "Duplicate server failing EADDRINUSE must NOT flip running task to TASK_INTERRUPTED"
  );
  assert.equal(Object.keys(afterDupIndex.tasks).length, 1);

  // 2) 回放 run-d979 孤立 2 字节空 progress 续接任务现场 + A03 新用户提交无回执合法反例
  index = await timedStore.readIndex(run.projectId, run.runId);
  timedStore.updateTaskUnlocked(index, "task-live-a02", {
    status: "interrupted",
    phase: "interrupted",
    error: { code: "TASK_INTERRUPTED", category: "control-plane", message: "服务进程已重启" }
  });
  delete index.claims["shotVideo:V1:A02"];
  // 模拟旧版未写入 initialProgress 即中断的 2 字节自动续接孤儿任务
  timedStore.createTaskUnlocked(index, {
    taskId: "task-orphan-resume-a02",
    requestId: "request-orphan-resume-a02",
    kind: "shotVideo",
    status: "running",
    pool: "media",
    operationKey: sha("op-orphan-a02"),
    requestBytes: 2,
    targetArtifactIds: ["shotVideo:V1:A02"],
    targetExpectedRevisions: { "shotVideo:V1:A02": null },
    frozenDependencies: [planRef],
    modelSnapshot: { shotVideo: { provider: "Dreamina", model: "dreamina_seedance_46_flash", resolution: "720p" } },
    progress: {}
  });
  // A03 反例：旧任务有回执，但随后用户发起了 >2 字节的全新生成并在拿到回执前中断——绝不能串回旧回执
  timedStore.createTaskUnlocked(index, {
    taskId: "task-old-a03",
    requestId: "request-old-a03",
    kind: "shotVideo",
    status: "interrupted",
    pool: "media",
    operationKey: sha("op-old-a03"),
    requestBytes: 8192,
    targetArtifactIds: ["shotVideo:V1:A03"],
    targetExpectedRevisions: { "shotVideo:V1:A03": null },
    frozenDependencies: [planRef],
    modelSnapshot: { shotVideo: { provider: "Dreamina", model: "dreamina_seedance_46_flash", resolution: "720p" } },
    progress: { dreaminaReceipt: receiptA03Old, dreaminaReceipts: [receiptA03Old] }
  });
  index.tasks["task-old-a03"].error = { code: "TASK_INTERRUPTED", category: "control-plane", message: "服务进程已重启" };
  delete index.claims["shotVideo:V1:A03"];
  timedStore.createTaskUnlocked(index, {
    taskId: "task-fresh-user-a03",
    requestId: "request-fresh-user-a03",
    kind: "shotVideo",
    status: "running",
    pool: "media",
    operationKey: sha("op-fresh-a03"),
    requestBytes: 4096,
    targetArtifactIds: ["shotVideo:V1:A03"],
    targetExpectedRevisions: { "shotVideo:V1:A03": null },
    frozenDependencies: [planRef],
    modelSnapshot: { shotVideo: { provider: "Dreamina", model: "dreamina_seedance_46_flash", resolution: "720p" } },
    progress: {}
  });
  await timedStore.writeIndexUnlocked(index);

  await new Promise((resolve) => blocker.close(() => resolve()));

  const cleanServer = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: baseEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => {
    cleanServer.kill("SIGTERM");
  });
  let bootLogs = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server boot timeout:\n${bootLogs}`)), 10_000);
    cleanServer.stdout.on("data", (d) => {
      bootLogs += d.toString();
      if (bootLogs.includes(`http://localhost:${occupiedPort}`)) {
        clearTimeout(timer);
        resolve();
      }
    });
    cleanServer.stderr.on("data", (d) => { bootLogs += d.toString(); });
    cleanServer.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}):\n${bootLogs}`));
    });
  });

  // 手动找回接口验证：A02 能穿透 2 字节孤儿续接任务找到唯一回执（因测试未登录即梦账号故在连接层被拦截而非报「没有找到这次提交的即梦任务回执」）；
  // 而 A03 全新提交无回执任务绝不串回旧回执，必须在连接前直接报 404「没有找到这次提交的即梦任务回执」。
  const postRecover = async (shotId) => {
    const res = await fetch(`http://127.0.0.1:${occupiedPort}/api/production/shot-video/dreamina-recover`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: run.projectId,
        runId: run.runId,
        variantId: "V1",
        shotId
      })
    });
    return { status: res.status, body: await res.json() };
  };

  const recA03 = await postRecover("A03");
  assert.equal(recA03.status, 404, JSON.stringify(recA03));
  assert.match(recA03.body.error || "", /没有找到这次提交的即梦任务回执/u);

  const recA02 = await postRecover("A02");
  assert.doesNotMatch(
    recA02.body.error || "",
    /没有找到这次提交的即梦任务回执/u,
    `A02 should uniquely inherit receipt past 2-byte orphan resume task, got: ${JSON.stringify(recA02)}`
  );
});
