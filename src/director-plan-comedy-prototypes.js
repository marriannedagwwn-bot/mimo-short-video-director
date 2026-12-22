// 跨班底 9.2 分标杆原片调频（供成稿终审精修 80→92 分剧本医生使用，自动隔离同班底名词粘连）。

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TUNING_SAMPLES_PATH = path.join(__dirname, "director-plan-tuning-samples.json");

let cachedTuningSamples = null;

function loadTuningSamples() {
  if (cachedTuningSamples) return cachedTuningSamples;
  try {
    const raw = JSON.parse(readFileSync(TUNING_SAMPLES_PATH, "utf8"));
    if (raw && typeof raw === "object") {
      cachedTuningSamples = raw;
      return cachedTuningSamples;
    }
  } catch {
    // ignore
  }
  cachedTuningSamples = { genshin: [], hsr: [] };
  return cachedTuningSamples;
}

const GENSHIN_CAST_PATTERN = /哥伦比娅|小鸽子|月神|桑多涅|木偶|菈乌玛|爱诺|伊涅芙|菲林斯|薇斯纳|达妮卡|茜特菈莉|瑞希|女皇|愚人众/u;

/**
 * 自动选择 2 篇跨班底调频样片：
 * - 星铁班底 / 原创班底 → 用 2 篇原神原片调频（零星铁名词粘连）
 * - 原神班底 → 用 2 篇星铁原片调频（零原神名词粘连）
 */
export function selectCrossCastTuningScripts({ characterNames = [], fixedCharacter = "" } = {}) {
  const samples = loadTuningSamples();
  const joined = [...(Array.isArray(characterNames) ? characterNames : []), String(fixedCharacter || "")].join(" ");
  const isGenshinSeries = GENSHIN_CAST_PATTERN.test(joined);
  const chosen = isGenshinSeries ? (samples.hsr || []) : (samples.genshin || []);
  return chosen.slice(0, 2);
}

export function buildPolishBenchmarkTuningSection(scripts = []) {
  const list = Array.isArray(scripts) ? scripts.filter((s) => s?.script) : [];
  if (!list.length) return "";
  const blocks = list.map((item, idx) => `【9.2 分跨班底标杆原片 ${idx + 1}：${item.title}】\n${item.script}`).join("\n\n");
  return `\n## 9.2 分跨班底原片演出标尺（仅对标下面原片的「80 分升 92 分」四项喜剧质感：① 破功前先稳稳立住笃定/松弛常态的势能高度差；② 对手戏绝不当通用捧哏，句句用自身独有脑回路/职业习惯降维接招；③ 核心铁证靠零长字、关掉声音也秒懂的宏观图形或物理动作对比；④ 终极暴击前留 1–2 秒以为过关/心软的假安全区错频气口。严禁借用跨班底样片的角色、道具或具体桥段）\n${blocks}\n`;
}
