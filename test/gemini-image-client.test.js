import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  GEMINI_IMAGE_DEFAULT_MODEL,
  GEMINI_IMAGE_MODELS,
  GEMINI_IMAGE_PROVIDER,
  geminiImageAspectRatioFromSize,
  geminiImageModelLabel,
  geminiImageSupportsImageSize,
  normalizeGeminiImageSize,
  normalizeImageGenerationProvider
} from "../public/gemini-image-models.js";
import {
  GeminiImageClient,
  GeminiImageConfigError,
  GeminiImageProviderError,
  buildGeminiImageRequestBody,
  detectImageDimensions,
  extractGeminiImageFromResponse
} from "../src/gemini-image-client.js";
import { resolveDefaultImageProvider } from "../src/config.js";
import { describeServerProviderError, serializeServerError } from "../src/server-error.js";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

const SAMPLE_PNG_BASE64 = (() => {
  // Minimal PNG header + IHDR (128x256) so detectImageDimensions parses width/height.
  const ihdr = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ihdr, 0);
  ihdr.writeUInt32BE(13, 8);
  Buffer.from("IHDR").copy(ihdr, 12);
  ihdr.writeUInt32BE(128, 16);
  ihdr.writeUInt32BE(256, 20);
  ihdr[24] = 8;
  ihdr[25] = 6;
  return ihdr.toString("base64");
})();

test("gemini-image-models maps dimensions, aspect ratios, sizes, and provider aliases", () => {
  assert.equal(GEMINI_IMAGE_DEFAULT_MODEL, "gemini-nano-banana-2.1");
  assert.equal(geminiImageModelLabel("gemini-nano-banana-2.1"), "Nano Banana 2.1");
  assert.equal(geminiImageModelLabel("gemini-3.1-flash-image"), "Nano Banana 2");
  assert.equal(geminiImageModelLabel("gemini-3-pro-image"), "Nano Banana Pro");
  assert.equal(geminiImageAspectRatioFromSize("1728x2304"), "3:4");
  assert.equal(geminiImageAspectRatioFromSize("2560x1440"), "16:9");
  assert.equal(geminiImageAspectRatioFromSize("1440x2560"), "9:16");
  assert.equal(geminiImageAspectRatioFromSize("21:9"), "21:9");
  assert.equal(geminiImageAspectRatioFromSize(""), "3:4");
  assert.equal(normalizeGeminiImageSize("2k"), "2K");
  assert.equal(normalizeGeminiImageSize("512"), "512");
  assert.equal(normalizeGeminiImageSize("8K"), "");
  assert.equal(geminiImageSupportsImageSize("gemini-nano-banana-2.1"), true);
  assert.equal(geminiImageSupportsImageSize("gemini-2.5-flash-image"), false);
  assert.equal(normalizeImageGenerationProvider("gemini-image"), GEMINI_IMAGE_PROVIDER);
  assert.equal(normalizeImageGenerationProvider("nanobanana"), GEMINI_IMAGE_PROVIDER);
  assert.equal(normalizeImageGenerationProvider("即梦"), "Jimeng");
  assert.equal(normalizeImageGenerationProvider("unknown"), "");
});

