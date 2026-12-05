// A meme is optional writing material. Keep its source distinct from character facts,
// and report a use only when there is a matching passage in the generated work.
import { normalizeDialogueChars, OutputContractError } from "./validation.js";

export const memeInstructions = `
系列资料另支持 kind="meme"（梗）。作者讲梗、给出处链接或上传视频示范一个可复用的笑点时，沿用普通介绍先提议、明确要求记住直接保存。subject 写简短梗名，facet 固定为“用梗”，origin 交代梗从哪里来（不详则写“作者提供”），scene 写适用的完整情境及必要前提，detail 写可以怎么演、怎么说，terms 写能从剧情中反查它的简短动作、物件、人物或说法及自然同义词。让没点名客串角色的场景也找得到梗。
source 仍逐字摘作者原话。若只有新视频而没有文字，用该视频标签作 source。sourceRef 填作为出处的作者链接或视频附件 id，没有则填空串。资料链接只以读到的标题、简介和作者补充为据；只有裸链接且信息不足，请作者补充视频或说明。视频按实际看见或听见的内容记录。不要编造出处、说话人或歌词。仅供造型参考的图仍按人物资料处理。
梗中的吹牛、谐音、跨作品改词、可选配乐都是创作手法，不要提取成人物履历或永远成立的关系。只有作者在梗示例以外也明确指定为固定设定的人物关系才另列，用梗时举例的一句台词只提供梗素材。其他 kind 的 origin、scene、sourceRef 均填空串。`;

const string = { type: "string" };
export function withMemeUses(schema, candidates) {
  if (candidates?.length) {
    schema.required.push("memeUses");
    schema.properties.memeUses = {
      type: "array",
      maxItems: candidates.length,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "reason", "quote"],
        properties: {
          id: { type: "string", enum: candidates.map((x) => x.id) },
          reason: string,
          quote: string
        }
      }
    };
  }
  return schema;
}

export function memePrompt(candidates, indexIds = new Set()) {
  if (!candidates.length) return "";
  const cards = candidates.map(({ id, subject, meme, detail, imageSent, imageName, pinned }) => {
    const card = { id, name: subject, scene: meme.scene, useCount: meme.useCount, lastUsed: meme.lastUsedAt };
    if (indexIds.has(id)) return card;
    return {
      ...card,
      pinned,
      origin: meme.origin,
      ...(meme.meaning ? { meaning: meme.meaning } : {}),
      ...(meme.pattern ? { pattern: meme.pattern } : {}),
      ...(Array.isArray(meme.variants) && meme.variants.length ? { variants: meme.variants } : {}),
      delivery: detail,
      ...(imageSent ? { image: imageName } : {})
    };
  });
  return (
    "\n本集作者点名参考的系列梗（写作素材）：\n" +
    JSON.stringify(cards) +
    "\n带 pinned: true 的梗是作者本集主动点名想用的素材，请优先自然融入本集情境，按当前人物和动作改写，不必硬念原词或报梗名。" +
    "\n如果卡片里带有 pattern（变形公式）或 variants（参考变体），既可直接采用最贴合本集的变体，也鼓励沿同一个变形机制（如谐音替字、大词小用、人设错位、暗箱延迟揭底）为本集人物现场衍生更贴戏的新变体；若是双面呼应梗（如「X来/X回」），优先把梗拆进明暗双线或延迟揭底，避免前 10 秒就面对面喊完。" +
    "\n已经定下的情节、基调、人物和锁定台词优先；局部改稿只动作者要求的部分；若与本场情境实在冲突或作者本轮排除了用梗，可自然略过。\n" +
    "另在顶层返回 memeUses 数组。写完回看本轮回复、选项、策划新增文字或成稿正文，凡实际借用的卡片都列出 id、reason（什么情境使它成立）和 quote（从作品中逐字摘一句）。仅讨论保存、排除或删除某个梗不算采用。没有使用返回 []。"
  );
}

function invalid(path, reason) {
  throw new OutputContractError("故事规划的梗引用无法核对", [{ path, reason }]);
}

function containsQuote(passages, quote) {
  const texts = passages.filter(text => typeof text === "string");
  if (texts.some(text => text.includes(quote))) return true;
  const normalized = normalizeDialogueChars(quote);
  return [...normalized].length >= 4 && texts.some(text => normalizeDialogueChars(text).includes(normalized));
}

