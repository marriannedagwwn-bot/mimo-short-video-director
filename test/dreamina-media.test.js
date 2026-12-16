import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  canvasAccountStatus,
  connectLovartAccount,
  disconnectCanvasAccount,
  pollDreaminaLogin,
  startDreaminaLogin,
  switchCanvasAccount
} from "../src/libtv-connection.js";
import { setDreaminaCliRunnerForTests } from "../src/dreamina-cli.js";
import { dreaminaImageClient, recoverDreaminaShotVideo } from "../src/dreamina-media.js";
import { generateShotVideo } from "../src/shot-video-generator.js";
import { runWithDurableTaskContext } from "../src/durable-task-context.js";

test("即梦官网 OAuth Device Flow、积分读取、生图与全能参考视频生成、回执找回与三平台热切换", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-dreamina-"));
  const oldAuthDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    setDreaminaCliRunnerForTests(null);
    if (oldAuthDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = oldAuthDir;
    await fs.rm(root, { recursive: true, force: true });
  });

  t.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/tools/catalog")) {
      return Response.json({
        code: 0,
        data: { tools: [{ category: "IMAGE", name: "generate_image_test", display_name: "示例图片模型" }] }
      });
    }
    throw new Error("unexpected fetch " + url);
  });

  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=",
    "base64"
  );
  const video = execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "color=size=160x90:duration=4:rate=2",
    "-c:v", "mpeg4", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"
  ]);
  const wav = execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
    "-f", "wav", "pipe:1"
  ]);

  let loginReady = false;
  let logoutCalls = 0;
  let creditBalance = 360;
  let submitSerial = 0;
  let forceComplianceError = false;
  let forceConcurrencyError = false;
  const tasks = new Map();
  const invocations = [];

  setDreaminaCliRunnerForTests(async (args) => {
    invocations.push([...args]);
    const [cmd, sub] = args;
    if ((cmd === "login" || cmd === "relogin") && sub === "--headless") {
      return {
        stdout: [
          "请使用浏览器完成 OAuth Device Flow 登录。",
          "verification_uri: https://jimeng.jianying.com/ai-tool/oauth/device",
          "user_code: ABCD-1234",
          "device_code: dev_code_test_1",
          "poll_interval: 1s",
          "expires_at: " + new Date(Date.now()+600000).toISOString()
        ].join("\n"),
        stderr: ""
      };
    }
    if (cmd === "login" && sub === "checklogin") {
      assert.ok(args.includes("--device_code=dev_code_test_1"));
      if (!loginReady) {
        const err = new Error("即梦 · 登录尚未完成，请稍后重试或增加 --poll");
        err.raw = "登录尚未完成，请稍后重试或增加 --poll";
        throw err;
      }
      return {
        stdout: [
          "OAuth 登录成功。",
          "user_id: 998877",
          "user_name: 即梦测试导演",
          "vip_level: 标准会员",
          `total_credit: ${creditBalance}`
        ].join("\n"),
        stderr: ""
      };
    }
    if (cmd === "user_credit") {
      return {
        stdout: JSON.stringify({
          user_id: 998877,
          user_name: "即梦测试导演",
          vip_level: "标准会员",
          total_credit: creditBalance
        }),
        stderr: ""
      };
    }
    if (cmd === "logout") {
      logoutCalls += 1;
      return { stdout: "", stderr: "" };
    }
    if (cmd === "text2image" || cmd === "image2image") {
      if (forceComplianceError) {
        const err = new Error("AigcComplianceConfirmationRequired");
        err.raw = "AigcComplianceConfirmationRequired";
        throw err;
      }
      const id = `img_submit_${++submitSerial}`;
      const numFlag = args.find(a => a.startsWith("--generate_num="));
      const count = Number(numFlag?.split("=")[1] || 1);
      tasks.set(id, { kind: "image", count:args.includes("--model_version=3.0") ? 4 : count, polls: 0 });
      return {
        stdout: JSON.stringify({
          submit_id: id,
          gen_status: "querying",
          estimated_remaining_seconds: 6
        }),
        stderr: ""
      };
    }
    if (cmd === "multimodal2video") {
      if (forceConcurrencyError) {
        const err = new Error("ExceedConcurrencyLimit ret=1310");
        err.raw = "ExceedConcurrencyLimit ret=1310";
        throw err;
      }
      const id = `vid_submit_${++submitSerial}`;
      tasks.set(id, { kind: "video", count: 1, polls: 0, failReason: "" });
      return {
        stdout: JSON.stringify({
          submit_id: id,
          gen_status: "querying",
          estimated_remaining_seconds: 25
        }),
        stderr: ""
      };
    }
    if (cmd === "query_result") {
      const submitId = args.find(a => a.startsWith("--submit_id="))?.split("=")[1];
      const downloadDir = args.find(a => a.startsWith("--download_dir="))?.slice("--download_dir=".length);
      const task = tasks.get(submitId);
      assert.ok(task, `unknown submit_id ${submitId}`);
      task.polls += 1;
      if (task.failReason) {
        return {
          stdout: JSON.stringify({
            submit_id: submitId,
            gen_status: "fail",
            fail_reason: task.failReason
          }),
          stderr: ""
        };
      }
      if (!downloadDir && task.pending) {
        return {
          stdout: JSON.stringify({
            submit_id: submitId,
            gen_status: "querying",
            estimated_remaining_seconds: 12
          }),
          stderr: ""
        };
      }
      if (!downloadDir) {
        return {
          stdout: JSON.stringify({
            submit_id: submitId,
            gen_status: "success"
          }),
          stderr: ""
        };
      }
      if (task.kind === "image") {
        const images = [];
        for (let i = 0; i < task.count; i += 1) {
          const outFile = path.join(downloadDir, `${submitId}_image_${i + 1}.png`);
          await fs.writeFile(outFile, png);
          images.push({
            item_id: `item_${i + 1}`,
            path: outFile,
            width: 1728,
            height: 2304
          });
        }
        return {
          stdout: JSON.stringify({
            submit_id: submitId,
            gen_status: "success",
            result_json: { images, videos: [] }
          }),
          stderr: ""
        };
      }
      const outFile = path.join(downloadDir, `${submitId}_video_1.mp4`);
      await fs.writeFile(outFile, video);
      return {
        stdout: JSON.stringify({
          submit_id: submitId,
          gen_status: "success",
          result_json: {
            images: [],
            videos: [{ item_id: "v_1", path: outFile, width: 160, height: 90, duration: 4, format: "mp4" }]
          }
        }),
        stderr: ""
      };
    }
    throw new Error("unexpected CLI command: " + args.join(" "));
  });

  // 1. Device Flow 登录轮询：未授权时 pending，完成后写入三槽并读取实时积分
  const initial = await canvasAccountStatus();
  const flow = await startDreaminaLogin({ version: initial.version });
  assert.equal(flow.status, "pending");
  assert.equal(flow.userCode, "ABCD-1234");
  assert.match(flow.verificationUri, /^https:\/\/jimeng\.jianying\.com\//);

  const stillPending = await pollDreaminaLogin({ flowId: flow.flowId, version: initial.version });
  assert.equal(stillPending.status, "pending");

  assert.match(flow.qr, /^data:image\/gif;base64,/);
  assert.ok(!JSON.stringify(flow).includes("dev_code_test_1"));
  loginReady = true;
  // No frontend requests while the server finishes authorization.
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal((await canvasAccountStatus()).provider, "Dreamina");
  const completed = await pollDreaminaLogin({ flowId: flow.flowId, version: initial.version });
  assert.equal(completed.status, "authorized");
  assert.equal(completed.account.provider, "Dreamina");
  assert.equal(completed.account.account, "即梦测试导演");
  assert.equal(completed.account.vipLevel, "标准会员");
  assert.equal(completed.account.balance, 360);
  assert.equal(completed.account.generationAuthorized, true);
  assert.ok(completed.account.dreaminaCatalog.images.some(m => m.id === "5.0"));
  assert.ok(completed.account.dreaminaCatalog.videos.some(m => m.id === "seedance2.5" && m.premium === true));

  // 2. 与 Lovart 热切换，即梦不触发 logout，积分与登录态保留
  const lovart = await connectLovartAccount({
    version: completed.account.version,
    user: "lovart-u1",
    account: "Lovart账号"
  });
  assert.equal(lovart.provider, "Lovart");
  assert.equal(lovart.saved.Dreamina?.connected, true);
  assert.equal(logoutCalls, 0);

  creditBalance = 342;
  const backToDreamina = await switchCanvasAccount({
    version: lovart.version,
    provider: "Dreamina"
  });
  assert.equal(backToDreamina.provider, "Dreamina");
  assert.equal(backToDreamina.balance, 342);

  // 3. 图片生成：3.0 拒绝参考图；5.0Pro 图生图校验 1.5K 分辨率与本地文件落盘
  const refDataUrl = "data:image/png;base64," + png.toString("base64");
  await assert.rejects(
    dreaminaImageClient.generateImagesStream({
      model: "3.0",
      accountVersion: backToDreamina.version,
      count: 1,
      prompt: "水彩小猫",
      size: "3:4",
      referenceImageDataUrl: refDataUrl
    }, () => {}),
    /仅支持文生图/
  );

  const emittedImages = [];
  await dreaminaImageClient.generateImagesStream({
    model: "5.0Pro",
    accountVersion: backToDreamina.version,
    count: 2,
    prompt: "水彩小猫在窗台",
    size: "16:9",
    imageSize: "1.5K",
    referenceImageDataUrl: refDataUrl
  }, event => emittedImages.push(event));
  assert.equal(emittedImages.filter(e => e.type === "image_generation.partial_succeeded").length, 2);
  assert.equal(emittedImages.at(-1).type, "image_generation.completed");
  const i2iCall = invocations.find(args => args[0] === "image2image");
  assert.ok(i2iCall);
  assert.ok(i2iCall.includes("--ratio=16:9"));
  assert.ok(i2iCall.includes("--resolution_type=1.5k"));
  assert.ok(i2iCall.includes("--model_version=5.0Pro"));
  assert.ok(i2iCall.includes("--generate_num=2"));

  // 4. 全能参考单镜视频生成（含图片 + 音频 + seedance2.5 20s 1080p），且 Task Store 心跳不含提示词正文
  const heartbeats = [];
  const secretPrompt = "阿岚在屋檐下递出雨伞，轻声说：“拿着吧。”全片无背景音乐，只保留现场环境声与动作声。";
  const videoOutDir = path.join(root, "videos");
  const generated = await runWithDurableTaskContext({
    heartbeat(progress) {
      heartbeats.push(progress);
    }
  }, () => generateShotVideo({
    videoProvider: "Dreamina",
    videoModel: "seedance2.5",
    accountVersion: backToDreamina.version,
    runId: "run-dreamina",
    generationMode: "all_reference",
    aspectRatio: "16:9",
    resolution: "1080p",
    shot: { shotId: "A02", durationSeconds: 20, videoPrompt: secretPrompt },
    outputRoot: videoOutDir,
    referenceAssets: [
      { name: "角色图.png", mediaType: "image", dataUrl: refDataUrl, source: "upload" },
      { name: "样音.wav", mediaType: "audio", dataUrl: "data:audio/wav;base64," + wav.toString("base64"), source: "upload" }
    ]
  }));

  assert.equal(generated.videos.length, 1);
  assert.equal(generated.videos[0].provider, "Dreamina");
  assert.equal(generated.videos[0].model, "seedance2.5");
  assert.equal(generated.videos[0].resolution, "1080p");
  assert.equal(generated.videos[0].receipt.submitId, "vid_submit_2");
  assert.deepEqual(await fs.readFile(generated.videos[0].outputPath), video);
  assert.equal(JSON.stringify(heartbeats).includes("拿着吧"), false, "Task Store 心跳不得写入业务提示词正文");

  const m2vCall = invocations.find(args => args[0] === "multimodal2video");
  assert.ok(m2vCall.includes("--duration=20"));
  assert.ok(m2vCall.includes("--video_resolution=1080p"));
  assert.ok(m2vCall.includes("--model_version=seedance2.5"));
  assert.ok(m2vCall.includes("--image"));
  assert.ok(m2vCall.includes("--audio"));

  // 5. 回执找回（recoverDreaminaShotVideo）：未完成时报 409，完成后直接取回不重复提交
  const recoverTask = tasks.get("vid_submit_2");
  recoverTask.pending = true;
  const submitCountBeforeRecover = invocations.filter(a => a[0] === "multimodal2video").length;
  await assert.rejects(
    recoverDreaminaShotVideo({
      accountVersion: backToDreamina.version,
      progress: { dreaminaReceipt: generated.videos[0].receipt },
      model: "seedance2.5",
      outputPathForCandidate: () => path.join(root, "recovered.mp4")
    }),
    /尚未完成生成/
  );
  recoverTask.pending = false;
  const recovered = await recoverDreaminaShotVideo({
    accountVersion: backToDreamina.version,
    progress: { dreaminaReceipt: generated.videos[0].receipt },
    model: "seedance2.5",
    outputPathForCandidate: () => path.join(root, "recovered.mp4")
  });
  assert.equal(invocations.filter(a => a[0] === "multimodal2video").length, submitCountBeforeRecover);
  assert.deepEqual(await fs.readFile(recovered.videos[0].outputPath), video);

  // 6. Web 首次确认与并发上限明确报错、不静默重试或降级模型
  forceComplianceError = true;
  await assert.rejects(
    dreaminaImageClient.generateImagesStream({
      model: "5.0",
      accountVersion: backToDreamina.version,
      count: 1,
      prompt: "测试",
      size: "1:1"
    }, () => {}),
    /AigcComplianceConfirmationRequired/
  );
  forceComplianceError = false;

  forceConcurrencyError = true;
  const beforeConcurrencyCalls = invocations.filter(a => a[0] === "multimodal2video").length;
  await assert.rejects(
    generateShotVideo({
      videoProvider: "Dreamina",
      videoModel: "seedance2.0",
      accountVersion: backToDreamina.version,
      runId: "run-dreamina",
      generationMode: "all_reference",
      aspectRatio: "16:9",
      shot: { shotId: "A03", durationSeconds: 5, videoPrompt: "纸船漂过水面" },
      outputRoot: videoOutDir,
      referenceAssets: [{ name: "参考.png", mediaType: "image", dataUrl: refDataUrl, source: "upload" }]
    }),
    /ExceedConcurrencyLimit/
  );
  assert.equal(invocations.filter(a => a[0] === "multimodal2video").length, beforeConcurrencyCalls + 1, "并发受限不自动重试");
  forceConcurrencyError = false;

  const single = [];
  await dreaminaImageClient.generateImagesStream({
    accountVersion:backToDreamina.version,model:"3.0",count:1,size:"1:1",imageSize:"1K",prompt:"测试"
  }, event => single.push(event));
  assert.equal(single.filter(event => event.b64_json).length, 1);
  assert.equal(invocations.filter(args => args[0]==="text2image" && args.includes("--model_version=3.0") && args.includes("--generate_num=1")).length, 1);

  // 7. 退出 Dreamina 触发 CLI logout 并自动回退至已保存的 Lovart
  const afterLogout = await disconnectCanvasAccount(backToDreamina.version, "Dreamina");
  assert.equal(logoutCalls, 1);
  assert.equal(afterLogout.provider, "Lovart");
  assert.equal(afterLogout.saved.Dreamina, null);
});