test("buildGeminiImageRequestBody supports text-only, reference image, and omits imageSize on 2.5", () => {
  const characterReq = buildGeminiImageRequestBody(
    { model: GEMINI_IMAGE_DEFAULT_MODEL, imageSize: "2K" },
    { prompt: "生成角色图", count: 1 }
  );
  assert.deepEqual(characterReq, {
    contents: [{ role: "user", parts: [{ text: "生成角色图" }] }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio: "3:4", imageSize: "2K" }
    }
  });

  const withRef = buildGeminiImageRequestBody(
    { model: "gemini-3.1-flash-image", imageSize: "2K" },
    {
      prompt: "参考生成空景",
      size: "2560x1440",
      referenceImageDataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`
    }
  );
  assert.equal(withRef.contents[0].parts.length, 2);
  assert.equal(withRef.contents[0].parts[0].inlineData.mimeType, "image/png");
  assert.equal(withRef.contents[0].parts[1].text, "参考生成空景");
  assert.deepEqual(withRef.generationConfig.imageConfig, { aspectRatio: "16:9", imageSize: "2K" });

  const legacyModelReq = buildGeminiImageRequestBody(
    { model: "gemini-2.5-flash-image", imageSize: "2K" },
    { prompt: "测试 2.5" }
  );
  assert.deepEqual(legacyModelReq.generationConfig.imageConfig, { aspectRatio: "3:4" });
  assert.throws(
    () => buildGeminiImageRequestBody({}, { prompt: "bad ref", referenceImageDataUrl: "https://example.com/a.png" }),
    GeminiImageConfigError
  );
});

test("extractGeminiImageFromResponse ignores thought intermediate images and detects PNG size", () => {
  const extracted = extractGeminiImageFromResponse({
    candidates: [{
      finishReason: "STOP",
      content: {
        parts: [
          { thought: true, inlineData: { mimeType: "image/jpeg", data: Buffer.from("draft").toString("base64") } },
          { text: "思考说明", thought: true },
          { inlineData: { mimeType: "image/png", data: SAMPLE_PNG_BASE64 } },
          { text: "最终图片已生成" }
        ]
      }
    }]
  });
  assert.equal(extracted.image.mimeType, "image/png");
  assert.equal(extracted.image.data, SAMPLE_PNG_BASE64);
  assert.equal(extracted.text, "最终图片已生成");
  assert.equal(detectImageDimensions(Buffer.from(SAMPLE_PNG_BASE64, "base64"), "image/png"), "128x256");
});

test("GeminiImageClient handles multi-image stream events, partial failures, and error translation without key leakage", async () => {
  const seenHeaders = [];
  const seenUrls = [];
  let callCount = 0;
  const server = http.createServer(async (req, res) => {
    seenHeaders.push(req.headers);
    seenUrls.push(req.url);
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: `models/${GEMINI_IMAGE_DEFAULT_MODEL}` }));
      return;
    }
    callCount += 1;
    if (callCount === 2) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        promptFeedback: { blockReason: "IMAGE_SAFETY" },
        candidates: [{ finishReason: "IMAGE_SAFETY", content: { parts: [] } }]
      }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      candidates: [{
        finishReason: "STOP",
        content: { parts: [{ inlineData: { mimeType: "image/png", data: SAMPLE_PNG_BASE64 } }] }
      }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1200, totalTokenCount: 1300 }
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1beta`;
  const secretKey = "secret-gemini-image-key-should-stay-in-header";
  try {
    const client = new GeminiImageClient({
      baseUrl,
      apiKey: secretKey,
      model: GEMINI_IMAGE_DEFAULT_MODEL,
      imageSize: "2K",
      maxImages: 6,
      timeoutMs: 10_000
    });
    const health = await client.checkHealth();
    assert.equal(health.reachable, true);
    assert.equal(health.modelAvailable, true);
    assert.equal(health.status, 200);
    assert.deepEqual(health.modelIds, [...GEMINI_IMAGE_MODELS]);

    const events = [];
    await client.generateImagesStream({ prompt: "角色全身图", count: 3 }, async (event) => {
      events.push(event);
    });
    const succeeded = events.filter((event) => event.type === "image_generation.partial_succeeded");
    const failed = events.filter((event) => event.type === "image_generation.partial_failed");
    const completed = events.find((event) => event.type === "image_generation.completed");
    assert.equal(succeeded.length, 2);
    assert.equal(succeeded[0].size, "128x256");
    assert.equal(succeeded[0].mime_type, "image/png");
    assert.equal(failed.length, 1);
    assert.match(failed[0].error.message, /IMAGE_SAFETY/);
    assert.equal(completed.usage.totalTokens, 2600);
    assert.ok(seenUrls.every((url) => !url.includes(secretKey)), "API key must never appear in URL");
    assert.ok(seenHeaders.every((headers) => headers["x-goog-api-key"] === secretKey));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const providerError = new GeminiImageProviderError(
    "Google 图片生成请求失败（429）",
    JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } }),
    429
  );
  const translated = describeServerProviderError(providerError);
  assert.equal(translated.provider, "Gemini");
  assert.match(translated.title, /限额/);
  const httpPayload = serializeServerError(providerError);
  assert.equal(httpPayload.status, 502);
  assert.equal(httpPayload.body.code, "IMAGE_PROVIDER_ERROR");
  assert.equal(httpPayload.body.providerError.provider, "Gemini");
});

