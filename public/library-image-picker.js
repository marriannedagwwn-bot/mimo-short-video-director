// 下游通用「从系列资料库选图」弹窗（2026-12-01）：供分镜角色参考图与分镜画布共用。
// 严格纯内存状态，不写任何浏览器存储。

const PROD_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/iu;
const GIF_IMAGE_RE = /^data:image\/gif;base64,[A-Za-z0-9+/]+=*$/iu;
const VALID_KINDS = new Set(["character", "setting", "meme"]);

export function rankLibraryImageItems(items = [], { matchName = "", preferredKind = "" } = {}) {
  const needle = normalizeKey(matchName);
  const scored = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item || item.deleted || !item.imageUrl) continue;
    const subject = normalizeKey(item.subject);
    const aliases = (item.aliases || []).map(normalizeKey).filter(Boolean);
    const terms = (item.terms || []).map(normalizeKey).filter(Boolean);
    const facet = normalizeKey(item.facet);

    let matchScore = 0;
    if (needle) {
      if (subject === needle || aliases.includes(needle)) matchScore = 100;
      else if (
        subject.includes(needle) ||
        needle.includes(subject) ||
        aliases.some((a) => a.includes(needle) || needle.includes(a))
      ) {
        matchScore = 60;
      } else if (terms.some((t) => t === needle || t.includes(needle) || needle.includes(t))) {
        matchScore = 30;
      }
    }
    const kindScore = preferredKind && item.kind === preferredKind ? 10 : 0;
    const defaultLookScore = item.kind === "character" && facet === "默认形象" ? 5 : 0;
    const alwaysScore = item.alwaysInclude ? 2 : 0;
    scored.push({
      item: { ...item, matched: matchScore > 0 },
      matchScore,
      kindScore,
      defaultLookScore,
      alwaysScore,
      index
    });
  }
  scored.sort(
    (a, b) =>
      b.matchScore - a.matchScore ||
      b.kindScore - a.kindScore ||
      b.defaultLookScore - a.defaultLookScore ||
      b.alwaysScore - a.alwaysScore ||
      a.index - b.index
  );
  return scored.map((entry) => entry.item);
}

export async function ensureProductionImageDataUrl(dataUrl) {
  const value = String(dataUrl || "").trim();
  if (PROD_IMAGE_RE.test(value)) return value;
  if (GIF_IMAGE_RE.test(value)) {
    return rasterizeImageToPng(value);
  }
  throw new Error("参考图格式不受支持（仅支持 PNG/JPEG/WEBP/GIF）");
}

function rasterizeImageToPng(dataUrl) {
  return new Promise((resolve, reject) => {
    if (typeof Image !== "function" || typeof document === "undefined") {
      reject(new Error("当前环境无法转换 GIF 参考图"));
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, img.naturalWidth || img.width || 1);
        canvas.height = Math.max(1, img.naturalHeight || img.height || 1);
        const ctx = canvas.getContext("2d", { alpha: true });
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/png"));
      } catch (err) {
        reject(new Error(err?.message || "GIF 转换 PNG 失败"));
      }
    };
    img.onerror = () => reject(new Error("无法解码 GIF 参考图"));
    img.src = dataUrl;
  });
}

