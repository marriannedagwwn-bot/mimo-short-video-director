// Only the series selection is a browser preference. Facts and images live on the server.
export function createPlanLibraryUi({ find, plan, resetPlan, canReset, render }) {
  const picker = find("#directorPlanSeries");
  const status = find("#directorPlanLibraryStatus");
  const question = find("#directorPlanLibraryQuestion");
  let series = "默认系列";
  let names = [series];
  let offers = [];
  let saving = false;
  try {
    series = localStorage.getItem("directorPlanSeries") || series;
  } catch {}

  function options() {
    picker.replaceChildren(
      ...[...new Set([...names, series])].map((name) => new Option(name, name)),
      new Option("＋ 新建系列", "")
    );
    picker.value = series;
  }

  async function request(route, body) {
    const response = await fetch(
      "/api/director-agent/plan/" + route,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          }
    );
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "操作未完成");
    return data;
  }

  async function refresh() {
    if (!picker) return;
    try {
      const result = await request("series");
      names = result.series;
      options();
    } catch (error) {
      status.textContent = "读取系列列表失败 · " + error.message;
    }
  }

  async function changeSeries() {
    const selected = picker.value;
    picker.value = series;
    const name = selected || window.prompt("新系列名称")?.trim();
    if (!name || name === series || saving || !canReset("切换系列会开始一份新规划，继续吗？")) return;
    saving = true;
    render();
    try {
      series = selected || (await request("series", { name })).name;
      if (!names.includes(series)) names.push(series);
      try {
        localStorage.setItem("directorPlanSeries", series);
      } catch {}
      options();
      resetPlan();
    } catch (error) {
      status.textContent = "切换系列失败 · " + error.message;
    } finally {
      saving = false;
      render();
    }
  }

  function draw(busy) {
    if (!picker) return;
    picker.disabled = busy || saving;
    const offer = offers[0];
    find("#directorPlanQuickRow").hidden = Boolean(offer);
    question.hidden = !offer;
    if (!offer) return;
    const target = { character: "人物资料", setting: "剧情设定", meme: "系列梗库" }[offer.kind];
    const old = offer.previous
      ? "原资料：" + [offer.previousImage, offer.previous].filter(Boolean).join(" · ") + "。 "
      : "";
    find("#directorPlanLibraryText").textContent =
      (offer.previous ? "更新" : "保存至") + target + "「" + offer.subject + " · " + offer.facet + "」？";
    find("#directorPlanLibraryDetail").textContent =
      old + [offer.imageName, offer.meme?.origin, offer.meme?.videoName || offer.meme?.title || offer.meme?.url, offer.meme?.scene, offer.detail].filter(Boolean).join(" · ");
    const thumb = find("#directorPlanLibraryThumb");
    if (offer.dataUrl) {
      if (thumb.getAttribute("src") !== offer.dataUrl) thumb.src = offer.dataUrl;
    } else thumb.removeAttribute("src");
    thumb.hidden = !offer.dataUrl;
    find("#directorPlanLibraryYes").disabled = saving || busy;
    find("#directorPlanLibraryNo").disabled = saving || busy;
  }

  async function accept() {
    const offer = offers[0];
    if (saving || !offer || plan.pendingKind) return;
    saving = true;
    render();
    try {
      const result = await request("library/accept", { ticket: offer.ticket, dataUrl: offer.dataUrl });
      if (result.conflict) {
        Object.assign(offer, result);
        status.textContent = "这条资料刚被更新，请核对后再决定。";
      } else {
        status.textContent = "已保存 · " + offer.subject + " / " + offer.facet;
        offers.shift();
      }
    } catch (error) {
      status.textContent = "保存失败 · " + error.message;
    } finally {
      saving = false;
      render();
    }
  }

  return {
    get series() {
      return series;
    },
    get busy() {
      return saving;
    },
    bind() {
      if (!picker) return;
      options();
      picker.addEventListener("change", () => void changeSeries());
      find("#directorPlanLibraryYes").addEventListener("click", () => void accept());
      find("#directorPlanLibraryNo").addEventListener("click", () => {
        if (saving || plan.pendingKind) return;
        offers.shift();
        status.textContent = "";
        render();
      });
    },
    refresh,
    draw,
    async acceptTyped(text) {
      if (
        offers.length !== 1 ||
        !/^(?:请|帮我)?(?:记住|保存)(?:刚才的?|这条|这个|这张图|这个设定|这个形象)?[。！!]?$/u.test(
          text.trim()
        )
      )
        return false;
      await accept();
      return true;
    },
    clear() {
      offers = [];
      if (status) status.textContent = "";
    },
    receive(items = []) {
      const saved = [];
      for (const item of items) {
        if (item.saved) saved.push(item.subject + " / " + item.facet);
        else offers.push({ ...item, dataUrl: plan.findMediaById(item.imageId)?.dataUrl });
      }
      if (status) status.textContent = saved.length ? "已保存 · " + saved.join("、") : "";
    }
  };
}
