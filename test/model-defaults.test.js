import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  clearSavedModelStageDefaults,
  diffStageDefaults,
  mergeCustomStageDefaults,
  readSavedModelStageDefaults,
  writeSavedModelStageDefaults
} from "../src/model-stage-defaults-store.js";
import { WorkflowService } from "../src/workflow.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

test("model-stage-defaults-store 读写、原子覆盖、差异计算与合并保护", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-model-defaults-"));
  try {
    const empty = await readSavedModelStageDefaults(dir);
    assert.deepEqual(empty, { stages: {}, updatedAt: null });

    const written = await writeSavedModelStageDefaults(dir, {
      fullStory: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium" },
      referenceRewrite: { provider: "Claude", model: "claude-sonnet-5-5" }
    });
    assert.ok(written.updatedAt);
    const readBack = await readSavedModelStageDefaults(dir);
    assert.deepEqual(readBack.stages, {
      fullStory: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium" },
      referenceRewrite: { provider: "Claude", model: "claude-sonnet-5-5" }
    });

    const base = {
      fullStory: {
        provider: "Gemini",
        model: "gemini-4-neon",
        thinkingLevel: "high",
        maxCompletionTokens: 65536,
        maxCompletionTokensByProvider: { Gemini: 65536, MiMo: 131072 }
      },
      analysis: {
        provider: "Gemini",
        model: "gemini-4-neon",
        thinkingLevel: "high",
        maxCompletionTokens: 65536
      }
    };
    assert.deepEqual(diffStageDefaults(base, {
      fullStory: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "high" },
      analysis: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "high" },
      unknownStage: { provider: "MiMo", model: "mimo-v2.6-pro" }
    }), {
      fullStory: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "high" }
    });

    const merged = mergeCustomStageDefaults(base, {
      fullStory: { provider: "MiMo", model: "mimo-v2.6-pro", thinkingLevel: "high" },
      analysis: { provider: "DeepSeek", model: "deepseek-v4-pro" },
      unknownStage: { provider: "MiMo", model: "mimo-v2.6-pro" }
    }, {
      isStageAllowed: (stage, entry) => !(entry.provider === "DeepSeek" && stage === "analysis")
    });
    assert.equal(merged.fullStory.provider, "MiMo");
    assert.equal(merged.fullStory.model, "mimo-v2.6-pro");
    assert.equal(merged.fullStory.maxCompletionTokens, 131072);
    assert.equal(Object.hasOwn(merged.fullStory, "thinkingLevel"), false);
    assert.equal(merged.analysis.provider, "Gemini");

    await writeSavedModelStageDefaults(dir, {});
    const afterEmpty = await readSavedModelStageDefaults(dir);
    assert.deepEqual(afterEmpty, { stages: {}, updatedAt: null });

    await clearSavedModelStageDefaults(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("WorkflowService.updateStageDefaults 热更新默认路由与缓存字段", () => {
  const clientA = { requestCompletion: async () => ({ content: "{}", finishReason: "stop" }) };
  const clientB = { requestCompletion: async () => ({ content: "{}", finishReason: "stop" }) };
  const workflow = new WorkflowService({
    clients: { MiMo: clientA, Gemini: clientB },
    stageDefaults: {
      analysis: { provider: "MiMo", model: "mimo-v2.6-pro", maxCompletionTokens: 16384 },
      fullStory: { provider: "MiMo", model: "mimo-v2.6-pro", maxCompletionTokens: 16384 },
      animationPlan: { provider: "MiMo", model: "mimo-v2.6-pro", maxCompletionTokens: 16384 }
    }
  });
  assert.equal(workflow.storyProvider, "MiMo");
  assert.equal(workflow.storyModel, "mimo-v2.6-pro");

  workflow.updateStageDefaults({
    analysis: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "high", maxCompletionTokens: 65536 },
    fullStory: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium", maxCompletionTokens: 65536 },
    animationPlan: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "high", maxCompletionTokens: 65536 }
  });
  assert.equal(workflow.storyProvider, "Gemini");
  assert.equal(workflow.storyModel, "gemini-4-argon");
  assert.equal(workflow.resolveStage("fullStory").thinkingLevel, "medium");
  assert.equal(workflow.animationModel, "gemini-4-neon");
});

test("全局模型设置：去掉应用按钮、设为默认模型持久化并保留媒体覆盖、支持还原 .env 默认", async () => {
  const html = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.equal(html.includes('id="saveModelSettings"'), false, "不再显示应用模型设置按钮");
  assert.ok(html.includes('id="setDefaultModelSettings"'));
  assert.ok(html.includes('id="modelSettingsGroupTabs"'));
  assert.ok(html.includes('id="modelStageSearch"'));

  const requests = [];
  const app = await loadAppUi({
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, body });
      if (url === "/api/model-defaults" && body?.reset) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            result: {
              modelStages: {
                fullStory: { provider: "MiMo", model: "mimo-v2.6-pro" },
                analysis: { provider: "MiMo", model: "mimo-v2.6-pro" }
              },
              hasCustomModelDefaults: false
            }
          })
        };
      }
      if (url === "/api/model-defaults") {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            result: {
              modelStages: body.stages,
              hasCustomModelDefaults: true
            }
          })
        };
      }
      throw new Error(`unexpected ${url}`);
    }
  });

  app.state.providers = {
    MiMo: { configured: true, defaultModel: "mimo-v2.6-pro", modelIds: [] },
    Gemini: { configured: true, defaultModel: "gemini-4-neon", modelIds: [] }
  };
  app.state.modelStages = {
    fullStory: { provider: "MiMo", model: "mimo-v2.6-pro" },
    analysis: { provider: "MiMo", model: "mimo-v2.6-pro" }
  };
  app.state.modelOverrides = {
    fullStory: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "high" },
    shotVideo: { provider: "LibTV", model: "magi-2" }
  };

  await app.setDefaultModelSettings();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/model-defaults");
  assert.deepEqual(requests[0].body.stages.fullStory, {
    provider: "Gemini",
    model: "gemini-4-argon",
    thinkingLevel: "high"
  });
  assert.equal(app.state.hasCustomModelDefaults, true);
  assert.equal(app.state.storyModel, "gemini-4-argon");
  assert.deepEqual(JSON.parse(JSON.stringify(app.state.modelOverrides)), {
    shotVideo: { provider: "LibTV", model: "magi-2" }
  }, "设为默认后只清文本阶段会话覆盖，媒体模型覆盖保留");
  assert.match(app.elements.modelSettingsStatus.textContent, /已设为默认模型/);

  await app.resetModelSettings();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].body, { reset: true });
  assert.equal(app.state.hasCustomModelDefaults, false);
  assert.equal(app.state.storyModel, "mimo-v2.6-pro");
  assert.match(app.elements.modelSettingsStatus.textContent, /已恢复后端默认模型/);
});