test("resolveDefaultImageProvider enforces explicit provider configuration and does not fail over silently", () => {
  assert.equal(
    resolveDefaultImageProvider({ defaultImageProvider: "", jimeng: { enabled: true }, geminiImage: { enabled: true } }),
    "Jimeng"
  );
  assert.equal(
    resolveDefaultImageProvider({ defaultImageProvider: "", jimeng: { enabled: false }, geminiImage: { enabled: true } }),
    "GeminiImage"
  );
  assert.equal(
    resolveDefaultImageProvider({ defaultImageProvider: "GeminiImage", jimeng: { enabled: true }, geminiImage: { enabled: true } }),
    "GeminiImage"
  );
  assert.throws(
    () => resolveDefaultImageProvider({ defaultImageProvider: "GeminiImage", jimeng: { enabled: true }, geminiImage: { enabled: false } }),
    /GEMINI_API_KEY/
  );
  assert.throws(
    () => resolveDefaultImageProvider({ defaultImageProvider: "UnknownImage", jimeng: { enabled: true }, geminiImage: { enabled: true } }),
    /DEFAULT_IMAGE_PROVIDER/
  );
});

test("real server HTTP integration routes character and location images through GeminiImage and refuses unconfigured Jimeng override", async () => {
  const requests = [];
  const fakeGoogle = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = req.method === "POST" ? JSON.parse(raw || "{}") : null;
    requests.push({ method: req.method, url: req.url, key: req.headers["x-goog-api-key"], body });
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: `models/${GEMINI_IMAGE_DEFAULT_MODEL}` }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      candidates: [{
        finishReason: "STOP",
        content: { parts: [{ inlineData: { mimeType: "image/png", data: SAMPLE_PNG_BASE64 } }] }
      }],
      usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 300, totalTokenCount: 340 }
    }));
  });
  await new Promise((resolve) => fakeGoogle.listen(0, "127.0.0.1", resolve));
  const googleBaseUrl = `http://127.0.0.1:${fakeGoogle.address().port}/v1beta`;
  const runtime = await createStoryboardRuntime({
    env: {
      DEFAULT_IMAGE_PROVIDER: "GeminiImage",
      GEMINI_IMAGE_API_KEY: "fake-gemini-image-key",
      GEMINI_IMAGE_BASE_URL: googleBaseUrl,
      GEMINI_IMAGE_MODEL: GEMINI_IMAGE_DEFAULT_MODEL
    }
  });
  try {
    const health = await fetch(`${runtime.base}/api/health`).then((r) => r.json());
    assert.equal(health.imageProvider, "GeminiImage");
    assert.equal(health.imageModel, GEMINI_IMAGE_DEFAULT_MODEL);
    assert.equal(health.imageProviderConfigured, true);
    assert.equal(health.imageProviderReachable, true);
    assert.equal(health.imageModelAvailable, true);
    assert.equal(health.modelStages.imageGeneration.provider, "GeminiImage");
    assert.equal(health.providers.GeminiImage.modelAvailable, true);
    assert.equal(health.providers.Jimeng.configured, false);

    const { api, wait, run, variant, input } = runtime;
    const planTask = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "animationPlan",
      input: {
        variantId: variant.id,
        creatorProfile: input.creatorProfile,
        animationPlanVersion: "4.0",
        targetAspectRatio: "16:9",
        backgroundMusicEnabled: false
      }
    })).task);
    assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));
    const planId = `animationPlan:${variant.id}`;
    const planEntry = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[planId];
    const productionContext = {
      projectId: run.projectId,
      runId: run.runId,
      planArtifactId: planId,
      planRevision: planEntry.lineage.revision,
      planDigest: planEntry.lineage.contentDigest,
      mediaNamespace: planEntry.lineage.mediaNamespace
    };

    const charTask = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "characterReferenceImages",
      input: {
        variantId: variant.id,
        roleIndex: 0,
        count: 1,
        prompt: "测试角色全身设定",
        referenceImageDataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        creatorProfile: input.creatorProfile,
        productionContext
      }
    })).task);
    assert.equal(charTask.status, "completed", JSON.stringify(charTask.error));
    assert.equal(charTask.modelSnapshot.imageGeneration.provider, "GeminiImage");
    const charResult = charTask.progress.results[0];
    assert.equal(charResult.provider, "GeminiImage");
    assert.equal(charResult.size, "128x256");
    assert.match(charResult.url, /\.png$/u);
    const generatePost = requests.find((row) => row.method === "POST");
    assert.equal(generatePost.body.contents[0].parts[0].inlineData.mimeType, "image/png");
    assert.equal(generatePost.body.generationConfig.imageConfig.aspectRatio, "3:4");

    const alternate = await wait((await api("/api/tasks/create", {...run, kind:"characterReferenceImages", input:{
      variantId:variant.id, roleIndex:0, count:2, prompt:"测试同一角色的方形候选图", productionContext,
      outputAspectRatio:"1:1", imageSize:"4K", creatorProfile:input.creatorProfile
    }})).task);
    assert.equal(alternate.status, "completed", JSON.stringify(alternate.error));
    assert.equal(alternate.progress.results.length, 2);
    for (const post of requests.filter(row => row.method === "POST").slice(-2)) {
      assert.equal(post.body.generationConfig.imageConfig.aspectRatio, "1:1");
      assert.equal(post.body.generationConfig.imageConfig.imageSize, "4K");
    }
    const after = (await api("/api/production/run/load",{...run,includeContent:true})).latestArtifacts[planId];
    assert.equal(after.lineage.revision, planEntry.lineage.revision);
    assert.equal(after.content.productionStrategy.targetAspectRatio,"16:9");

    // 显式指定未配置的 Jimeng 时必须直接报错，不得静默切回 GeminiImage。
    const jimengOverrideTask = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "characterReferenceImages",
      input: {
        variantId: variant.id,
        roleIndex: 0,
        count: 1,
        prompt: "强制走即梦",
        creatorProfile: input.creatorProfile,
        productionContext,
        modelOverrides: { imageGeneration: { provider: "Jimeng", model: "doubao-seedream-5-0-260128" } }
      }
    })).task);
    assert.equal(jimengOverrideTask.status, "failed");
    assert.match(String(jimengOverrideTask.error?.message || ""), /JIMENG_API_KEY/);

    // 场景空景 16:9，且应保存为真实 PNG 扩展名（因为 mock Google 返回 image/png）。
    const locations = planEntry.content.visualDesign.locations;
    const locationIndex = locations.findIndex((row) => locations.filter((other) => other.name === row.name).length === 1);
    const locationTask = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "locationReferenceImages",
      input: {
        variantId: variant.id,
        locationIndex,
        count: 1,
        prompt: "空景测试",
        productionContext,
        modelOverrides: { imageGeneration: { provider: "GeminiImage", model: "gemini-3.1-flash-image" } }
      }
    })).task);
    assert.equal(locationTask.status, "completed", JSON.stringify(locationTask.error));
    assert.equal(requests.at(-1).url, "/v1beta/models/gemini-3.1-flash-image:generateContent");
    assert.equal(requests.at(-1).body.generationConfig.imageConfig.aspectRatio, "16:9");
    assert.match(locationTask.progress.results[0].url, /\.png$/u);
  } finally {
    await runtime.close();
    await new Promise((resolve) => fakeGoogle.close(resolve));
  }
});

