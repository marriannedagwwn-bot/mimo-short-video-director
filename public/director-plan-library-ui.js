// Only the series selection is a browser preference. Facts and images live on the server.
import { createPlanLibraryDrawer } from "./director-plan-library-drawer.js";
import { normalizeStyleBibleAttachment } from "./story-entry.js";

const MAX_PINNED_MEMES = 3;

export function createPlanLibraryUi({
  find,
  plan,
  resetPlan,
  canReset,
  render,
  getCreatorContext = () => ({}),
  applyCreatorProfile = () => {},
  onSeriesChange = () => {},
  confirm = (msg) => (typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(msg) : false),
  prompt = (msg) => (typeof window !== "undefined" && typeof window.prompt === "function" ? window.prompt(msg) : ""),
  prepareImageFile = null,
  prepareAudioFile = null,
  extractEngineFromFile = null,
  withModelOverrides = (body) => body,
  fetcher = (...args) => fetch(...args)
}) {
  const picker = find("#directorPlanSeries");
  const status = find("#directorPlanLibraryStatus");
  const question = find("#directorPlanLibraryQuestion");
  let series = "默认系列";
  let names = [series];
  let seriesMeta = {};
  let seriesStyleBibles = {};
  let offers = [];
  let pinnedMemes = [];
  let disableMemes = false;
  let disableStyleBible = false;
  let styleBiblePresets = [];
  let storyEngineCount = 0;
  let saving = false;
  try {
    series = localStorage.getItem("directorPlanSeries") || series;
  } catch {}

  function options() {
    if (!picker || typeof picker.replaceChildren !== "function") return;
    picker.replaceChildren(
      ...[...new Set([...names, series])].map((name) => new Option(name, name)),
      new Option("＋ 新建系列", "")
    );
    picker.value = series;
  }

  async function request(route, body, { signal } = {}) {
    const response = await fetcher(
      "/api/director-agent/plan/" + route,
      body === undefined
        ? (signal ? { signal } : {})
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            ...(signal ? { signal } : {})
          }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "操作未完成");
    return data;
  }

  function togglePinnedMeme(item) {
    if (!item?.id) return { ok: false, error: "无效的梗条目" };
    const exists = pinnedMemes.some((m) => m.id === item.id);
    if (exists) {
      pinnedMemes = pinnedMemes.filter((m) => m.id !== item.id);
      render();
      return { ok: true, pinned: false };
    }
    if (pinnedMemes.length >= MAX_PINNED_MEMES) {
      return { ok: false, error: `每集最多点用 ${MAX_PINNED_MEMES} 个系列梗` };
    }
    pinnedMemes = [...pinnedMemes, { id: item.id, subject: item.subject || "未命名梗" }];
    if (disableMemes) disableMemes = false;
    render();
    return { ok: true, pinned: true };
  }

  const drawerEl = find("#directorPlanLibraryDrawer");
  const drawer = drawerEl
    ? createPlanLibraryDrawer({
        container: drawerEl,
        request,
        getSeries: () => series,
        getCreatorContext,
        applyCreatorProfile,
        getPinnedMemeIds: () => pinnedMemes.map((m) => m.id),
        togglePinnedMeme,
        isDisabledMemes: () => disableMemes,
        onDataChanged: async () => {
          await refresh();
          render();
        },
        onVisibilityChange: () => {
          render();
        },
        onMemeChanged: ({ oldId, item, removed }) => {
          if (!oldId || !pinnedMemes.some((m) => m.id === oldId)) return;
          if (removed || !item?.id) {
            pinnedMemes = pinnedMemes.filter((m) => m.id !== oldId);
          } else {
            pinnedMemes = pinnedMemes.map((m) =>
              m.id === oldId ? { id: item.id, subject: item.subject || m.subject || "未命名梗" } : m
            );
          }
          render();
        },
        prepareImageFile,
        prepareAudioFile,
        extractEngineFromFile,
        withModelOverrides,
        confirm
      })
    : null;

  function drawHeaderButton() {
    const btn = find("#directorPlanLibraryBtn");
    if (!btn) return;
    const counts = seriesMeta[series]?.counts;
    const total = counts
      ? (Number(counts.character) || 0) + (Number(counts.setting) || 0) + (Number(counts.meme) || 0)
      : 0;
    btn.textContent = total > 0 ? `资料库 (${total})` : "资料库";
    btn.setAttribute("aria-expanded", drawer?.isOpen ? "true" : "false");
    btn.classList?.toggle("is-active", Boolean(drawer?.isOpen));
    btn.disabled = saving;
  }

  async function refresh() {
    if (!picker) return;
    try {
      const result = await request("series");
      names = Array.isArray(result.series) ? result.series : [series];
      seriesMeta = result.meta && typeof result.meta === "object" ? result.meta : {};
      seriesStyleBibles = result.styleBibles && typeof result.styleBibles === "object" ? result.styleBibles : {};
      styleBiblePresets = Array.isArray(result.styleBiblePresets) ? result.styleBiblePresets : [];
      if (Number.isFinite(Number(result.storyEngineCount))) {
        storyEngineCount = Math.max(0, Number(result.storyEngineCount));
      }
      const currentMeta = seriesMeta[series] || {};
      drawer?.setSeriesProfile(currentMeta.profile || null);
      drawer?.setStyleBibleInfo(seriesStyleBibles[series] || null, styleBiblePresets);
      drawer?.setStoryEngineCount?.(storyEngineCount);
      options();
      drawHeaderButton();
      drawer?.refreshIfOpen();
      render();
    } catch (error) {
      if (status) status.textContent = "读取系列列表失败 · " + error.message;
    }
  }

  async function changeSeries() {
    const selected = picker.value;
    picker.value = series;
    const name = selected || prompt("新系列名称")?.trim();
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
      const targetProfile = seriesMeta[series]?.profile || null;
      const targetBible = seriesStyleBibles[series] || null;
      disableStyleBible = false;
      drawer?.setSeriesProfile(targetProfile);
      drawer?.setStyleBibleInfo(targetBible, styleBiblePresets);
      drawer?.refreshIfOpen();
      if (targetProfile && profilesDiffer(targetProfile, getCreatorContext())) {
        if (confirm(`系列「${series}」已保存默认创作宇宙设定，是否同步载入到主页右侧？`)) {
          applyCreatorProfile(targetProfile);
        }
      }
      void refresh();
      onSeriesChange(series);
    } catch (error) {
      if (status) status.textContent = "切换系列失败 · " + error.message;
    } finally {
      saving = false;
      render();
    }
  }

  function draw(busy) {
    if (!picker) return;
    picker.disabled = busy || saving;
    drawHeaderButton();

    const memeToggle = find("#directorPlanMemeToggle");
    if (memeToggle) {
      memeToggle.textContent = disableMemes ? "梗：本集不用" : "梗：按需";
      memeToggle.setAttribute("aria-pressed", disableMemes ? "true" : "false");
      memeToggle.classList?.toggle("is-off", disableMemes);
      memeToggle.disabled = busy || saving;
    }

    const bibleToggle = find("#directorPlanStyleBibleToggle");
    if (bibleToggle) {
      const savedBible = seriesStyleBibles[series] || null;
      const hasEnabled = Boolean(savedBible?.enabled && savedBible?.content);
      if (!savedBible) {
        bibleToggle.textContent = "圣经：未配置";
        bibleToggle.setAttribute("aria-pressed", "false");
        bibleToggle.classList?.toggle("is-active", false);
        bibleToggle.classList?.toggle("is-off", false);
      } else if (!hasEnabled) {
        bibleToggle.textContent = "圣经：已停用";
        bibleToggle.setAttribute("aria-pressed", "false");
        bibleToggle.classList?.toggle("is-active", false);
        bibleToggle.classList?.toggle("is-off", false);
      } else if (disableStyleBible) {
        bibleToggle.textContent = "圣经：本集暂停";
        bibleToggle.setAttribute("aria-pressed", "false");
        bibleToggle.classList?.toggle("is-active", false);
        bibleToggle.classList?.toggle("is-off", true);
      } else {
        bibleToggle.textContent = "圣经：已启用";
        bibleToggle.setAttribute("aria-pressed", "true");
        bibleToggle.classList?.toggle("is-active", true);
        bibleToggle.classList?.toggle("is-off", false);
      }
      bibleToggle.disabled = busy || saving;
    }

    const pinnedHost = find("#directorPlanPinnedMemes");
    if (pinnedHost) {
      pinnedHost.hidden = pinnedMemes.length === 0;
      pinnedHost.innerHTML = pinnedMemes
        .map(
          (m) =>
            `<span class="dp-pin-chip">必用：${escapeHtml(m.subject)}<button type="button" data-dp-unpin="${escapeHtml(m.id)}" aria-label="取消必用 ${escapeHtml(m.subject)}"${busy || saving ? " disabled" : ""}>×</button></span>`
        )
        .join("");
    }

    if (!question) return;
    const offer = offers[0];
    question.hidden = !offer;
    if (!offer) return;

    const countBadge = find("#directorPlanLibraryCount");
    if (countBadge) {
      countBadge.hidden = offers.length <= 1;
      countBadge.textContent = offers.length > 1 ? `待确认 1/${offers.length}` : "";
    }

    const target = { character: "人物资料", setting: "剧情设定", meme: "系列梗库" }[offer.kind] || "系列资料";
    const old = offer.previous
      ? "原资料：" + [offer.previousImage, offer.previous].filter(Boolean).join(" · ") + "。 "
      : "";
    const textEl = find("#directorPlanLibraryText");
    if (textEl) {
      textEl.textContent =
        (offer.previous ? "更新" : "保存至") + target + "「" + offer.subject + " · " + offer.facet + "」？";
    }
    const detailEl = find("#directorPlanLibraryDetail");
    if (detailEl) {
      detailEl.textContent =
        old +
        [offer.imageName, offer.meme?.origin, offer.meme?.videoName || offer.meme?.title || offer.meme?.url, offer.meme?.scene, offer.detail]
          .filter(Boolean)
          .join(" · ");
    }
    const thumb = find("#directorPlanLibraryThumb");
    if (thumb) {
      if (offer.dataUrl) {
        if (thumb.getAttribute("src") !== offer.dataUrl) thumb.src = offer.dataUrl;
      } else thumb.removeAttribute("src");
      thumb.hidden = !offer.dataUrl;
    }
    const yesBtn = find("#directorPlanLibraryYes");
    const editBtn = find("#directorPlanLibraryEdit");
    const noBtn = find("#directorPlanLibraryNo");
    const skipAllBtn = find("#directorPlanLibrarySkipAll");
    if (yesBtn) yesBtn.disabled = saving || busy;
    if (editBtn) editBtn.disabled = saving || busy;
    if (noBtn) noBtn.disabled = saving || busy;
    if (skipAllBtn) {
      skipAllBtn.hidden = offers.length <= 1;
      skipAllBtn.disabled = saving || busy;
    }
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
        if (status) status.textContent = "这条资料刚被更新，请核对后再决定。";
      } else {
        if (status) status.textContent = "已保存 · " + offer.subject + " / " + offer.facet;
        offers.shift();
        void refresh();
      }
    } catch (error) {
      if (status) status.textContent = "保存失败 · " + error.message;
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
    get offers() {
      return offers;
    },
    get disableMemes() {
      return disableMemes;
    },
    setDisableMemes(value) {
      disableMemes = Boolean(value);
      render();
    },
    get pinnedMemes() {
      return [...pinnedMemes];
    },
    togglePinnedMeme,
    get libraryControl() {
      const control = {};
      if (disableMemes) control.disableMemes = true;
      if (pinnedMemes.length) control.pinnedMemeIds = pinnedMemes.map((m) => m.id);
      const savedBible = seriesStyleBibles[series];
      if (disableStyleBible && savedBible?.enabled && savedBible?.content) control.disableStyleBible = true;
      return Object.keys(control).length ? control : undefined;
    },
    get activeStyleBible() {
      if (disableStyleBible) return null;
      const saved = normalizeStyleBibleAttachment(seriesStyleBibles[series]);
      if (!saved) return null;
      const preset = styleBiblePresets.find(item => item.id === saved.presetId);
      return preset ? { title: preset.title, content: preset.content, ...saved } : saved;
    },
    get styleBibleInfo() {
      const saved = seriesStyleBibles[series] || null;
      return {
        savedTitle: saved?.title || "",
        title: saved?.title || "",
        enabled: Boolean(saved?.enabled && saved?.content),
        disabledForEpisode: Boolean(disableStyleBible && saved?.enabled && saved?.content),
        presets: styleBiblePresets
      };
    },
    async quickEnableStyleBible(presetId = "") {
      if (saving || plan.pendingKind) return false;
      if (!styleBiblePresets.length) await refresh();
      const preset = (presetId && styleBiblePresets.find((p) => p.id === presetId)) || styleBiblePresets[0];
      if (!preset) {
        drawer?.open("styleBible");
        return false;
      }
      saving = true;
      render();
      try {
        await request("series/style-bible", {
          series,
          styleBible: {
            presetId: preset.id,
            title: preset.title,
            content: preset.content,
            enabled: true
          }
        });
        disableStyleBible = false;
        await refresh();
        if (status) status.textContent = `已启用风格圣经《${preset.title}》`;
        return true;
      } catch (error) {
        if (status) status.textContent = "启用风格圣经失败 · " + error.message;
        return false;
      } finally {
        saving = false;
        render();
      }
    },
    drawer,
    closeDrawer() {
      drawer?.close();
    },
    async recordMemeUsage(episodeTitle, refs = []) {
      const memeIds = [
        ...new Set(
          (Array.isArray(refs) ? refs : [])
            .filter((ref) => ref && ref.kind === "meme" && typeof ref.id === "string" && ref.id)
            .map((ref) => ref.id)
        )
      ].slice(0, 10);
      if (!memeIds.length) return false;
      try {
        await request("library/meme-used", {
          series,
          episodeTitle: (String(episodeTitle || "").trim() || "未命名故事").slice(0, 80),
          memeIds
        });
        drawer?.refreshIfOpen();
        return true;
      } catch {
        return false;
      }
    },
    bind() {
      if (!picker) return;
      options();
      picker.addEventListener("change", () => void changeSeries());
      find("#directorPlanLibraryBtn")?.addEventListener("click", () => {
        if (drawer?.isOpen) drawer.close();
        else drawer?.open();
      });
      find("#directorPlanMemeToggle")?.addEventListener("click", () => {
        if (saving || plan.pendingKind) return;
        disableMemes = !disableMemes;
        render();
      });
      find("#directorPlanStyleBibleToggle")?.addEventListener("click", () => {
        if (saving || plan.pendingKind) return;
        const saved = seriesStyleBibles[series];
        if (!saved?.enabled || !saved?.content) {
          drawer?.open("styleBible");
          return;
        }
        disableStyleBible = !disableStyleBible;
        render();
      });
      find("#directorPlanPinnedMemes")?.addEventListener("click", (event) => {
        const btn = event.target?.closest?.("[data-dp-unpin]");
        if (!btn || saving || plan.pendingKind) return;
        pinnedMemes = pinnedMemes.filter((m) => m.id !== btn.dataset.dpUnpin);
        render();
      });
      find("#directorPlanLibraryYes")?.addEventListener("click", () => void accept());
      find("#directorPlanLibraryEdit")?.addEventListener("click", () => {
        const offer = offers[0];
        if (!offer || saving || plan.pendingKind || !drawer) return;
        drawer.openFromOffer(offer, () => {
          offers.shift();
          if (status) status.textContent = "已保存 · " + offer.subject + " / " + offer.facet;
          render();
        });
      });
      find("#directorPlanLibraryNo")?.addEventListener("click", () => {
        if (saving || plan.pendingKind) return;
        offers.shift();
        if (status) status.textContent = "";
        render();
      });
      find("#directorPlanLibrarySkipAll")?.addEventListener("click", () => {
        if (saving || plan.pendingKind) return;
        offers = [];
        if (status) status.textContent = "";
        render();
      });
      drawer?.bind();
    },
    refresh,
    draw,
    setSeries(nextSeries) {
      const clean = String(nextSeries || "").trim();
      if (!clean || clean === series) return false;
      series = clean;
      if (!names.includes(series)) names.push(series);
      try {
        localStorage.setItem("directorPlanSeries", series);
      } catch {}
      disableStyleBible = false;
      offers = [];
      pinnedMemes = [];
      options();
      const targetProfile = seriesMeta[series]?.profile || null;
      const targetBible = seriesStyleBibles[series] || null;
      drawer?.setSeriesProfile(targetProfile);
      drawer?.setStyleBibleInfo(targetBible, styleBiblePresets);
      drawer?.refreshIfOpen();
      drawHeaderButton();
      void refresh();
      return true;
    },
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
    openEngineDraft(engineData) {
      drawer?.openEngineDraft?.(engineData);
    },
    clear() {
      offers = [];
      pinnedMemes = [];
      disableMemes = false;
      disableStyleBible = false;
      if (status) status.textContent = "";
    },
    receive(items = []) {
      const saved = [];
      for (const item of items) {
        if (item.saved) saved.push(item.subject + " / " + item.facet);
        else {
          const media = plan.findMediaById(item.imageId || item.thumbnailMediaId);
          const dataUrl = media?.kind === "video" ? media.thumbnailDataUrl : media?.dataUrl;
          offers.push({ ...item, dataUrl });
        }
      }
      if (status) status.textContent = saved.length ? "已保存 · " + saved.join("、") : "";
      if (saved.length) void refresh();
    }
  };
}

function profilesDiffer(a = {}, b = {}) {
  const norm = (p) => ({
    fixedCharacter: String(p?.fixedCharacter || "").trim(),
    vertical: String(p?.vertical || "").trim(),
    constraints: String(p?.constraints || "").trim(),
    characterArtStyle: String(p?.characterArtStyle || "").trim(),
    aspectRatio: String(p?.aspectRatio || "16:9").trim() || "16:9",
    targetDurationSeconds: Number(p?.targetDurationSeconds) > 0 ? Math.round(Number(p.targetDurationSeconds)) : null
  });
  const na = norm(a);
  const nb = norm(b);
  return (
    na.fixedCharacter !== nb.fixedCharacter ||
    na.vertical !== nb.vertical ||
    na.constraints !== nb.constraints ||
    na.characterArtStyle !== nb.characterArtStyle ||
    na.aspectRatio !== nb.aspectRatio ||
    na.targetDurationSeconds !== nb.targetDurationSeconds
  );
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
