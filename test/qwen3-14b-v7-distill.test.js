import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ORIGINAL_COMEDY_CASTS,
  SEED_SITUATIONS,
  STAGE2_SYSTEM_PROMPT,
  buildFiveSectionBlueprintFromBreakdown,
  prepareDistillBundle
} from "../scripts/qwen3-14b-v7-distill/01-prepare-distill-bundle.mjs";
import { parseStage1Blueprints, parseDirectorV7Screenplay } from "../src/director-v7-client.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

test("Qwen3-14B V7 蒸馏预处理：五段蓝图对齐生产解析器、训练/验证集严格零泄漏、imatrix 仅含训练语料", async (t) => {
  const workDir = await fs.mkdtemp(path.join(tmpdir(), "qwen3-14b-v7-distill-"));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  // 造 3 集最小夹具（2 train + 1 val）验证完全隔离与契约一致
  const breakdownsDir = path.join(workDir, "breakdowns");
  await fs.mkdir(breakdownsDir, { recursive: true });

  const makeEp = (id, split, title) => ({
    id,
    split,
    episodeTitle: title,
    durationSeconds: 85,
    characters: [
      { name: "桑多涅", roleInEpisode: "傲娇主办人", personalityShown: "嘴硬心软", signatureSpeechPatterns: ["烦死了！"] },
      { name: "哥伦比娅", roleInEpisode: "天然呆吃货", personalityShown: "安静干饭", signatureSpeechPatterns: ["嗯。"] },
      { name: "女皇大人", roleInEpisode: "高冷上司", personalityShown: "惜字如金", signatureSpeechPatterns: ["出来一下。"] }
    ],
    reverseEngineeredTopic: {
      oneLinePitch: `${title}的一句话核心错位故事`,
      coreHook: "开场 3 秒偷吃蛋糕钻桌底",
      conflictOrMisunderstanding: "傲娇嘴硬说没准备却发现真被吃光"
    },
    narrativeStructure: {
      openingPattern: "前 3 秒特写满嘴奶油与急促脚步声反差",
      escalationBeats: [
        { beatIndex: 1, timeRange: "0-20秒", beatType: "起手立钩", summary: "偷吃钻桌底", comicMechanism: "视觉反差" },
        { beatIndex: 2, timeRange: "20-45秒", beatType: "错位打脸", summary: "嘴硬说没准备却看空盘傻眼", comicMechanism: "傲娇自打脸" },
        { beatIndex: 3, timeRange: "45-68秒", beatType: "抓包升级", summary: "掀桌布对上无辜吃货", comicMechanism: "冷热温差" },
        { beatIndex: 4, timeRange: "68-85秒", beatType: "压轴收网", summary: "上司推门点名定格", comicMechanism: "权威急刹" }
      ],
      endingTwistOrPayoff: "上司推门轻咳一声，全屋空白圆圈眼定格切黑。"
    },
    fullScript: [
      "**1　内　下午茶室　日　（0–25 秒）**",
      "",
      "茶桌上摆着三层蛋糕架。哥伦比娅嘴角沾着奶油，安静嚼着最后一口草莓蛋糕。",
      "",
      "> 哥伦比娅：嗯，好吃。",
      "",
      "走廊传来脚步声，哥伦比娅缩身滑进桌布底下。桑多涅推门走进茶室。",
      "",
      "> 桑多涅：今天我可什么点心都没准备。",
      "",
      "**2　内　下午茶室　日　（25–58 秒）**",
      "",
      "桑多涅低头看见空荡荡的托盘，瞳孔骤缩，一把掀开桌布一角。",
      "",
      "> 桑多涅：你躲在下面干嘛？！",
      "",
      "> 哥伦比娅：帮你擦桌子。",
      "",
      "**3　内　下午茶室门口　日　（58–85 秒）**",
      "",
      "桑多涅抓起抱枕刚要追上去，大门缓缓推开，女皇大人站在门外冷冷看了一眼。",
      "",
      "> 女皇大人：桑多涅，你出来一下。",
      "",
      "桑多涅动作僵在半空，双眼瞬间变成空白圆圈，画面定格切黑。"
    ].join("\n")
  });

  const epTrain1 = makeEp("ep01", "train", "桑多涅：我什么点心都没准备");
  const epTrain2 = makeEp("ep02", "train", "哥伦比娅：桌子擦干净了");
  const epVal = makeEp("ep05", "val", "VAL_SECRET_HOLDOUT_MARKER_9981");

  await fs.writeFile(path.join(breakdownsDir, "ep01.json"), JSON.stringify(epTrain1), "utf8");
  await fs.writeFile(path.join(breakdownsDir, "ep02.json"), JSON.stringify(epTrain2), "utf8");
  await fs.writeFile(path.join(breakdownsDir, "ep05.json"), JSON.stringify(epVal), "utf8");

  // 五段蓝图必须能被生产 `parseStage1Blueprints` 无损解析
  const bpText = buildFiveSectionBlueprintFromBreakdown(epTrain1);
  const parsedBp = parseStage1Blueprints(bpText, { characterNames: ["桑多涅", "哥伦比娅", "女皇大人"] });
  assert.equal(parsedBp.length, 1);
  assert.equal(parsedBp[0].title, "桑多涅：我什么点心都没准备");

  const outDir = path.join(workDir, "out");
  const { manifest } = await prepareDistillBundle({
    repoRoot: REPO_ROOT,
    outDir,
    libraryPath: path.join(workDir, "nonexistent.sqlite"),
    breakdownsDir,
    packTar: false
  });

  assert.equal(manifest.trainCount, 2);
  assert.equal(manifest.valCount, 1);
  assert.deepEqual(manifest.valHoldoutIds, ["ep05"]);
  assert.equal(ORIGINAL_COMEDY_CASTS.length, 8);
  assert.ok(SEED_SITUATIONS.length >= 40);

  const trainLines = (await fs.readFile(path.join(outDir, "human_stage2_train.jsonl"), "utf8")).trim().split("\n");
  const valLines = (await fs.readFile(path.join(outDir, "human_stage2_val.jsonl"), "utf8")).trim().split("\n");
  const imatrixTxt = await fs.readFile(path.join(outDir, "imatrix_calibration.txt"), "utf8");
  const fpTxt = await fs.readFile(path.join(outDir, "corpus_dialogue_fingerprints.json"), "utf8");
  const targetedDpoTxt = await fs.readFile(path.join(outDir, "targeted_anti_memorization_dpo.jsonl"), "utf8");

  assert.equal(trainLines.length, 2);
  assert.equal(valLines.length, 1);
  assert.ok(!imatrixTxt.includes("VAL_SECRET_HOLDOUT_MARKER_9981"), "验证集绝不可泄漏进 imatrix 校准文本");
  assert.ok(!fpTxt.includes("VAL_SECRET_HOLDOUT_MARKER_9981"), "验证集绝不可泄漏进台词指纹库");
  assert.ok(!targetedDpoTxt.includes("VAL_SECRET_HOLDOUT_MARKER_9981"), "验证集绝不可泄漏进定向 DPO 偏好集");
  assert.ok(manifest.targetedDpoPairCount >= 2, "应自动生成同蓝图防串戏/防碎切 DPO 正负对");
  assert.ok(imatrixTxt.includes("<|im_start|>assistant\n<think>\n\n</think>\n\n"), "imatrix 须对齐 Qwen3 Off-Mode 模板");

  const row0 = JSON.parse(trainLines[0]);
  assert.equal(row0.messages[0].content, STAGE2_SYSTEM_PROMPT);
  assert.match(row0.messages[1].content, /## 【本集五段式喜剧演出蓝图】/u);
  const parsedScript = parseDirectorV7Screenplay(row0.messages[2].content);
  assert.equal(parsedScript.scenes.length, 3);
  assert.equal(parsedScript.dialogueLines.length, 5);
});

test("Qwen3-14B V7 云端 Python 蒸馏/训练脚本与 Shell 脚本语法及核心质检逻辑自检", () => {
  const distillDir = path.join(REPO_ROOT, "scripts/qwen3-14b-v7-distill");

  const pyCheck = spawnSync(
    "/usr/bin/python3",
    [
      "-c",
      `
import py_compile, importlib.util, pathlib

root = pathlib.Path(${JSON.stringify(distillDir)})
for name in ["02-cloud-synthesize-v7-teacher.py", "03-cloud-train-qwen3-14b.py"]:
    py_compile.compile(str(root / name), doraise=True)

spec = importlib.util.spec_from_file_location("synth", str(root / "02-cloud-synthesize-v7-teacher.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

cast = {
    "castId": "test_cast",
    "series": "原神",
    "characters": [
        {"name": "哥伦比娅", "aliases": ["少女"], "facets": [{"detail": "说话控制在 8 字以内短句"}]},
        {"name": "桑多涅", "aliases": ["木偶"], "facets": [{"detail": "易燃傲娇"}]},
        {"name": "女皇大人", "aliases": ["冰之女皇"], "facets": [{"detail": "高冷压轴"}]},
    ],
}
redlines = mod.extract_cast_redlines(cast["characters"])
assert redlines["alias_to_canon"]["少女"] == "哥伦比娅"
assert redlines["speech_max"]["哥伦比娅"] >= 14

good_script = """**1　内　下午茶室　日　（0–24 秒）**

午后阳光斜照在铺着白蕾丝桌布的圆桌上，三层银质甜品架空空如也，只剩最底层瓷盘边缘粘着几颗草莓蒂。哥伦比娅端坐在软垫木椅上，嘴角沾着一抹显眼的白奶油，双手规规矩矩放在膝头，神色平静地眨了眨眼。

雕花木门被推开，桑多涅端着刚泡好的红茶壶走进来，脚步猛地顿在门边，视线死死钉在空荡荡的甜品架上，手指微微发抖。

> 哥伦比娅：嗯，很甜。

> 桑多涅：谁准你把三层点心全吃光的？！

哥伦比娅微微歪过脑袋，认真伸出一根手指，指了指盘子边缘留下的一小块曲奇碎屑，语气轻缓得毫无心虚。

> 哥伦比娅：专门给你留了一块。

**2　内　下午茶室　日　（24–50 秒）**

桑多涅深吸一口气，额角青筋跳了两下，重重把红茶壶顿在桌面上，双手拍住桌沿刚要发作，眼角瞥见窗外走廊似乎有人影经过，又慌忙抚平衣领试图端住贵族人偶师的架子，冷哼一声别过脸去。

> 桑多涅：哼，吃光就吃光，反正我本来也没打算吃甜食！

哥伦比娅安静点点头，顺手端起桑多涅手边那只专属蓝金细瓷杯，仰头把最后一口红茶喝干，再轻轻放回茶托上，发出清脆的碰撞声。

> 哥伦比娅：那茶也帮你喝完了。

空气安静一秒。桑多涅缓缓低头看着见底的空茶杯，脸颊以肉眼可见的速度涨红，双手握拳浑身发抖。

> 桑多涅：那是我的杯子！你到底听不听得懂人话啊！

**3　内　下午茶室　日　（50–70 秒）**

哥伦比娅从椅子上滑下来，双手捧起桌上那块仅剩的曲奇碎屑递到桑多涅面前，眼神真挚而无辜。桑多涅刚想一把拍开，看她仰着脸一动不动的呆萌模样，动作硬生生卡在半空，嘴唇动了动，语气软了半截又强行凶起来。

> 桑多涅：你、你拿走！今天这事没一百万摩拉绝对算不完！

> 哥伦比娅：记在女皇大人账上。

桑多涅彻底炸毛，一把抓起单人沙发上的白色软枕高高举过头顶。

> 桑多涅：哥伦比娅你给我站住！连女皇大人的羊毛你也敢薅！

**4　内　茶室走廊门口　日　（70–88 秒）**

哥伦比娅迈着小碎步轻巧绕过茶桌，桑多涅举着白色软枕冲到双开门前正要往下挥，厚重的橡木大门忽然从外侧无声推开。

冰之女皇站在门框光影里，目光平静地落在桑多涅高举过头顶的软枕上，轻轻咳了一声。茶室内瞬间鸦雀无声。

> 冰之女皇：桑多涅，你出来一下。

桑多涅保持着双手举枕头的姿势原地僵成灰白石像，手一松软枕啪嗒掉在脚背上，双眼瞬间变成空白圆圈，一滴冷汗顺着鬓角滑落，画面干脆定格切黑。"""

issues, norm_txt, stats = mod.parse_and_lint_stage2_script(good_script, cast, redlines, set())
assert issues == [], f"Expected zero lint issues, got {issues}"
assert "> 女皇大人：桑多涅，你出来一下。" in norm_txt, "Alias speaker should normalize to canonical name"
assert stats["scenes"] == 4 and stats["actionDensity"] <= 17.0

short_issues, _, _ = mod.parse_and_lint_stage2_script(good_script[:420], cast, redlines, set())
assert any(x.startswith("STORY_TOO_SHORT") for x in short_issues)

bad_script = "<think>偷跑思考</think>\\n" + good_script + "\\n> 路人甲：哈哈哈大家相视一笑！"
bad_issues, _, _ = mod.parse_and_lint_stage2_script(bad_script, cast, redlines, set())
assert "THINK_TAG_LEAK" in bad_issues
assert any(x.startswith("UNREGISTERED_PASSERBY_SPEAKERS") for x in bad_issues)

# 验证新增的三项防背诵/防丢字面锚点/防跨场瞬移硬质检
bp_chair = "【核心喜剧机制】家长叮嘱『奶油定型前绝对不准离开这张木椅』，小魔丸背着木椅移动"
fp_ref = {mod.normalize_dialogue_fingerprint("好了小朋友们，今天的参观到此为止吧。"): "ep03"}
teleport_and_plag_script = """**1　内　客厅　夜　（0–20 秒）**

木桌上摆着草莓蛋糕，哥伦比娅坐在木椅上。桑多涅严肃叮嘱后走出房间，哥伦比娅反扣木椅扶手背着木椅蹭向餐桌。

> 桑多涅：草莓蛋糕等定型才能吃哦。
> 哥伦比娅：嗯。

**2　内　厨房　夜　（20–35 秒）**

女皇大人站在料理台前看茶壶，刚才还在客厅的哥伦比娅突然探头进来搭话。

> 女皇大人：水温刚好九十度。
> 哥伦比娅：嗯？

**3　内　客厅　夜　（35–60 秒）**

客厅餐桌旁，哥伦比娅坐在木椅上吃光了草莓，桑多涅推门进来石化，女皇大人走来收场。

> 桑多涅：我的蛋糕怎么没了？！
> 女皇大人：好了小朋友们，今天的参观到此为止吧。
> 哥伦比娅：很好吃。"""

tp_issues, _, _ = mod.parse_and_lint_stage2_script(
    teleport_and_plag_script,
    cast,
    redlines,
    set(),
    blueprint_text=bp_chair,
    ref_dialogue_fingerprints=fp_ref,
)
assert any(x.startswith("BLUEPRINT_RULE_ANCHOR_MISSING") for x in tp_issues), f"Expected rule anchor issue, got {tp_issues}"
assert any(x.startswith("HUMAN_DIALOGUE_LINE_PLAGIARISM") for x in tp_issues), f"Expected plagiarism issue, got {tp_issues}"
print("PYTHON_SELF_TEST_OK")
`
    ],
    { encoding: "utf8" }
  );
  assert.equal(pyCheck.status, 0, pyCheck.stderr || pyCheck.stdout);
  assert.match(pyCheck.stdout, /PYTHON_SELF_TEST_OK/u);

  for (const shName of ["04-cloud-export-gguf.sh", "05-local-serve-m4.sh", "06-activate-local-14b.sh"]) {
    const shCheck = spawnSync("/bin/bash", ["-n", path.join(distillDir, shName)], { encoding: "utf8" });
    assert.equal(shCheck.status, 0, `${shName} bash syntax error: ${shCheck.stderr}`);
  }
});