export function usedMemeRefs(uses, candidates = [], passages) {
  if (!candidates?.length && uses === undefined) return [];
  if (!Array.isArray(uses) || uses.length > candidates.length)
    invalid("/memeUses", "只列已采用的候选梗，没有则返回 []");
  const seen = new Set();
  return uses.map((use) => {
    const row = candidates.find((item) => item.id === use?.id);
    if (!row || seen.has(row.id)) invalid("/memeUses/id", "请使用本次候选中的编号，每个梗只列一次");
    if (typeof use.reason !== "string" || !use.reason.trim() || use.reason.length > 500)
      invalid("/memeUses/reason", "简述与本场情境的联系");
    if (
      typeof use.quote !== "string" ||
      !use.quote.trim() ||
      use.quote.length > 1000 ||
      !containsQuote(passages, use.quote.trim())
    )
      invalid("/memeUses/quote", "逐字摘取本轮回复、选项、策划新增文字或成稿正文中实际写入的一句");
    seen.add(row.id);
    return { ...row, reason: use.reason.trim(), quote: use.quote.trim() };
  });
}

export function turnMemePassages(turn) {
  const patch = turn.planPatch;
  return [
    turn.reply,
    patch.setWorkingTitle,
    patch.setPremise,
    ...patch.setOpeningPremises,
    ...patch.setLockedDialogue,
    ...[...patch.addConfirmed, ...patch.updateConfirmed].map((x) => x.statement),
    ...patch.addDelegated.map((x) => x.scope),
    ...patch.setBeatPreview.map((x) => x.summary),
    ...turn.questions.flatMap((q) => [q.question, ...q.options.flatMap((opt) => [opt.label, opt.reason])])
  ];
}

// Only contact fixed public metadata services. Other author-supplied URLs still
// work as citations without implicitly downloading or claiming to have seen a video.
function sourceUrls(text) {
  const matches = text.match(/https?:\/\/[^\s<>"“”「」『』【】、，。！？；（）]+/gu) || [];
  return matches
    .map((url) => url.replace(/[.,;)\]]+$/u, ""))
    .filter((url) => {
      try {
        return !new URL(url).username && !new URL(url).password;
      } catch {
        return false;
      }
    });
}

async function linkPreview(link, fetcher) {
  const url = new URL(link);
  const options = { redirect: "manual", signal: AbortSignal.timeout(4500) };
  let bili = url;
  if (url.hostname === "b23.tv" && /^\/[\w-]+\/?$/u.test(url.pathname)) {
    const res = await fetcher("https://b23.tv" + url.pathname, { ...options, method: "HEAD" });
    if (res.status < 300 || res.status >= 400 || !res.headers.get("location")) return null;
    bili = new URL(res.headers.get("location"), url);
  }
  const id =
    /^(?:www\.|m\.)?bilibili\.com$/u.test(bili.hostname) &&
    /^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/u.exec(bili.pathname)?.[1];
  if (id) {
    const res = await fetcher("https://api.bilibili.com/x/web-interface/view?bvid=" + id, {
      ...options,
      headers: { Referer: "https://www.bilibili.com/", "User-Agent": "Mozilla/5.0" }
    });
    if (!res.ok) return null;
    const { code, data } = await res.json();
    if (code === 0 && data?.title)
      return {
        title: data.title.slice(0, 180),
        by: data.owner?.name || "",
        description: String(data.desc || "").slice(0, 800)
      };
  }
  if (["www.youtube.com", "youtube.com", "youtu.be", "m.youtube.com"].includes(url.hostname)) {
    const res = await fetcher(
      "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(link),
      options
    );
    if (res.ok) {
      const data = await res.json();
      if (data.title) return { title: data.title.slice(0, 180), by: data.author_name || "" };
    }
  }
  return null;
}

export async function memeLinks(texts, fetcher = fetch) {
  const urls = [...new Set(texts.flatMap(sourceUrls))];
  return Promise.all(
    urls.map(async (url) => {
      const preview = await linkPreview(url, fetcher).catch(() => null);
      return { url, ...preview };
    })
  );
}

export function memeFields(item, turn, links) {
  for (const [field, limit] of [
    ["origin", 300],
    ["scene", 500]
  ]) {
    if (typeof item[field] !== "string" || !item[field].trim() || item[field].length > limit)
      invalid("/librarySuggestions/" + field, "梗需要简短的出处说明及适用情境");
  }
  if (!item.terms.length) invalid("/librarySuggestions/terms", "提供能在剧情中出现的情境检索词");
  const ref = item.sourceRef || "";
  const video = ref && turn.media.find((x) => x.kind === "video" && x.id === ref);
  const link = ref && links.find((x) => x.url === ref);
  if (ref && !video && !link)
    invalid("/librarySuggestions/sourceRef", "出处必须是作者提供的链接或本次视频附件编号");
  return {
    origin: item.origin.trim(),
    scene: item.scene.trim(),
    ...(video ? { videoName: video.name || video.label } : {}),
    ...(link ? { url: link.url, title: link.title || "" } : {})
  };
}