test("UI exposes both Jimeng and GeminiImage in imageGeneration while keeping Gemini excluded from imageGeneration", async () => {
  const writes = new Map();
  const app = await loadAppUi({
    story: true,
    plan: true,
    sessionStorage: {
      getItem: () => null,
      setItem: (key, value) => writes.set(key, JSON.parse(value)),
      removeItem: () => {}
    }
  });
  app.state.providers = {
    Jimeng: { configured: true, defaultModel: "doubao-seedream-5-0-260128", modelIds: [] },
    GeminiImage: { configured: true, defaultModel: GEMINI_IMAGE_DEFAULT_MODEL, modelIds: [...GEMINI_IMAGE_MODELS] },
    Gemini: { configured: true, defaultModel: "gemini-4-neon", modelIds: ["gemini-4-neon"] }
  };
  app.state.modelStages = {
    imageGeneration: { provider: "GeminiImage", model: GEMINI_IMAGE_DEFAULT_MODEL }
  };
  const choices = app.canvasMediaModelOptions("imageGeneration");
  assert.equal(choices[0].name, "Nano Banana 2.1");
  assert.equal(choices[0].current, true);
  assert.ok(choices.some(row => row.provider === "Jimeng"));
  for (const model of GEMINI_IMAGE_MODELS) {
    assert.ok(choices.some(row => row.provider === "GeminiImage" && row.model === model));
  }
  assert.equal(app.providerAllowedForStage("GeminiImage", "imageGeneration"), true);
  assert.equal(app.providerAllowedForStage("GeminiImage", "fullStory"), false);
  assert.equal(app.providerAllowedForStage("Gemini", "imageGeneration"), false);
  assert.equal(app.modelPickerText("gemini-nano-banana-2.1"), "Nano Banana 2.1 · gemini-nano-banana-2.1");

  app.openLocationImageGenerator("出发点");
  assert.equal(app.imageGenerationSetting().provider, "GeminiImage");
  assert.equal(app.elements.locationImageEyebrow.textContent, "Google Nano Banana · 空景");
});
