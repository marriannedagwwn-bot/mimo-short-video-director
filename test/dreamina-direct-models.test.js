import test from "node:test";
import assert from "node:assert/strict";
import { dreaminaPublicCatalogSpecs } from "../src/dreamina-direct-models.js";
import { dreaminaDirectVideoReferenceLimits, setCanvasDreaminaVideoMode } from "../public/shot-video-resolutions.js";
import { resolveAllReferenceLimits } from "../public/all-reference-limits.js";
import { agentConfig } from "./fixtures/dreamina-catalog.js";

test("官网目录只保留有效的图片输入能力，数量限制取官网与画布两者较严值",async ()=>{
  const catalog = agentConfig();
  const read = ()=>dreaminaPublicCatalogSpecs({fetchImpl:async()=>Response.json(catalog)});
  const [first,second] = catalog.data.image_data.model_list;
  first.input_image_limit = [{ability_name:"byte_edit",max_image_num:10,extra:true}];
  second.input_image_limit = [{ability_name:"byte_edit",max_image_num:"1"}];
  catalog.data.reference_resource_config = {max_image_count:8,max_video_count:4,max_resource_count:13};
  const specs = await read();
  assert.deepEqual(specs.images[0].input_image_limit,[{ability_name:"byte_edit",max_image_num:10}]);
  assert.deepEqual(specs.images[1].input_image_limit,[]);
  assert.deepEqual(specs.images[2].input_image_limit,[]);
  assert.deepEqual(specs.reference_resource_config,{max_image_count:8,max_video_count:3,max_audio_count:3,max_resource_count:12});
  catalog.data.reference_resource_config.max_video_count = -1;
  await assert.rejects(read(),/max_video_count/);
});

test("视频模型解析 unified_edit_config 的模型级参考音频与视频上限（回放 HappyWan 45 秒 vs Seedance 2.0 15 秒 vs 仅图片模型）", async (t) => {
  t.after(() => setCanvasDreaminaVideoMode("cli"));
  const catalog = agentConfig();
  const happyWan = catalog.data.video_data.model_list.find(m => m.model_req_key === "dreamina_happywan");
  const seedance20 = catalog.data.video_data.model_list.find(m => m.model_req_key === "dreamina_seedance_40_mini");
  const viduQ4 = catalog.data.video_data.model_list.find(m => m.model_req_key === "dreamina_vidu_q4");
  happyWan.options.push({
    key: "unified_edit",
    unified_edit_config: {
      supported_materials: [
        { material_type: 1, limit: { max_count: 50, max_file_size: 30 } },
        { material_type: 2, limit: { max_count: 10, min_duration: 2, max_duration: 45.2, max_file_size: 200 } },
        { material_type: 3, limit: { max_count: 10, min_duration: 2, max_duration: 45.2, max_file_size: 15 } }
      ],
      max_total_count: 70,
      max_total_video_duration: 45.2,
      max_total_audio_duration: 45.2
    }
  });
  seedance20.options.push({
    key: "unified_edit",
    unified_edit_config: {
      supported_materials: [
        { material_type: 1, limit: { max_count: 9 } },
        { material_type: 2, limit: { max_count: 3, min_duration: 2, max_duration: 15.4, max_file_size: 50 } },
        { material_type: 3, limit: { max_count: 3, min_duration: 2, max_duration: 15, max_file_size: 15 } }
      ],
      max_total_count: 12,
      max_total_video_duration: 15.4,
      max_total_audio_duration: 15
    }
  });
  viduQ4.options.push({
    key: "unified_edit",
    unified_edit_config: {
      supported_materials: [
        { material_type: 1, limit: { max_count: 12 } },
        { material_type: 3, limit: { max_count: 3, min_duration: 3, max_duration: 12, max_file_size: 50 } }
      ],
      max_total_count: 15,
      max_total_audio_duration: 36
    }
  });
  const specs = await dreaminaPublicCatalogSpecs({ fetchImpl: async () => Response.json(catalog) });
  setCanvasDreaminaVideoMode("direct", specs.videos);
  const hwLimits = resolveAllReferenceLimits(dreaminaDirectVideoReferenceLimits("dreamina_happywan"));
  assert.equal(hwLimits.maxAudios, 10);
  assert.equal(hwLimits.audioTotalSeconds, 45.2);
  assert.equal(hwLimits.audioDisplayTotalSeconds, 45);
  assert.ok(4.74 + 11 <= hwLimits.audioTotalSeconds, "星 4.74s + 刃 11s = 15.74s 在 HappyWan 下合法通过");

  const s20Limits = resolveAllReferenceLimits(dreaminaDirectVideoReferenceLimits("seedance2.0mini"));
  assert.equal(s20Limits.maxAudios, 3);
  assert.equal(s20Limits.audioTotalSeconds, 15.05);
  assert.equal(s20Limits.audioDisplayTotalSeconds, 15);
  assert.ok(4.74 + 11 > s20Limits.audioTotalSeconds, "同一组 15.74s 音色在 Seedance 2.0 下仍按 15 秒拦截");

  const viduLimits = resolveAllReferenceLimits(dreaminaDirectVideoReferenceLimits("dreamina_vidu_q4"));
  assert.equal(viduLimits.maxVideos, 0);
  assert.equal(viduLimits.audioDisplayMaxSeconds, 12);
  assert.equal(viduLimits.audioDisplayTotalSeconds, 36);
});
