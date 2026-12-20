import test from "node:test";
import assert from "node:assert/strict";
import { dreaminaPublicCatalogSpecs } from "../src/dreamina-direct-models.js";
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
