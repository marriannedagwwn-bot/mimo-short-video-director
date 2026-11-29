import test from "node:test";
import assert from "node:assert/strict";
import {
  materialNodesForShot,
  fillEmptySlotNodes,
  shotNodeInputs
} from "../public/storyboard-material-nodes.js";

function setupNodes() {
  const nodes = new Map();
  materialNodesForShot(nodes, { shotId: "A01" }, [
    { type: "角色", name: "渔夫大叔" },
    { type: "角色", name: "小白子" },
    { type: "场景", name: "海边农家小院" }
  ]);
  materialNodesForShot(nodes, { shotId: "A02" }, [
    { type: "角色", name: "渔夫大叔" },
    { type: "场景", name: "渔夫大叔" },
    { type: "场景", name: "海边农家小院" }
  ]);
  materialNodesForShot(nodes, { shotId: "A03" }, [
    { type: "角色", name: "渔夫大叔" },
    { type: "角色", name: "小白子" }
  ]);
  nodes.set("custom-img", {
    id: "custom-img",
    home: "A01",
    type: "image",
    custom: true,
    label: "自由上传图",
    text: "",
    targets: new Set(["A01"])
  });
  return nodes;
}

const findSlot = (nodes, shotId, slotType, slotName) =>
  [...nodes.values()].find(n => n.home === shotId && n.slot?.type === slotType && n.slot?.name === slotName);

test("源槽位传图后自动填充其他镜头同名同类型的空节点，不碰非同名、异类型和自由节点", () => {
  const nodes = setupNodes();
  const a01Fisher = findSlot(nodes, "A01", "角色", "渔夫大叔");
  a01Fisher.asset = { mediaType: "image", source: "upload", name: "fisher.png", dataUrl: "data:image/png;base64,Zm9v" };

  const filled = fillEmptySlotNodes(nodes, { sourceNode: a01Fisher });
  assert.deepEqual(
    filled.map(item => [item.shotId, item.slotType, item.slotName]),
    [["A02", "角色", "渔夫大叔"], ["A03", "角色", "渔夫大叔"]]
  );

  const a02Fisher = findSlot(nodes, "A02", "角色", "渔夫大叔");
  const a03Fisher = findSlot(nodes, "A03", "角色", "渔夫大叔");
  assert.equal(a02Fisher.asset.dataUrl, "data:image/png;base64,Zm9v");
  assert.equal(a03Fisher.asset.dataUrl, "data:image/png;base64,Zm9v");
  assert.notEqual(a02Fisher.asset, a01Fisher.asset);

  // 同名但类型不同（场景·渔夫大叔）和不同角色、自定义图片节点均不被填充
  assert.equal(findSlot(nodes, "A02", "场景", "渔夫大叔").asset, undefined);
  assert.equal(findSlot(nodes, "A03", "角色", "小白子").asset, undefined);
  assert.equal(nodes.get("custom-img").asset, undefined);

  // A02 进入视频生成时自动拿到带槽位信息的参考图
  assert.deepEqual(shotNodeInputs(nodes, "A02").images.map(img => [img.slotType, img.slotName, img.dataUrl]), [
    ["角色", "渔夫大叔", "data:image/png;base64,Zm9v"]
  ]);
});

test("只自动填充空节点：目标镜头已有资产图或共用槽位图时绝不覆盖", () => {
  const nodes = setupNodes();
  const a01Fisher = findSlot(nodes, "A01", "角色", "渔夫大叔");
  const a02Fisher = findSlot(nodes, "A02", "角色", "渔夫大叔");
  const a03Fisher = findSlot(nodes, "A03", "角色", "渔夫大叔");

  a02Fisher.asset = { mediaType: "image", source: "upload", name: "custom-a02.png", dataUrl: "data:image/png;base64,YTJfMQ==" };
  a01Fisher.asset = { mediaType: "image", source: "upload", name: "new-a01.png", dataUrl: "data:image/png;base64,YTFfMg==" };

  const filled = fillEmptySlotNodes(nodes, { sourceNode: a01Fisher });
  assert.deepEqual(filled.map(item => item.shotId), ["A03"]);
  assert.equal(a02Fisher.asset.dataUrl, "data:image/png;base64,YTJfMQ==", "已有 asset 的 A02 不可被覆盖");
  assert.equal(a03Fisher.asset.dataUrl, "data:image/png;base64,YTFfMg==");

  // 若某个镜头节点已有 slotImage，同样视为非空且不覆盖
  const a02Yard = findSlot(nodes, "A02", "场景", "海边农家小院");
  a02Yard.slotImage = "data:image/png;base64,c2hared";
  const a01Yard = findSlot(nodes, "A01", "场景", "海边农家小院");
  a01Yard.asset = { mediaType: "image", source: "upload", name: "yard.png", dataUrl: "data:image/png;base64,eWFyZA==" };
  assert.deepEqual(fillEmptySlotNodes(nodes, { sourceNode: a01Yard }), []);
  assert.equal(a02Yard.asset, undefined);
});

test("打开画布全量补齐时可读取已有 node.asset 与 slotImage，并保持原有连线与 seedSlots 排除规则", () => {
  const nodes = setupNodes();
  const a01Fisher = findSlot(nodes, "A01", "角色", "渔夫大叔");
  a01Fisher.slotImage = "data:image/png;base64,c2xvdEltZ0Ex";
  a01Fisher.slot.fileName = "a01-override.png";

  const a02Fisher = findSlot(nodes, "A02", "角色", "渔夫大叔");
  a02Fisher.targets.delete("A02"); // 模拟用户曾主动断开 A02 的连线

  const filled = fillEmptySlotNodes(nodes);
  assert.deepEqual(filled.map(item => [item.shotId, item.slotName]), [
    ["A02", "渔夫大叔"],
    ["A03", "渔夫大叔"]
  ]);
  assert.equal(a02Fisher.asset.dataUrl, "data:image/png;base64,c2xvdEltZ0Ex");
  assert.equal(a02Fisher.asset.name, "a01-override.png");
  assert.equal(a02Fisher.targets.has("A02"), false, "补齐图片不擅自恢复用户断开的连线");

  // seedSlots 可跳过当前镜（excludeShotId）仅填充其余空镜头
  const seedFilled = fillEmptySlotNodes(nodes, {
    seedSlots: [{
      slotType: "角色",
      slotName: "小白子",
      excludeShotId: "A01",
      asset: { mediaType: "image", source: "upload", name: "bai.png", dataUrl: "data:image/png;base64,YmFp" }
    }]
  });
  assert.deepEqual(seedFilled.map(item => [item.shotId, item.slotName]), [["A03", "小白子"]]);
  assert.equal(findSlot(nodes, "A01", "角色", "小白子").asset, undefined);
  assert.equal(findSlot(nodes, "A03", "角色", "小白子").asset.dataUrl, "data:image/png;base64,YmFp");
});
