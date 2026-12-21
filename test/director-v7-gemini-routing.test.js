import assert from "node:assert/strict";
import test from "node:test";
import { WorkflowService } from "../src/workflow.js";
import { DIRECTOR_V7_HYBRID_MODEL } from "../src/director-v7-client.js";

const planner = { provider: "DirectorV7", model: DIRECTOR_V7_HYBRID_MODEL };
const carbon = { provider: "Gemini", model: "gemini-4-carbon" };

function setup({ hybridPlannerModel } = {}) {
  const calls = [];
  const intercepted = new Error("stop before generation");
  const workflow = new WorkflowService({
    clients: {
      Gemini: {
        config: {
          hybridPlannerModel,
          stages: {
            storyPlanner: { model: "gemini-4-argon" },
            storyPlannerReview: { model: "gemini-4-argon" }
          }
        },
        async generateJson({ model, thinkingLevel }) {
          calls.push({ model, thinkingLevel });
          throw intercepted;
        }
      }
    },
    stageDefaults: { storyPlanner: planner, storyPlannerReview: carbon }
  });
  async function topicModel(modelOverrides = {}) {
    await assert.rejects(workflow.createDirectorPlanTopics({
      count: 2, creatorContext: { fixedCharacter: "小林，面包师", vertical: "生活喜剧" }, modelOverrides
    }), error => error === intercepted);
    const call = calls.pop();
    assert.equal(call.thinkingLevel, "low");
    return call.model;
  }
  return { workflow, topicModel };
}

test("DirectorV7 混合选题使用已保存的 Gemini 型号，页面临时选择只影响当前请求", async () => {
  const { workflow, topicModel } = setup();
  assert.equal(await topicModel(), carbon.model);
  const neon = { ...carbon, model: "gemini-4-neon" };
  assert.equal(await topicModel({ storyPlannerReview: neon }), neon.model);
  assert.equal(await topicModel(), carbon.model);
  workflow.updateStageDefaults({ storyPlanner: planner, storyPlannerReview: neon });
  assert.equal(await topicModel(), neon.model);
});

test("DirectorV7 混合模式保留独立的规划配置，不把其他供应商的型号传给 Gemini", async () => {
  const { topicModel } = setup();
  assert.equal(await topicModel({ storyPlannerReview: { provider: "Qwen", model: "qwen3.7-max" } }), "gemini-4-argon");
  const pinned = setup({ hybridPlannerModel: "gemini-4-hydrogen" });
  assert.equal(await pinned.topicModel(), "gemini-4-hydrogen");
});
