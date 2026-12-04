// 系列资料与梗库管理抽屉：查看、筛选、手动新建/编辑、常驻设置、归档/软删与恢复、系列默认创作宇宙。
// 严格纯内存状态，不写入任何浏览器存储。

const VALID_KINDS = new Set(["character", "setting", "meme"]);

export function createPlanLibraryDrawer({
  container,
  request,
  getSeries,
  getCreatorContext = () => ({}),
  applyCreatorProfile = () => {},
  getPinnedMemeIds = () => [],
  togglePinnedMeme = () => ({ ok: true }),
  isDisabledMemes = () => false,
  onDataChanged = () => {},
  onVisibilityChange = () => {},
  onMemeChanged = () => {},
  prepareImageFile = null,
  confirm = (msg) => (typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(msg) : true)
}) {
  let open = false;
  let loading = false;
  let busy = false;
  let activeTab = "character";
  let searchQuery = "";
  let includeArchived = false;
  let mode = "list";
  let items = [];
  let seriesProfile = null;
  let statusText = "";
  let statusTone = "";
  let form = null;
  let onOfferSaved = null;
  let bound = false;

  function setStatus(text, tone = "") {
    statusText = String(text || "");
    statusTone = tone;
  }

  function currentSeries() {
    return String(getSeries() || "默认系列");
  }

  function isItemActive(item) {
    return !item.deleted && !(item.kind === "meme" && item.meme?.status === "archived");
  }

  function tabCount(kind) {
    return items.filter((item) => item.kind === kind && isItemActive(item)).length;
  }

  function filteredItems() {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (item.kind !== activeTab) return false;
      if (!includeArchived && !isItemActive(item)) return false;
      if (!q) return true;
      const haystack = [
        item.subject,
        item.facet,
        item.detail,
        item.source,
        ...(item.terms || []),
        ...(item.aliases || []),
        item.meme?.origin,
        item.meme?.scene,
        item.meme?.title,
        item.meme?.videoName
      ]
        .filter(Boolean)
        .join("\n")
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  async function loadItems() {
    if (!container) return;
    loading = true;
    draw();
    try {
      const series = currentSeries();
      const query = `library/items?series=${encodeURIComponent(series)}&includeArchived=${includeArchived ? "1" : "0"}`;
      const res = await request(query);
      if (series !== currentSeries()) return;
      items = Array.isArray(res.items) ? res.items : [];
    } catch (error) {
      setStatus(`加载资料库失败 · ${error.message}`, "error");
    } finally {
      loading = false;
      draw();
    }
  }

  function setDrawerVisible(nextOpen) {
    open = Boolean(nextOpen);
    if (container) {
      container.classList.toggle("hidden", !open);
      container.setAttribute("aria-hidden", open ? "false" : "true");
    }
    onVisibilityChange(open);
  }

  function openList(tab) {
    if (VALID_KINDS.has(tab)) activeTab = tab;
    mode = "list";
    form = null;
    onOfferSaved = null;
    setStatus("");
    setDrawerVisible(true);
    void loadItems();
  }

  function close() {
    mode = "list";
    form = null;
    onOfferSaved = null;
    setDrawerVisible(false);
    draw();
  }

  function openCreate(kind = activeTab, preset = {}) {
    const targetKind = VALID_KINDS.has(kind) ? kind : "character";
    activeTab = targetKind;
    mode = "form";
    onOfferSaved = null;
    setStatus("");
    form = {
      isEdit: false,
      expectedId: "",
      kind: targetKind,
      subject: preset.subject || "",
      facet: preset.facet !== undefined
        ? preset.facet
        : targetKind === "meme" ? "用梗" : targetKind === "character" ? "默认形象" : "",
      detail: "",
      source: "",
      termsText: "",
      aliasesText: "",
      alwaysInclude: false,
      origin: "作者提供",
      scene: "",
      url: "",
      initialUrl: "",
      title: "",
      videoName: "",
      status: "active",
      imageAction: "clear",
      imageName: "",
      dataUrl: "",
      previewUrl: "",
      conflict: null
    };
    setDrawerVisible(true);
    draw();
  }

  function openCreateForCharacter(subject) {
    const cleanSubject = String(subject || "").trim();
    const hasDefaultLook = items.some(
      (item) => !item.deleted && item.kind === "character" && item.subject === cleanSubject && item.facet === "默认形象"
    );
    openCreate("character", {
      subject: cleanSubject,
      facet: hasDefaultLook ? "" : "默认形象"
    });
  }

  function openEdit(item) {
    if (!item) return;
    activeTab = VALID_KINDS.has(item.kind) ? item.kind : "character";
    mode = "form";
    onOfferSaved = null;
    setStatus("");
    form = {
      isEdit: true,
      expectedId: item.id,
      kind: item.kind,
      subject: item.subject || "",
      facet: item.kind === "meme" ? "用梗" : (item.facet || ""),
      detail: item.detail || "",
      source: item.source || "",
      termsText: (item.terms || []).join("、"),
      aliasesText: (item.aliases || []).join("、"),
      alwaysInclude: Boolean(item.alwaysInclude),
      origin: item.meme?.origin || "作者提供",
      scene: item.meme?.scene || "",
      url: item.meme?.url || "",
      initialUrl: item.meme?.url || "",
      title: item.meme?.title || "",
      videoName: item.meme?.videoName || "",
      status: item.meme?.status || "active",
      imageAction: item.imageUrl ? "keep" : "clear",
      imageName: item.imageName || "",
      dataUrl: "",
      previewUrl: item.imageUrl || "",
      conflict: null
    };
    setDrawerVisible(true);
    draw();
  }

  function openFromOffer(offer, onSaved) {
    if (!offer) return;
    const targetKind = VALID_KINDS.has(offer.kind) ? offer.kind : "character";
    activeTab = targetKind;
    mode = "form";
    onOfferSaved = typeof onSaved === "function" ? onSaved : null;
    setStatus("");
    form = {
      isEdit: false,
      expectedId: "",
      kind: targetKind,
      subject: offer.subject || "",
      facet: targetKind === "meme" ? "用梗" : (offer.facet || ""),
      detail: offer.detail || "",
      source: offer.source || "",
      termsText: Array.isArray(offer.terms) ? offer.terms.join("、") : "",
      aliasesText: Array.isArray(offer.aliases) ? offer.aliases.join("、") : "",
      alwaysInclude: Boolean(offer.alwaysInclude),
      origin: offer.meme?.origin || "作者提供",
      scene: offer.meme?.scene || "",
      url: offer.meme?.url || "",
      initialUrl: offer.meme?.url || "",
      title: offer.meme?.title || "",
      videoName: offer.meme?.videoName || "",
      status: "active",
      imageAction: offer.dataUrl ? "replace" : (offer.previousImage ? "keep" : "clear"),
      imageName: offer.imageName || offer.previousImage || "",
      dataUrl: offer.dataUrl || "",
      previewUrl: offer.dataUrl || "",
      conflict: null
    };
    setDrawerVisible(true);
    draw();
  }

  function buildSavePayload(overwrite = false) {
    const kind = VALID_KINDS.has(form.kind) ? form.kind : "character";
    const subject = form.subject.trim();
    const facet = kind === "meme" ? "用梗" : form.facet.trim();
    const detail = form.detail.trim();
    const terms = splitWords(form.termsText);
    const aliases = kind === "character" ? splitWords(form.aliasesText) : [];
    const payload = {
      series: currentSeries(),
      ...(form.expectedId ? { expectedId: form.expectedId } : {}),
      kind,
      subject,
      facet,
      detail,
      source: form.source.trim() || detail,
      terms,
      aliases,
      alwaysInclude: kind === "meme" ? false : Boolean(form.alwaysInclude),
      imageAction: form.imageAction,
      ...(form.imageAction === "replace" ? { dataUrl: form.dataUrl, imageName: form.imageName } : {}),
      ...(overwrite ? { overwrite: true } : {})
    };
    if (kind === "meme") {
      const nextUrl = form.url.trim();
      payload.meme = {
        origin: form.origin.trim() || "作者提供",
        scene: form.scene.trim(),
        url: nextUrl,
        ...(form.videoName ? { videoName: form.videoName } : {}),
        ...(nextUrl && nextUrl === form.initialUrl && form.title ? { title: form.title } : {}),
        status: form.status || "active"
      };
    }
    return payload;
  }

  function syncFormDomInputs() {
    if (!container || mode !== "form" || !form) return;
    const val = (name) => container.querySelector(`[data-dpl-field="${name}"]`)?.value;
    const checked = (name) => Boolean(container.querySelector(`[data-dpl-field="${name}"]`)?.checked);
    if (val("kind") !== undefined) form.kind = val("kind");
    if (val("subject") !== undefined) form.subject = val("subject");
    if (form.kind === "meme") form.facet = "用梗";
    else if (val("facet") !== undefined) form.facet = val("facet");
    if (val("detail") !== undefined) form.detail = val("detail");
    if (val("termsText") !== undefined) form.termsText = val("termsText");
    if (val("aliasesText") !== undefined) form.aliasesText = val("aliasesText");
    if (container.querySelector('[data-dpl-field="alwaysInclude"]')) {
      form.alwaysInclude = checked("alwaysInclude");
    }
    if (val("origin") !== undefined) form.origin = val("origin");
    if (val("scene") !== undefined) form.scene = val("scene");
    if (val("url") !== undefined) form.url = val("url");
    if (val("status") !== undefined) form.status = val("status");
  }

  async function submitForm(overwrite = false) {
    if (busy || !form) return;
    syncFormDomInputs();
    const payload = buildSavePayload(overwrite);
    if (!payload.subject || !payload.facet || !payload.detail) {
      setStatus("名称、栏位与详细内容不能为空。", "error");
      draw();
      return;
    }
    if (payload.kind === "meme") {
      if (!payload.meme.scene) {
        setStatus("请填写这个梗的适用情境。", "error");
        draw();
        return;
      }
      if (!payload.terms.length) {
        setStatus("请填写至少 1 个可用于剧情召回的检索词。", "error");
        draw();
        return;
      }
    }
    busy = true;
    setStatus("");
    draw();
    try {
      const res = await request("library/save", payload);
      if (res.conflict) {
        form.conflict = res.existing || { subject: payload.subject, facet: payload.facet, detail: "" };
        setStatus("目标槽位已存在资料，请确认是否覆盖/合并。", "warn");
        return;
      }
      const savedItem = res.item;
      const expectedId = form.expectedId;
      const offerDone = onOfferSaved;
      mode = "list";
      form = null;
      onOfferSaved = null;
      activeTab = savedItem?.kind || payload.kind;
      setStatus(`已保存 · ${savedItem?.subject || payload.subject} / ${savedItem?.facet || payload.facet}`, "ok");
      if (expectedId) {
        if (savedItem?.kind === "meme" && savedItem?.meme?.status !== "archived") {
          onMemeChanged({ oldId: expectedId, item: savedItem });
        } else {
          onMemeChanged({ oldId: expectedId, removed: true });
        }
      }
      if (offerDone) offerDone(savedItem);
      await loadItems();
      await onDataChanged();
    } catch (error) {
      setStatus(`保存失败 · ${error.message}`, "error");
    } finally {
      busy = false;
      draw();
    }
  }

  async function mutateItem(action, item) {
    if (busy || !item) return;
    if (action === "toggle-pin") {
      const outcome = togglePinnedMeme(item);
      if (outcome && outcome.ok === false) {
        setStatus(outcome.error || "本集必用梗数量已达上限", "warn");
      } else {
        setStatus("");
      }
      draw();
      return;
    }

    busy = true;
    setStatus("");
    draw();
    try {
      if (action === "toggle-always") {
        const res = await request("library/save", {
          series: currentSeries(),
          expectedId: item.id,
          kind: item.kind,
          subject: item.subject,
          facet: item.facet,
          detail: item.detail,
          source: item.source || item.detail,
          terms: item.terms || [],
          aliases: item.aliases || [],
          alwaysInclude: !item.alwaysInclude,
          imageAction: "keep"
        });
        if (res.conflict) {
          setStatus("这条资料刚被更新，已刷新最新内容。", "warn");
        } else {
          setStatus(item.alwaysInclude ? `已取消常驻 · ${item.subject}` : `已设为常驻 · ${item.subject}`, "ok");
        }
      } else if (action === "archive-meme" || action === "unarchive-meme") {
        const nextStatus = action === "archive-meme" ? "archived" : "active";
        const res = await request("library/save", {
          series: currentSeries(),
          expectedId: item.id,
          kind: "meme",
          subject: item.subject,
          facet: "用梗",
          detail: item.detail,
          source: item.source || item.detail,
          terms: item.terms || [],
          aliases: [],
          alwaysInclude: false,
          meme: {
            origin: item.meme?.origin || "作者提供",
            scene: item.meme?.scene || "",
            url: item.meme?.url || "",
            status: nextStatus
          },
          imageAction: "keep"
        });
        if (res.conflict) {
          setStatus("这条梗刚被更新，已刷新最新内容。", "warn");
        } else {
          if (nextStatus === "archived") onMemeChanged({ oldId: item.id, removed: true });
          setStatus(nextStatus === "archived" ? `已归档 · ${item.subject}` : `已恢复启用 · ${item.subject}`, "ok");
        }
      } else if (action === "delete") {
        if (!confirm(`确定删除「${item.subject} · ${item.facet}」吗？（可在「显示已归档/已删」中恢复）`)) {
          return;
        }
        await request("library/delete", { series: currentSeries(), id: item.id });
        if (item.kind === "meme") onMemeChanged({ oldId: item.id, removed: true });
        setStatus(`已删除 · ${item.subject} / ${item.facet}`, "ok");
      } else if (action === "restore") {
        let res = await request("library/restore", { series: currentSeries(), id: item.id });
        if (res.conflict) {
          if (!confirm(`槽位「${item.subject} · ${item.facet}」已有新资料，是否覆盖恢复？`)) {
            setStatus("已取消恢复。", "warn");
            return;
          }
          res = await request("library/restore", { series: currentSeries(), id: item.id, overwrite: true });
        }
        setStatus(`已恢复 · ${item.subject} / ${item.facet}`, "ok");
      }
      await loadItems();
      await onDataChanged();
    } catch (error) {
      setStatus(`操作失败 · ${error.message}`, "error");
    } finally {
      busy = false;
      draw();
    }
  }

  async function handleProfileAction(action) {
    if (busy) return;
    const series = currentSeries();
    if (action === "apply-profile") {
      if (!seriesProfile) return;
      applyCreatorProfile(seriesProfile);
      setStatus("已将本系列默认创作宇宙载入主页右侧。", "ok");
      draw();
      return;
    }
    busy = true;
    setStatus("");
    draw();
    try {
      if (action === "save-profile") {
        const res = await request("series/profile", { series, profile: getCreatorContext() });
        seriesProfile = res.profile;
        setStatus("已保存为本系列默认创作宇宙。", "ok");
      } else if (action === "clear-profile") {
        await request("series/profile", { series, profile: null });
        seriesProfile = null;
        setStatus("已清除本系列默认创作宇宙。", "ok");
      }
      await onDataChanged();
    } catch (error) {
      setStatus(`系列设定保存失败 · ${error.message}`, "error");
    } finally {
      busy = false;
      draw();
    }
  }

  async function applyImageFile(file) {
    if (!file || !form || busy) return;
    if (typeof prepareImageFile !== "function") {
      setStatus("当前环境不支持读取图片文件。", "error");
      draw();
      return;
    }
    busy = true;
    setStatus("");
    draw();
    try {
      const { dataUrl, name } = await prepareImageFile(file);
      form.imageAction = "replace";
      form.dataUrl = dataUrl;
      form.previewUrl = dataUrl;
      form.imageName = name || file.name || "资料图";
      setStatus(`已读取图片：${form.imageName}`, "ok");
    } catch (error) {
      setStatus(error.message || "图片处理失败", "error");
    } finally {
      busy = false;
      draw();
    }
  }

  function draw() {
    if (!container) return;
    if (!open) {
      container.innerHTML = "";
      return;
    }
    const series = currentSeries();
    const disabledAll = busy || loading;
    const statusHtml = statusText
      ? `<p class="dp-lib-status${statusTone ? ` is-${escapeHtml(statusTone)}` : ""}" role="status">${escapeHtml(statusText)}</p>`
      : "";

    const headerHtml = `<div class="dp-lib-head">
      <div class="dp-lib-title">
        <strong>系列资料与梗库 · ${escapeHtml(series)}</strong>
        <small>独立存储在服务端 SQLite，跨集复用</small>
      </div>
      <div class="dp-lib-head-actions">
        <button type="button" class="outline-button" data-dpl-action="refresh"${disabledAll ? " disabled" : ""}>刷新</button>
        <button type="button" class="icon-button" data-dpl-action="close" aria-label="关闭资料库">×</button>
      </div>
    </div>`;

    const profileSummary = formatProfileSummary(seriesProfile);
    const profileHtml = `<section class="dp-lib-profile-bar">
      <div class="dp-lib-profile-copy">
        <span class="dp-lib-profile-label">系列默认创作宇宙</span>
        <small>${escapeHtml(profileSummary)}</small>
      </div>
      <div class="dp-lib-profile-actions">
        <button type="button" class="outline-button" data-dpl-action="save-profile"${disabledAll ? " disabled" : ""}>存为系列默认</button>
        <button type="button" class="outline-button" data-dpl-action="apply-profile"${disabledAll || !seriesProfile ? " disabled" : ""}>载入右侧</button>
        <button type="button" class="text-button" data-dpl-action="clear-profile"${disabledAll || !seriesProfile ? " disabled" : ""}>清除</button>
      </div>
    </section>`;

    const bodyHtml = mode === "form" && form
      ? formHtml(disabledAll)
      : listHtml(disabledAll);

    container.innerHTML = `${headerHtml}${profileHtml}${statusHtml}${bodyHtml}`;
  }

  function listHtml(disabledAll) {
    const pinnedSet = new Set(getPinnedMemeIds());
    const tabs = [
      ["character", `人物 (${tabCount("character")})`],
      ["setting", `设定 (${tabCount("setting")})`],
      ["meme", `梗 (${tabCount("meme")})`]
    ]
      .map(([kind, label]) => `<button type="button" class="dp-lib-tab${activeTab === kind ? " is-active" : ""}" data-dpl-tab="${kind}" role="tab" aria-selected="${activeTab === kind}">${escapeHtml(label)}</button>`)
      .join("");

    const list = filteredItems();
    const cardsHtml = loading
      ? `<p class="dp-lib-empty">正在读取本系列资料…</p>`
      : renderListBody(list, pinnedSet, disabledAll);

    const memeHint = activeTab === "meme" && isDisabledMemes()
      ? `<p class="dp-lib-hint">当前已设为「梗：本集不用」，本轮规划暂不会主动送入任何梗。</p>`
      : "";

    return `<div class="dp-lib-toolbar">
      <div class="dp-lib-tabs" role="tablist">${tabs}</div>
      <div class="dp-lib-filters">
        <input type="search" class="dp-lib-search" data-dpl-search value="${escapeHtml(searchQuery)}" placeholder="搜索名称、设定、梗或检索词…">
        <label class="dp-lib-check"><input type="checkbox" data-dpl-toggle-archived${includeArchived ? " checked" : ""}> 显示已归档/已删</label>
        <button type="button" class="outline-button dp-lib-new-btn" data-dpl-action="new"${disabledAll ? " disabled" : ""}>+ 新建</button>
      </div>
    </div>
    ${memeHint}
    <div class="dp-lib-scroll">${cardsHtml}</div>`;
  }

  function renderListBody(list, pinnedSet, disabledAll) {
    if (!list.length) {
      return `<p class="dp-lib-empty">${searchQuery.trim() ? "没有匹配当前搜索词的条目。" : "这一栏还没有资料；聊天中介绍或点「+ 新建」即可加入。"}</p>`;
    }
    if (activeTab !== "character") {
      return `<ul class="dp-lib-list">${list.map((item) => cardHtml(item, pinnedSet, disabledAll)).join("")}</ul>`;
    }
    const groups = new Map();
    for (const item of list) {
      const key = item.subject || "未命名人物";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    const rankSlot = (row) => {
      if (row.deleted) return 3;
      if (row.facet === "默认形象") return 0;
      if (row.imageUrl) return 1;
      return 2;
    };
    const groupHtml = [...groups.entries()].map(([subject, rows]) => {
      const sorted = [...rows].sort((a, b) => rankSlot(a) - rankSlot(b));
      const photoCount = sorted.filter((row) => !row.deleted && row.imageUrl).length;
      const countLabel = photoCount > 0 ? `${photoCount} 套造型图 · ${sorted.length} 条` : `${sorted.length} 条`;
      const aliases = [...new Set(sorted.flatMap((row) => row.aliases || []))];
      const aliasTags = aliases.map((a) => `<span class="dp-lib-tag is-alias">别名：${escapeHtml(a)}</span>`).join("");
      return `<section class="dp-lib-char-group">
        <header class="dp-lib-char-group-head">
          <div class="dp-lib-char-group-title">
            <strong>${escapeHtml(subject)}</strong>
            <span class="dp-lib-badge">${escapeHtml(countLabel)}</span>
            ${aliasTags}
          </div>
          <button type="button" class="outline-button dp-lib-add-look" data-dpl-action="add-look" data-dpl-subject="${escapeHtml(subject)}"${disabledAll ? " disabled" : ""}>+ 添加新造型</button>
        </header>
        <ul class="dp-lib-char-slots">${sorted.map((item) => cardHtml(item, pinnedSet, disabledAll, { grouped: true })).join("")}</ul>
      </section>`;
    }).join("");
    return `<div class="dp-lib-char-groups">${groupHtml}</div>`;
  }

  function cardHtml(item, pinnedSet, disabledAll, { grouped = false } = {}) {
    const isDeleted = Boolean(item.deleted);
    const isArchived = !isDeleted && item.kind === "meme" && item.meme?.status === "archived";
    const isPinned = item.kind === "meme" && pinnedSet.has(item.id);
    const badges = [];
    if (isDeleted) badges.push(`<span class="dp-lib-badge is-deleted">已删</span>`);
    else if (isArchived) badges.push(`<span class="dp-lib-badge is-archived">已归档</span>`);
    if (item.kind !== "meme" && item.alwaysInclude) badges.push(`<span class="dp-lib-badge is-always">常驻</span>`);
    if (item.kind === "meme") {
      const count = Number(item.meme?.useCount) || 0;
      const last = item.meme?.lastEpisodeTitle ? ` · ${item.meme.lastEpisodeTitle}` : "";
      badges.push(`<span class="dp-lib-badge">${count > 0 ? escapeHtml(`已用 ${count} 次${last}`) : "未使用"}</span>`);
      if (isPinned) badges.push(`<span class="dp-lib-badge is-pinned">本集必用</span>`);
    }

    const thumb = item.imageUrl
      ? `<a class="dp-lib-thumb" href="${escapeHtml(item.imageUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(item.imageUrl)}" alt="" loading="lazy"></a>`
      : "";

    const memeDetails = item.kind === "meme"
      ? `<div class="dp-lib-meme-meta">
          <small>适用情境 · ${escapeHtml(item.meme?.scene || "未填写")}</small>
          <small>出处 · ${escapeHtml([item.meme?.origin, item.meme?.videoName].filter(Boolean).join(" · ") || "作者提供")}${/^https?:\/\//iu.test(item.meme?.url || "") ? ` · <a href="${escapeHtml(item.meme.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.meme.title || "打开链接")}</a>` : ""}</small>
        </div>`
      : "";

    const tags = [
      ...(grouped ? [] : (item.aliases || []).map((a) => `<span class="dp-lib-tag is-alias">别名：${escapeHtml(a)}</span>`)),
      ...(item.terms || []).map((t) => `<span class="dp-lib-tag">${escapeHtml(t)}</span>`)
    ].join("");

    let actions = "";
    if (isDeleted) {
      actions = `<button type="button" class="outline-button" data-dpl-action="restore" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>恢复</button>`;
    } else if (isArchived) {
      actions = `
        <button type="button" class="outline-button" data-dpl-action="unarchive-meme" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>恢复启用</button>
        <button type="button" class="text-button is-danger" data-dpl-action="delete" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>删除</button>
      `;
    } else if (item.kind === "meme") {
      actions = `
        <button type="button" class="outline-button${isPinned ? " is-active" : ""}" data-dpl-action="toggle-pin" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>${isPinned ? "取消必用" : "本集必用"}</button>
        <button type="button" class="outline-button" data-dpl-action="edit" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>编辑</button>
        <button type="button" class="outline-button" data-dpl-action="archive-meme" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>归档</button>
        <button type="button" class="text-button is-danger" data-dpl-action="delete" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>删除</button>
      `;
    } else {
      actions = `
        <button type="button" class="outline-button${item.alwaysInclude ? " is-active" : ""}" data-dpl-action="toggle-always" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>${item.alwaysInclude ? "取消常驻" : "设为常驻"}</button>
        <button type="button" class="outline-button" data-dpl-action="edit" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>编辑</button>
        <button type="button" class="text-button is-danger" data-dpl-action="delete" data-dpl-id="${escapeHtml(item.id)}"${disabledAll ? " disabled" : ""}>删除</button>
      `;
    }

    return `<li class="dp-lib-card${isDeleted ? " is-deleted" : isArchived ? " is-archived" : ""}">
      <div class="dp-lib-card-main">
        ${thumb}
        <div class="dp-lib-card-copy">
          <div class="dp-lib-card-head">
            <strong>${grouped ? escapeHtml(item.facet) : `${escapeHtml(item.subject)} · ${escapeHtml(item.facet)}`}</strong>
            <div class="dp-lib-badges">${badges.join("")}</div>
          </div>
          <p class="dp-lib-detail">${escapeHtml(item.detail)}</p>
          ${memeDetails}
          ${tags ? `<div class="dp-lib-tags">${tags}</div>` : ""}
        </div>
      </div>
      <div class="dp-lib-card-actions">${actions}</div>
    </li>`;
  }

  function formHtml(disabledAll) {
    const isMeme = form.kind === "meme";
    const isChar = form.kind === "character";
    const conflictHtml = form.conflict
      ? `<div class="dp-lib-conflict">
          <strong>槽位已有资料：${escapeHtml(form.conflict.subject || form.subject)} · ${escapeHtml(form.conflict.facet || form.facet)}</strong>
          ${form.conflict.detail ? `<small>${escapeHtml(form.conflict.detail)}</small>` : ""}
          <div class="dp-lib-conflict-actions">
            <button type="button" class="outline-button dp-lib-yes" data-dpl-action="save-overwrite"${disabledAll ? " disabled" : ""}>确认覆盖/合并</button>
          </div>
        </div>`
      : "";

    const previewHtml = form.previewUrl
      ? `<div class="dp-lib-img-preview">
          <img src="${escapeHtml(form.previewUrl)}" alt="">
          <span>${escapeHtml(form.imageName || "已附图片")}</span>
          <button type="button" class="text-button" data-dpl-action="clear-image"${disabledAll ? " disabled" : ""}>清除图片</button>
        </div>`
      : `<span class="dp-lib-img-empty">未附带图片（可选，支持选文件或直接 Ctrl/Cmd+V 粘贴）</span>`;

    return `<form class="dp-lib-form" data-dpl-form>
      <div class="dp-lib-form-head">
        <strong>${form.isEdit ? "编辑资料" : onOfferSaved ? "调整后再保存" : "新建系列资料"}</strong>
        <button type="button" class="text-button" data-dpl-action="cancel-form"${disabledAll ? " disabled" : ""}>← 返回列表</button>
      </div>
      <div class="dp-lib-form-grid">
        <label class="field">
          <span>类别</span>
          <select data-dpl-field="kind"${disabledAll ? " disabled" : ""}>
            <option value="character"${form.kind === "character" ? " selected" : ""}>人物资料</option>
            <option value="setting"${form.kind === "setting" ? " selected" : ""}>剧情设定</option>
            <option value="meme"${form.kind === "meme" ? " selected" : ""}>系列梗</option>
          </select>
        </label>
        <label class="field">
          <span>${isMeme ? "梗名" : "主题 / 人物名"}</span>
          <input type="text" data-dpl-field="subject" maxlength="80" value="${escapeHtml(form.subject)}" placeholder="${isMeme ? "如：爻光摇茶" : "如：星 / 社区猫咖"}"${disabledAll ? " disabled" : ""}>
        </label>
        <label class="field">
          <span>栏位</span>
          <input type="text" data-dpl-field="facet" maxlength="80" value="${escapeHtml(isMeme ? "用梗" : form.facet)}" placeholder="如：默认形象 / 睡衣版 / 学生服版"${isMeme || disabledAll ? " disabled" : ""}>
        </label>
      </div>
      ${isChar ? `<div class="dp-lib-facet-chips" aria-label="常用栏位预设">
        <span class="dp-lib-facet-label">常用栏位：</span>
        ${["默认形象", "睡衣版", "学生服版", "便服版", "性格与关系"].map((preset) =>
          `<button type="button" class="dp-lib-facet-chip${form.facet === preset ? " is-active" : ""}" data-dpl-facet-preset="${escapeHtml(preset)}"${disabledAll ? " disabled" : ""}>${escapeHtml(preset)}</button>`
        ).join("")}
      </div>` : ""}
      <label class="field">
        <span>${isMeme ? "可以怎么演 / 怎么说" : "完整设定内容"}</span>
        <textarea data-dpl-field="detail" rows="3" maxlength="700" placeholder="${isMeme ? "具体怎么融入动作或对白…" : "完整独立的一条设定，方便后续跨集复用…"}"${disabledAll ? " disabled" : ""}>${escapeHtml(form.detail)}</textarea>
      </label>
      ${isMeme ? `
        <label class="field">
          <span>适用情境（必填）</span>
          <input type="text" data-dpl-field="scene" maxlength="500" value="${escapeHtml(form.scene)}" placeholder="什么处境下会想到用这个梗？"${disabledAll ? " disabled" : ""}>
        </label>
        <div class="dp-lib-form-grid">
          <label class="field">
            <span>出处说明</span>
            <input type="text" data-dpl-field="origin" maxlength="300" value="${escapeHtml(form.origin)}" placeholder="作者提供 / 联动来源"${disabledAll ? " disabled" : ""}>
          </label>
          <label class="field">
            <span>出处链接（可选）</span>
            <input type="url" data-dpl-field="url" maxlength="500" value="${escapeHtml(form.url)}" placeholder="https://www.bilibili.com/video/..."${disabledAll ? " disabled" : ""}>
          </label>
        </div>
      ` : ""}
      <div class="dp-lib-form-grid">
        <label class="field">
          <span>检索词（用逗号或顿号分隔${isMeme ? "，必填" : ""}）</span>
          <input type="text" data-dpl-field="termsText" value="${escapeHtml(form.termsText)}" placeholder="如：奶茶、柜台、点单"${disabledAll ? " disabled" : ""}>
        </label>
        ${isChar ? `<label class="field">
          <span>人物别名（用逗号或顿号分隔）</span>
          <input type="text" data-dpl-field="aliasesText" value="${escapeHtml(form.aliasesText)}" placeholder="如：星宝"${disabledAll ? " disabled" : ""}>
        </label>` : ""}
      </div>
      ${!isMeme ? `<label class="dp-lib-check"><input type="checkbox" data-dpl-field="alwaysInclude"${form.alwaysInclude ? " checked" : ""}${disabledAll ? " disabled" : ""}> 设为系列常驻（每轮规划自动带上，不靠关键词碰撞）</label>` : ""}
      <div class="dp-lib-img-box">
        <label class="outline-button dp-lib-upload-btn">
          选择参考图
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-dpl-file hidden${disabledAll ? " disabled" : ""}>
        </label>
        ${previewHtml}
      </div>
      ${isChar ? `<p class="dp-lib-img-tip">每套服装/造型单独建一个栏位（如「默认形象」「学生服版」），剧情提到对应服装时 AI 会自动切换送图。</p>` : ""}
      ${conflictHtml}
      <div class="dp-lib-form-actions">
        <button type="button" class="outline-button" data-dpl-action="cancel-form"${disabledAll ? " disabled" : ""}>取消</button>
        <button type="submit" class="outline-button dp-lib-yes"${disabledAll ? " disabled" : ""}>${busy ? "保存中…" : onOfferSaved ? "保存并采纳" : "保存"}</button>
      </div>
    </form>`;
  }

  function bind() {
    if (!container || bound) return;
    bound = true;

    container.addEventListener("click", (event) => {
      const target = event.target?.closest?.("[data-dpl-action], [data-dpl-tab], [data-dpl-facet-preset]");
      if (!target) return;
      if (target.dataset?.dplFacetPreset !== undefined && form) {
        syncFormDomInputs();
        form.facet = target.dataset.dplFacetPreset;
        form.conflict = null;
        draw();
        return;
      }
      const tab = target.dataset?.dplTab;
      if (tab) {
        activeTab = tab;
        setStatus("");
        draw();
        return;
      }
      const action = target.dataset?.dplAction;
      const id = target.dataset?.dplId;
      if (action === "close") return close();
      if (action === "refresh") return void loadItems();
      if (action === "new") return openCreate(activeTab);
      if (action === "add-look") return openCreateForCharacter(target.dataset?.dplSubject || "");
      if (action === "cancel-form") {
        mode = "list";
        form = null;
        onOfferSaved = null;
        setStatus("");
        return draw();
      }
      if (action === "clear-image" && form) {
        syncFormDomInputs();
        form.imageAction = "clear";
        form.dataUrl = "";
        form.previewUrl = "";
        form.imageName = "";
        return draw();
      }
      if (action === "save-overwrite") return void submitForm(true);
      if (action === "save-profile" || action === "apply-profile" || action === "clear-profile") {
        return void handleProfileAction(action);
      }
      const item = id ? items.find((row) => row.id === id) : null;
      if (action === "edit" && item) return openEdit(item);
      if (item) return void mutateItem(action, item);
    });

    container.addEventListener("input", (event) => {
      const target = event.target;
      if (target?.dataset?.dplSearch !== undefined) {
        searchQuery = target.value || "";
        const scrollEl = container.querySelector(".dp-lib-scroll");
        const list = filteredItems();
        if (scrollEl) {
          const pinnedSet = new Set(getPinnedMemeIds());
          scrollEl.innerHTML = renderListBody(list, pinnedSet, busy || loading);
        } else {
          draw();
        }
      }
    });

    container.addEventListener("change", (event) => {
      const target = event.target;
      if (target?.dataset?.dplToggleArchived !== undefined) {
        includeArchived = Boolean(target.checked);
        void loadItems();
        return;
      }
      if (target?.dataset?.dplField === "kind" && form) {
        syncFormDomInputs();
        if (form.kind === "meme") form.facet = "用梗";
        else if (form.facet === "用梗") form.facet = form.kind === "character" ? "默认形象" : "";
        form.conflict = null;
        draw();
        return;
      }
      if (target?.dataset?.dplFile !== undefined) {
        const file = target.files?.[0];
        if (file) void applyImageFile(file);
      }
    });

    container.addEventListener("submit", (event) => {
      if (event.target?.dataset?.dplForm !== undefined) {
        event.preventDefault();
        void submitForm(false);
      }
    });

    container.addEventListener("paste", (event) => {
      if (mode !== "form" || !form) return;
      const files = [...(event.clipboardData?.files || [])];
      const imageFile = files.find((f) => String(f.type || "").startsWith("image/"));
      if (imageFile) {
        event.preventDefault();
        void applyImageFile(imageFile);
      }
    });
  }

  return {
    get isOpen() {
      return open;
    },
    bind,
    open: openList,
    close,
    openCreate,
    openEdit,
    openFromOffer,
    draw,
    setSeriesProfile(profile) {
      seriesProfile = profile || null;
      if (open) draw();
    },
    refreshIfOpen() {
      if (open) void loadItems();
    }
  };
}

function splitWords(text) {
  return [...new Set(String(text || "").split(/[,，、;\n]+/u).map((x) => x.trim()).filter(Boolean))];
}

function formatProfileSummary(profile) {
  if (!profile) return "未保存本系列默认创作宇宙（可在主页右侧填好后点「存为系列默认」）";
  const parts = [
    profile.fixedCharacter && `主角：${truncate(profile.fixedCharacter, 18)}`,
    profile.vertical && `赛道：${truncate(profile.vertical, 16)}`,
    profile.characterArtStyle && `画风：${truncate(profile.characterArtStyle, 14)}`,
    profile.aspectRatio || "16:9",
    profile.targetDurationSeconds ? `约 ${profile.targetDurationSeconds} 秒` : "按事件定长"
  ].filter(Boolean);
  return parts.join(" · ");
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