export function openLibraryImagePicker({
  preferredSeries = "默认系列",
  matchName = "",
  preferredKind = "",
  fetcher = (...args) => fetch(...args),
  loadImageDataUrl = null,
  mountRoot = null
} = {}) {
  const doc = mountRoot?.ownerDocument || document;
  const host = mountRoot || doc.body;
  if (!host) return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    let series = String(preferredSeries || "默认系列");
    let seriesList = [series];
    let kindFilter = VALID_KINDS.has(preferredKind) ? preferredKind : "";
    let searchQuery = "";
    let items = [];
    let loading = true;
    let pickingId = "";
    let statusText = "";
    let statusTone = "";

    const backdrop = doc.createElement("div");
    backdrop.className = "modal-backdrop lib-picker-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", matchName ? `为「${matchName}」从系列资料库选图` : "从系列资料库选图");

    function close(result = null) {
      if (settled) return;
      settled = true;
      doc.removeEventListener?.("keydown", onKeyDown);
      backdrop.remove?.();
      resolve(result);
    }

    function onKeyDown(event) {
      if (event.key === "Escape") close(null);
    }

    async function fetchJson(url) {
      const response = await fetcher(url);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || `请求失败（${response.status}）`);
      }
      return data;
    }

    async function defaultLoadImage(url) {
      const response = await fetcher(url);
      if (!response.ok) throw new Error(`读取图片失败（${response.status}）`);
      const blob = await response.blob();
      return new Promise((res, rej) => {
        const reader = new FileReader();
        reader.onload = () => res(String(reader.result || ""));
        reader.onerror = () => rej(new Error("读取图片内容失败"));
        reader.readAsDataURL(blob);
      });
    }

    async function loadItems(targetSeries = series) {
      loading = true;
      statusText = "";
      statusTone = "";
      render();
      try {
        const res = await fetchJson(
          `/api/director-agent/plan/library/items?series=${encodeURIComponent(targetSeries)}&withImage=1`
        );
        if (settled || targetSeries !== series) return;
        const raw = Array.isArray(res.items) ? res.items : [];
        items = rankLibraryImageItems(raw, { matchName, preferredKind });
      } catch (error) {
        if (settled) return;
        items = [];
        statusText = `加载资料库失败 · ${error.message}`;
        statusTone = "error";
      } finally {
        if (!settled) {
          loading = false;
          render();
        }
      }
    }

    async function init() {
      render();
      try {
        const res = await fetchJson("/api/director-agent/plan/series");
        if (settled) return;
        if (Array.isArray(res.series) && res.series.length) {
          seriesList = res.series;
          if (!seriesList.includes(series)) series = seriesList[0];
        }
      } catch {
        // Fallback to preferredSeries when series listing fails.
      }
      await loadItems(series);
    }

    function filteredItems() {
      const q = searchQuery.trim().toLowerCase();
      return items.filter((item) => {
        if (kindFilter && item.kind !== kindFilter) return false;
        if (!q) return true;
        const haystack = [
          item.subject,
          item.facet,
          item.detail,
          ...(item.aliases || []),
          ...(item.terms || []),
          item.meme?.scene
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
        return haystack.includes(q);
      });
    }

    async function pickItem(item) {
      if (settled || pickingId || !item?.imageUrl) return;
      pickingId = item.id;
      statusText = `正在读取「${item.subject} · ${item.facet}」…`;
      statusTone = "";
      render();
      try {
        const loader = loadImageDataUrl || defaultLoadImage;
        const rawDataUrl = await loader(item.imageUrl);
        const dataUrl = await ensureProductionImageDataUrl(rawDataUrl);
        close({
          series: item.series || series,
          id: item.id,
          kind: item.kind,
          subject: item.subject,
          facet: item.facet,
          detail: item.detail || "",
          imageName: item.imageName || `${item.subject}-${item.facet}.png`,
          imageUrl: item.imageUrl,
          dataUrl
        });
      } catch (error) {
        if (settled) return;
        pickingId = "";
        statusText = `读取图片失败 · ${error.message}`;
        statusTone = "error";
        render();
      }
    }

    function renderGrid(visible) {
      if (loading) return `<p class="lib-picker-empty">正在读取系列参考图…</p>`;
      if (!visible.length) {
        if (kindFilter && items.length) {
          return `<div class="lib-picker-empty">
            <p>当前分类下没有带图资料。</p>
            <button type="button" class="outline-button" data-lib-picker-kind="">查看全部类别 (${items.length})</button>
          </div>`;
        }
        return `<p class="lib-picker-empty">当前系列暂无可用的带图资料；可先在右下角「导演助手 → 资料库」上传参考图。</p>`;
      }
      return `<div class="lib-picker-grid">${visible
        .map((item) => {
          const kindLabel = ({ character: "人物", setting: "设定", meme: "梗" })[item.kind] || "资料";
          const busyCard = pickingId === item.id;
          return `<button type="button" class="lib-picker-card${item.matched ? " is-matched" : ""}" data-lib-picker-pick="${escapeHtml(item.id)}"${pickingId ? " disabled" : ""}>
            <div class="lib-picker-thumb"><img src="${escapeHtml(item.imageUrl)}" alt="" loading="lazy"></div>
            <div class="lib-picker-meta">
              <div class="lib-picker-card-top">
                <span class="lib-picker-kind">${escapeHtml(kindLabel)}</span>
                ${item.matched ? `<span class="lib-picker-match">推荐匹配</span>` : ""}
              </div>
              <strong>${escapeHtml(item.subject)} · ${escapeHtml(item.facet)}</strong>
              <small>${escapeHtml(truncate(item.detail || item.meme?.scene || "", 60))}</small>
              <span class="lib-picker-cta">${busyCard ? "读取中…" : "采用此图"}</span>
            </div>
          </button>`;
        })
        .join("")}</div>`;
    }

    function render() {
      const visible = filteredItems();
      const seriesOptions = [...new Set([series, ...seriesList])]
        .map((name) => `<option value="${escapeHtml(name)}"${name === series ? " selected" : ""}>${escapeHtml(name)}</option>`)
        .join("");
      const kindTabs = [
        ["", `全部 (${items.length})`],
        ["character", `人物 (${items.filter((x) => x.kind === "character").length})`],
        ["setting", `设定 (${items.filter((x) => x.kind === "setting").length})`],
        ["meme", `梗 (${items.filter((x) => x.kind === "meme").length})`]
      ]
        .map(
          ([k, label]) =>
            `<button type="button" class="lib-picker-tab${kindFilter === k ? " is-active" : ""}" data-lib-picker-kind="${k}">${escapeHtml(label)}</button>`
        )
        .join("");

      const title = matchName ? `为「${matchName}」从系列资料库选图` : "从系列资料库选图";
      const statusHtml = statusText
        ? `<p class="lib-picker-status${statusTone ? ` is-${escapeHtml(statusTone)}` : ""}" role="status">${escapeHtml(statusText)}</p>`
        : "";

      backdrop.innerHTML = `<div class="modal lib-picker-modal">
        <div class="lib-picker-head">
          <div>
            <strong>${escapeHtml(title)}</strong>
            <small>直接采用资料库里已存好的人物/场景参考图</small>
          </div>
          <button type="button" class="icon-button" data-lib-picker-close aria-label="关闭选图弹窗">×</button>
        </div>
        <div class="lib-picker-toolbar">
          <label class="lib-picker-series">系列
            <select data-lib-picker-series aria-label="选择故事系列">${seriesOptions}</select>
          </label>
          <div class="lib-picker-tabs" role="tablist">${kindTabs}</div>
          <input type="search" class="lib-picker-search" data-lib-picker-search value="${escapeHtml(searchQuery)}" placeholder="搜角色、造型或关键词…">
        </div>
        ${statusHtml}
        <div class="lib-picker-scroll">${renderGrid(visible)}</div>
      </div>`;
    }

    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) {
        close(null);
        return;
      }
      const closeBtn = event.target?.closest?.("[data-lib-picker-close]");
      if (closeBtn) {
        close(null);
        return;
      }
      const tabBtn = event.target?.closest?.("[data-lib-picker-kind]");
      if (tabBtn) {
        kindFilter = tabBtn.dataset.libPickerKind || "";
        render();
        return;
      }
      const cardBtn = event.target?.closest?.("[data-lib-picker-pick]");
      if (cardBtn) {
        const chosen = items.find((item) => item.id === cardBtn.dataset.libPickerPick);
        if (chosen) void pickItem(chosen);
      }
    });

    backdrop.addEventListener("change", (event) => {
      if (event.target?.dataset?.libPickerSeries !== undefined) {
        series = event.target.value || "默认系列";
        void loadItems(series);
      }
    });

    backdrop.addEventListener("input", (event) => {
      if (event.target?.dataset?.libPickerSearch !== undefined) {
        searchQuery = event.target.value || "";
        const scrollEl = backdrop.querySelector?.(".lib-picker-scroll");
        if (scrollEl) scrollEl.innerHTML = renderGrid(filteredItems());
        else render();
      }
    });

    doc.addEventListener?.("keydown", onKeyDown);
    host.append(backdrop);
    void init();
  });
}

function normalizeKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFKC");
}

function truncate(text, max) {
  const s = String(text || "").trim().replace(/\s+/gu, " ");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
