// Optional review handoff. Only a user-selected HTTPS ChatGPT Site can receive a package.
export function reviewStamp(pack) {
  const { productionLineage: lineage, fullStory } = pack;
  const key = JSON.stringify([lineage.projectId, lineage.runId, fullStory.selectedVariantId]);
  const revisions = [lineage.artifacts.fullStory, lineage.artifacts.animationPlan]
    .map(item => item ? [item.revision, item.contentDigest] : null);
  return JSON.stringify([key, revisions]);
}

export function siteOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".chatgpt.site") ||
      url.username || url.password || url.port) throw new Error("请填写自己的帧喵 ChatGPT Site 地址");
  return url.origin;
}

export function reviewProjection(pack) {
  const { packageType, packageVersion, fullStory, productionLineage, animationPlan: plan } = pack;
  const { title, targetDurationSeconds, selectedVariantId, characterBible, sceneScript, oneLinePremise, shootingSynopsis } = fullStory;
  return {
    packageType, packageVersion,
    productionLineage: { projectId: productionLineage.projectId, runId: productionLineage.runId,
      artifacts: Object.fromEntries(["fullStory", "animationPlan"].flatMap(key => {
        const item = productionLineage.artifacts[key];
        if (!item) return [];
        const { revision, contentDigest, status } = item;
        return [[key, { revision, contentDigest, status }]];
      })) },
    fullStory: { title, targetDurationSeconds, selectedVariantId, characterBible, sceneScript, oneLinePremise, shootingSynopsis },
    visualGuardrails: { fixedCharacterBoundary: pack.visualGuardrails?.fixedCharacterBoundary },
    animationPlan: plan && {
      promptSchemaVersion: plan.promptSchemaVersion, selectedVariantId: plan.selectedVariantId,
      productionStrategy: plan.productionStrategy, shotPlan: plan.shotPlan,
      characterReferencePrompts: plan.characterReferencePrompts.map(({ characterName, identity, storyRole,
        appearancePrompt, consistencyTags, forbiddenChanges }) =>
        ({ characterName, identity, storyRole, appearancePrompt, consistencyTags, forbiddenChanges }))
    }
  };
}

export function installReview({ anchor, currentPackage, seal, videoFor, fill, report }) {
  if (!anchor || !["localhost","127.0.0.1"].includes(location.hostname)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "outline-button";
  button.textContent = "帧喵审稿";
  anchor.after(button);
  let session;
  const fail = message => report(message, "error");
  const snapshot = async () => {
    const pack = currentPackage();
    if (!pack?.fullStory) throw new Error("请先生成或选择完整剧情。");
    return seal(pack);
  };
  button.addEventListener("click", async () => {
    if (!currentPackage()?.fullStory) return fail("请先生成或选择完整剧情。");
    const input = prompt("粘贴你自己的帧喵站点地址。确认后会发送当前剧本、角色和分镜用于审稿。", localStorage.getItem("framecat.origin") || "");
    if (!input) return;
    let origin;
    try { origin = siteOrigin(input); } catch { return fail("请填写自己的帧喵 HTTPS 地址（*.chatgpt.site）。"); }
    const videos = (currentPackage().animationPlan?.shotPlan || []).map(s => ({
      shotId:s.shotId, url:videoFor(s.shotId)
    })).filter(v => v.url);
    const withMedia = videos.length && confirm("同时传递本机已选视频到帧喵预览？只读取同源视频，每镜最多 90 MB，合计最多 250 MB。取消则仅传剧本和分镜。");
    const child = window.open(origin, "_blank");
    if (!child) return fail("请允许弹出窗口，或导出 JSON 后在帧喵导入。");
    localStorage.setItem("framecat.origin", origin);
    if (session) clearInterval(session.timer);
    const link = session = { origin, child };
    try {
      const pack = await snapshot();
      if (session !== link) return;
      link.stamp = reviewStamp(pack);
      const media = [];
      let total = 0;
      const skipped = [];
      if (withMedia) for (const { shotId, url } of videos) {
        try {
          const target = new URL(url, location.href);
          if (target.origin !== location.origin || !/^https?:$/.test(target.protocol) || url !== videoFor(shotId)) throw Error();
          const res = await fetch(target,{redirect:"error"});
          if (!res.ok || !/^video\/(mp4|webm|quicktime)$/.test(res.headers.get("content-type")) ||
              Number(res.headers.get("content-length")) > 90 * 1024 ** 2) throw Error();
          const blob = await res.blob();
          if (!blob.size || blob.size > 90 * 1024 ** 2 || total + blob.size > 250 * 1024 ** 2) throw Error();
          total += blob.size;
          media.push({ shotId, blob });
        } catch { skipped.push(shotId); }
      }
      if (session !== link || link.stamp !== reviewStamp(await snapshot())) throw Error("版本已切换，请重新连接。");
      link.payload = { type:"mimo:review", pack:reviewProjection(pack), media };
      link.message = "已发送到帧喵，请在站点确认导入。" + (skipped.length ? " 未传视频：" + skipped.join("、") : "");
      let count = 0;
      link.timer = setInterval(() => {
        if (session !== link || child.closed || ++count > 120) {
          clearInterval(link.timer);
          if (session === link) { link.payload = null; fail("连接中断。可导出 JSON 后在帧喵导入，复制返修意见到导演助手。"); }
        } else child.postMessage({type:"mimo:hello"}, origin);
      }, 500);
    } catch (e) { fail(e.message); }
  });
  window.addEventListener("message", async event => {
    const link = session;
    if (!link || event.source !== link.child || event.origin !== link.origin) return;
    const data = event.data;
    if (data?.type === "framecat:ready" && link.payload) {
      clearInterval(link.timer);
      link.child.postMessage(link.payload, link.origin);
      link.payload = null;
      report(link.message, "ready");
    }
    if (data?.type !== "framecat:notes" || !link.stamp || data.stamp !== link.stamp ||
        typeof data.text !== "string" || !data.text.trim()) return;
    const reply = message => link.child.postMessage({type:"mimo:status", message}, link.origin);
    try {
      if (!confirm("帧喵发来修改意见。填入导演助手草稿？不会自动发送、生成或扣费。")) return reply("已取消接收。");
      if (reviewStamp(await snapshot()) !== link.stamp || session !== link) throw Error("当前 Run 或版本已变化，请重新同步。");
      fill(data.text);
      reply("已填入本机导演助手，请在本机审阅并发送。");
    } catch (e) { fail(e.message); reply("未能填入，请查看本机提示并核对版本。"); }
  });
}
