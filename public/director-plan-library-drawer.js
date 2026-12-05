// 系列资料与梗库管理抽屉：查看、筛选、手动新建/编辑、常驻设置、归档/软删与恢复、系列默认创作宇宙。
// 严格纯内存状态，不写入任何浏览器存储。

const VALID_KINDS = new Set(["character", "setting", "meme"]);
const VALID_TABS = new Set(["character", "setting", "meme", "styleBible"]);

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
  withModelOverrides = (body) => body,
  prepareImageFile = null,
  prepareAudioFile = null,
  confirm = (msg) => (typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(msg) : true)
}) {
  let open = false;
  let loading = false;
  let busy = false;
  let researchAbortController = null;
  let activeTab = "character";
  let searchQuery = "";
  let includeArchived = false;
  let mode = "list";
  let items = [];
  let seriesProfile = null;
  let seriesStyleBible = null;
  let styleBiblePresets = [];
  let styleBibleForm = null;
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
        item.meme?.meaning,
        item.meme?.pattern,
        ...(item.meme?.variants || []).flatMap((v) => [v?.name, v?.axis, v?.angle, v?.delivery]),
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

  function resetStyleBibleForm(source = seriesStyleBible) {
    styleBibleForm = source
      ? {
          presetId: source.presetId || "",
          title: source.title || "",
          content: source.content || "",
          enabled: source.enabled !== false
        }
      : {
          presetId: "",
          title: "",
          content: "",
          enabled: true
        };
  }

  function syncStyleBibleDomInputs() {
    if (!container || activeTab !== "styleBible" || !styleBibleForm) return;
    const titleEl = container.querySelector('[data-dpl-sb-field="title"]');
    const contentEl = container.querySelector('[data-dpl-sb-field="content"]');
    const enabledEl = container.querySelector('[data-dpl-sb-field="enabled"]');
    if (titleEl) styleBibleForm.title = titleEl.value || "";
    if (contentEl) styleBibleForm.content = contentEl.value || "";
    if (enabledEl) styleBibleForm.enabled = Boolean(enabledEl.checked);
  }

  function openList(tab) {
    if (VALID_TABS.has(tab)) activeTab = tab;
    mode = "list";
    form = null;
    onOfferSaved = null;
    if (activeTab === "styleBible") resetStyleBibleForm();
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
      meaning: "",
      pattern: "",
      variants: [],
      researchHint: "",
      researchInfo: null,
      url: "",
      initialUrl: "",
      title: "",
      videoName: "",
      status: "active",
      imageAction: "clear",
      imageName: "",
      dataUrl: "",
      previewUrl: "",
      audioAction: "clear",
      audioName: "",
      audioDataUrl: "",
      audioPreviewUrl: "",
      audioDurationSeconds: 0,
      audioSizeBytes: 0,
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

  function openCreateVoiceForCharacter(subject) {
    const cleanSubject = String(subject || "").trim();
    const usedFacets = new Set(
      items
        .filter((item) => !item.deleted && item.kind === "character" && item.subject === cleanSubject)
        .map((item) => String(item.facet || "").trim())
        .filter(Boolean)
    );
    let facet = "参考音色";
    if (usedFacets.has(facet)) {
      let n = 2;
      while (usedFacets.has(`参考音色 ${n}`)) n += 1;
      facet = `参考音色 ${n}`;
    }
    openCreate("character", {
      subject: cleanSubject,
      facet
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
      meaning: item.meme?.meaning || "",
      pattern: item.meme?.pattern || "",
      variants: (Array.isArray(item.meme?.variants) ? item.meme.variants : []).map((v) => ({
        name: v?.name || "",
        axis: v?.axis || "",
        angle: v?.angle || "",
        delivery: v?.delivery || "",
        selected: true
      })),
      researchHint: "",
      researchInfo: null,
      url: item.meme?.url || "",
      initialUrl: item.meme?.url || "",
      title: item.meme?.title || "",
      videoName: item.meme?.videoName || "",
      status: item.meme?.status || "active",
      imageAction: item.imageUrl ? "keep" : "clear",
      imageName: item.imageName || "",
      dataUrl: "",
      previewUrl: item.imageUrl || "",
      audioAction: item.kind === "character" && item.audioUrl ? "keep" : "clear",
      audioName: item.kind === "character" ? (item.audioName || "") : "",
      audioDataUrl: "",
      audioPreviewUrl: item.kind === "character" ? (item.audioUrl || "") : "",
      audioDurationSeconds: item.kind === "character" ? (Number(item.audioDurationSeconds) || 0) : 0,
      audioSizeBytes: item.kind === "character" ? (Number(item.audioSizeBytes) || 0) : 0,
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
      meaning: offer.meme?.meaning || "",
      pattern: offer.meme?.pattern || "",
      variants: (Array.isArray(offer.meme?.variants) ? offer.meme.variants : []).map((v) => ({
        name: v?.name || "",
        axis: v?.axis || "",
        angle: v?.angle || "",
        delivery: v?.delivery || "",
        selected: true
      })),
      researchHint: "",
      researchInfo: null,
      url: offer.meme?.url || "",
      initialUrl: offer.meme?.url || "",
      title: offer.meme?.title || "",
      videoName: offer.meme?.videoName || "",
      status: "active",
      imageAction: offer.dataUrl ? "replace" : (offer.previousImage ? "keep" : "clear"),
      imageName: offer.imageName || offer.previousImage || "",
      dataUrl: offer.dataUrl || "",
      previewUrl: offer.dataUrl || "",
      audioAction: "clear",
      audioName: "",
      audioDataUrl: "",
      audioPreviewUrl: "",
      audioDurationSeconds: 0,
      audioSizeBytes: 0,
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
    if (kind === "character") {
      const audioAction = ["keep", "replace", "clear"].includes(form.audioAction) ? form.audioAction : "clear";
      payload.audioAction = audioAction;
      if (audioAction === "replace") {
        payload.audioDataUrl = form.audioDataUrl;
        payload.audioName = form.audioName;
        payload.audioDurationSeconds = Number(form.audioDurationSeconds) || 0;
      }
    }
    if (kind === "meme") {
      const nextUrl = form.url.trim();
      const selectedVariants = (Array.isArray(form.variants) ? form.variants : [])
        .filter((v) => v && v.selected !== false && String(v.name || "").trim() && String(v.delivery || "").trim())
        .slice(0, 8)
        .map((v) => ({
          name: String(v.name || "").trim(),
          axis: String(v.axis || "").trim(),
          angle: String(v.angle || "").trim(),
          delivery: String(v.delivery || "").trim()
        }));
      payload.meme = {
        origin: form.origin.trim() || "作者提供",
        scene: form.scene.trim(),
        meaning: form.meaning.trim(),
        pattern: form.pattern.trim(),
        variants: selectedVariants,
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
    if (val("meaning") !== undefined) form.meaning = val("meaning");
    if (val("pattern") !== undefined) form.pattern = val("pattern");
    if (val("researchHint") !== undefined) form.researchHint = val("researchHint");
    if (val("url") !== undefined) form.url = val("url");
    if (val("status") !== undefined) form.status = val("status");
    const variantRows = container.querySelectorAll?.("[data-dpl-variant-row]") || [];
    if (variantRows.length && Array.isArray(form.variants)) {
      variantRows.forEach((row) => {
        const idx = Number(row.dataset?.dplVariantRow);
        if (!Number.isInteger(idx) || !form.variants[idx]) return;
        const selEl = row.querySelector('[data-dpl-var-field="selected"]');
        const nameEl = row.querySelector('[data-dpl-var-field="name"]');
        const axisEl = row.querySelector('[data-dpl-var-field="axis"]');
        const angleEl = row.querySelector('[data-dpl-var-field="angle"]');
        const deliveryEl = row.querySelector('[data-dpl-var-field="delivery"]');
        if (selEl) form.variants[idx].selected = Boolean(selEl.checked);
        if (nameEl) form.variants[idx].name = nameEl.value || "";
        if (axisEl) form.variants[idx].axis = axisEl.value || "";
        if (angleEl) form.variants[idx].angle = angleEl.value || "";
        if (deliveryEl) form.variants[idx].delivery = deliveryEl.value || "";
      });
    }
  }

  async function researchMeme() {
    if (researchAbortController) {
      researchAbortController.abort();
      return;
    }
    if (busy || !form || form.kind !== "meme") return;
    syncFormDomInputs();
    const query = form.subject.trim();
    if (!query) {
      setStatus("请先填写梗名（如：寿来），再点「AI 查梗 & 造变体」。", "error");
      draw();
      return;
    }
    const controller = new AbortController();
    researchAbortController = controller;
    busy = true;
    setStatus(`正在查证「${query}」的出处并结合本系列班底生成变体…`);
    draw();
    try {
      const hint = form.researchHint.trim();
      const body = withModelOverrides({
        series: currentSeries(),
        query,
        ...(hint ? { hint } : {}),
        ...(form.isEdit ? {
          existingMeme: {
            subject: query,
            origin: form.origin.trim(),
            scene: form.scene.trim(),
            detail: form.detail.trim(),
            meaning: form.meaning.trim(),
            pattern: form.pattern.trim()
          }
        } : {}),
        creatorContext: getCreatorContext()
      });
      const res = await request("library/meme-research", body, { signal: controller.signal });
      const payload = res.result || res;
      const researched = payload.research;
      const grounding = payload.grounding || null;
      if (!researched) throw new Error("查梗接口未返回有效结果");
      form.subject = query || researched.subject || "";
      form.origin = researched.origin || form.origin;
      form.meaning = researched.meaning || form.meaning;
      form.pattern = researched.pattern || form.pattern;
      form.scene = researched.scene || form.scene;
      form.detail = researched.detail || form.detail;
      const mergedTerms = [...new Set([...splitWords(form.termsText), ...(researched.terms || [])])].slice(0, 12);
      form.termsText = mergedTerms.join("、");
      if (!form.url.trim() && researched.url) form.url = researched.url;
      const existingSelected = (form.variants || []).filter((v) => v && v.selected !== false && (v.name?.trim() || v.delivery?.trim()));
      const seen = new Set(existingSelected.map((v) => `${v.name.trim()}::${v.delivery.trim()}`));
      const appended = (researched.variants || [])
        .filter((v) => {
          const key = `${String(v.name || "").trim()}::${String(v.delivery || "").trim()}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((v) => ({
          name: v.name || "",
          axis: v.axis || "",
          angle: v.angle || "",
          delivery: v.delivery || "",
          selected: true
        }));
      form.variants = [...existingSelected, ...appended].slice(0, 8);
      form.researchInfo = {
        grounding,
        knownVariants: Array.isArray(researched.knownVariants) ? researched.knownVariants : []
      };
      const variantCount = (researched.variants || []).length;
      if (grounding?.grounded) {
        const srcCount = grounding.sources?.length || 0;
        setStatus(`已联网查证「${form.subject}」并生成 ${variantCount} 条本系列变体（引用 ${srcCount} 条来源），可勾选或微调后保存。`, "ok");
      } else {
        setStatus(`已生成「${form.subject}」的梗模具与 ${variantCount} 条变体${grounding?.notice ? `（${grounding.notice}）` : ""}，核对后保存即可。`, "ok");
      }
    } catch (error) {
      if (error?.name === "AbortError" || controller.signal.aborted) {
        setStatus("已停止查梗。", "");
      } else {
        setStatus(`查梗失败 · ${error.message}`, "error");
      }
    } finally {
      if (researchAbortController === controller) researchAbortController = null;
      busy = false;
      draw();
    }
  }

  async function submitForm(overwrite = false) {
    if (busy || !form) return;
    syncFormDomInputs();
    const payload = buildSavePayload(overwrite);
    if (payload.kind === "character" && payload.audioAction === "replace" && payload.subject && !payload.detail) {
      payload.detail = `${payload.subject} 的参考音色（${payload.audioName || form.facet}）`;
      payload.source = payload.source || payload.detail;
    }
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

  async function saveStyleBiblePayload(payload, okMessage = "已保存本系列风格圣经。") {
    if (busy) return;
    busy = true;
    setStatus("");
    draw();
    try {
      const res = await request("series/style-bible", {
        series: currentSeries(),
        styleBible: payload
      });
      seriesStyleBible = res.styleBible || null;
      resetStyleBibleForm(seriesStyleBible);
      setStatus(okMessage, "ok");
      await onDataChanged();
    } catch (error) {
      setStatus(`风格圣经保存失败 · ${error.message}`, "error");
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
          imageAction: "keep",
          ...(item.kind === "character" ? { audioAction: "keep" } : {})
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
            meaning: item.meme?.meaning || "",
            pattern: item.meme?.pattern || "",
            variants: Array.isArray(item.meme?.variants) ? item.meme.variants : [],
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

  function clearFormAudio() {
    if (!form) return;
    form.audioAction = "clear";
    form.audioDataUrl = "";
    form.audioPreviewUrl = "";
    form.audioName = "";
    form.audioDurationSeconds = 0;
    form.audioSizeBytes = 0;
  }

  async function applyAudioFile(file) {
    if (!file || !form || busy) return;
    if (form.kind !== "character") {
      setStatus("仅人物资料可附带参考音色。", "error");
      draw();
      return;
    }
    if (typeof prepareAudioFile !== "function") {
      setStatus("当前环境不支持读取音频文件。", "error");
      draw();
      return;
    }
    busy = true;
    setStatus("");
    draw();
    try {
      const prepared = await prepareAudioFile(file);
      form.audioAction = "replace";
      form.audioDataUrl = prepared.dataUrl;
      form.audioPreviewUrl = prepared.dataUrl;
      form.audioName = prepared.name || file.name || "参考音色";
      form.audioDurationSeconds = Number(prepared.durationSeconds) || 0;
      form.audioSizeBytes = Number(prepared.sizeBytes) || 0;
      setStatus(`已读取参考音色：${form.audioName}${form.audioDurationSeconds ? `（${form.audioDurationSeconds.toFixed(1)} 秒）` : ""}`, "ok");
    } catch (error) {
      setStatus(error.message || "音频处理失败", "error");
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
    const bibleLabel = seriesStyleBible
      ? (seriesStyleBible.enabled ? "风格圣经 ✓" : "风格圣经（停用）")
      : "风格圣经";
    const tabs = [
      ["character", `人物 (${tabCount("character")})`],
      ["setting", `设定 (${tabCount("setting")})`],
      ["meme", `梗 (${tabCount("meme")})`],
      ["styleBible", bibleLabel]
    ]
      .map(([kind, label]) => `<button type="button" class="dp-lib-tab${activeTab === kind ? " is-active" : ""}" data-dpl-tab="${kind}" role="tab" aria-selected="${activeTab === kind}">${escapeHtml(label)}</button>`)
      .join("");

    if (activeTab === "styleBible") {
      return `<div class="dp-lib-toolbar">
        <div class="dp-lib-tabs" role="tablist">${tabs}</div>
      </div>
      <div class="dp-lib-scroll">${styleBibleTabHtml(disabledAll)}</div>`;
    }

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

  function styleBibleTabHtml(disabledAll) {
    if (!styleBibleForm) resetStyleBibleForm();
    const presetCards = (styleBiblePresets || []).map((preset) => `
      <div class="dp-lib-preset-card">
        <div class="dp-lib-preset-copy">
          <strong>${escapeHtml(preset.title)}</strong>
          <small>${escapeHtml(preset.summary || "")}</small>
        </div>
        <div class="dp-lib-preset-actions">
          <button type="button" class="outline-button" data-dpl-load-preset="${escapeHtml(preset.id)}"${disabledAll ? " disabled" : ""}>填入编辑器</button>
          <button type="button" class="outline-button dp-lib-yes" data-dpl-apply-preset="${escapeHtml(preset.id)}"${disabledAll ? " disabled" : ""}>一键启用</button>
        </div>
      </div>
    `).join("");
    const len = [...String(styleBibleForm.content || "").trim()].length;
    return `<div class="dp-lib-bible-pane">
      <p class="dp-lib-img-tip">把整套系列的「喜剧节奏、冷热温差、钩子配方、去 AI 说教红线」存成圣经；出选题、聊剧情和出完整剧本时会自动遵守。更换任意新角色仍可迁移生效。</p>
      ${presetCards ? `<div class="dp-lib-preset-list">${presetCards}</div>` : ""}
      <form class="dp-lib-form dp-lib-bible-form" data-dpl-bible-form>
        <label class="dp-lib-check"><input type="checkbox" data-dpl-sb-field="enabled"${styleBibleForm.enabled ? " checked" : ""}${disabledAll ? " disabled" : ""}> 本系列默认启用风格圣经</label>
        <label class="field">
          <span>圣经名称</span>
          <input type="text" data-dpl-sb-field="title" maxlength="80" value="${escapeHtml(styleBibleForm.title)}" placeholder="如：45 集高反差轻喜剧圣经"${disabledAll ? " disabled" : ""}>
        </label>
        <label class="field">
          <span>圣经正文 <small>${len} / 12000 字</small></span>
          <textarea data-dpl-sb-field="content" rows="11" maxlength="12000" placeholder="填写跨集复用的核心风格规则、前 5 秒立钩手法、升级模式、台词红线与禁区…"${disabledAll ? " disabled" : ""}>${escapeHtml(styleBibleForm.content)}</textarea>
        </label>
        <div class="dp-lib-form-actions">
          ${seriesStyleBible ? `<button type="button" class="text-button is-danger" data-dpl-action="clear-style-bible"${disabledAll ? " disabled" : ""}>清除圣经</button>` : ""}
          <button type="submit" class="outline-button dp-lib-yes"${disabledAll ? " disabled" : ""}>${busy ? "保存中…" : "保存风格圣经"}</button>
        </div>
      </form>
    </div>`;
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
      if (row.deleted) return 4;
      if (row.facet === "默认形象") return 0;
      if (row.imageUrl) return 1;
      if (row.audioUrl) return 2;
      return 3;
    };
    const groupHtml = [...groups.entries()].map(([subject, rows]) => {
      const sorted = [...rows].sort((a, b) => rankSlot(a) - rankSlot(b));
      const photoCount = sorted.filter((row) => !row.deleted && row.imageUrl).length;
      const voiceCount = sorted.filter((row) => !row.deleted && row.audioUrl).length;
      const countLabel = [
        photoCount > 0 ? `${photoCount} 套造型图` : "",
        voiceCount > 0 ? `${voiceCount} 段音色` : "",
        `${sorted.length} 条`
      ].filter(Boolean).join(" · ");
      const aliases = [...new Set(sorted.flatMap((row) => row.aliases || []))];
      const aliasTags = aliases.map((a) => `<span class="dp-lib-tag is-alias">别名：${escapeHtml(a)}</span>`).join("");
      return `<section class="dp-lib-char-group">
        <header class="dp-lib-char-group-head">
          <div class="dp-lib-char-group-title">
            <strong>${escapeHtml(subject)}</strong>
            <span class="dp-lib-badge">${escapeHtml(countLabel)}</span>
            ${aliasTags}
          </div>
          <div class="dp-lib-char-group-actions">
            <button type="button" class="outline-button dp-lib-add-look" data-dpl-action="add-look" data-dpl-subject="${escapeHtml(subject)}"${disabledAll ? " disabled" : ""}>+ 添加新造型</button>
            <button type="button" class="outline-button dp-lib-add-voice" data-dpl-action="add-voice" data-dpl-subject="${escapeHtml(subject)}"${disabledAll ? " disabled" : ""}>+ 添加参考音色</button>
          </div>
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

    const audioBlock = item.kind === "character" && item.audioUrl
      ? `<div class="dp-lib-audio-row">
          <span class="dp-lib-audio-meta">🎙 ${escapeHtml(item.audioName || "参考音色")}${item.audioDurationSeconds ? ` · ${escapeHtml(Number(item.audioDurationSeconds).toFixed(1))} 秒` : ""}</span>
          <audio class="dp-lib-audio-player" controls preload="metadata" src="${escapeHtml(item.audioUrl)}" aria-label="试听 ${escapeHtml(item.subject)} 参考音色"></audio>
        </div>`
      : "";

    const memeDetails = item.kind === "meme"
      ? `<div class="dp-lib-meme-meta">
          ${item.meme?.pattern ? `<small class="dp-lib-meme-pattern">变形公式 · ${escapeHtml(item.meme.pattern)}</small>` : ""}
          <small>适用情境 · ${escapeHtml(item.meme?.scene || "未填写")}</small>
          <small>出处 · ${escapeHtml([item.meme?.origin, item.meme?.videoName].filter(Boolean).join(" · ") || "作者提供")}${/^https?:\/\//iu.test(item.meme?.url || "") ? ` · <a href="${escapeHtml(item.meme.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.meme.title || "打开链接")}</a>` : ""}</small>
        </div>`
      : "";

    const tags = [
      ...(grouped ? [] : (item.aliases || []).map((a) => `<span class="dp-lib-tag is-alias">别名：${escapeHtml(a)}</span>`)),
      ...(item.kind === "meme" ? (item.meme?.variants || []).map((v) => `<span class="dp-lib-tag is-variant" title="${escapeHtml(v.delivery || "")}">变体：${escapeHtml(v.name)}</span>`) : []),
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
          ${audioBlock}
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

    const audioPreviewHtml = form.audioPreviewUrl
      ? `<div class="dp-lib-audio-preview">
          <span class="dp-lib-audio-meta">🎙 ${escapeHtml(form.audioName || "已附音色")}${form.audioDurationSeconds ? ` · ${escapeHtml(Number(form.audioDurationSeconds).toFixed(1))} 秒` : ""}</span>
          <audio class="dp-lib-audio-player" controls preload="metadata" src="${escapeHtml(form.audioPreviewUrl)}" aria-label="试听已选参考音色"></audio>
          <button type="button" class="text-button" data-dpl-action="clear-audio"${disabledAll ? " disabled" : ""}>清除音色</button>
        </div>`
      : `<span class="dp-lib-img-empty">未附带参考音色（可选，支持 MP3/M4A/WAV，2–15 秒，≤ 8MB）</span>`;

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
        ${["默认形象", "参考音色", "睡衣版", "学生服版", "便服版", "性格与关系"].map((preset) =>
          `<button type="button" class="dp-lib-facet-chip${form.facet === preset ? " is-active" : ""}" data-dpl-facet-preset="${escapeHtml(preset)}"${disabledAll ? " disabled" : ""}>${escapeHtml(preset)}</button>`
        ).join("")}
      </div>` : ""}
      ${isMeme ? `
        <div class="dp-lib-research-box">
          <div class="dp-lib-research-row">
            <input type="text" data-dpl-field="researchHint" maxlength="400" value="${escapeHtml(form.researchHint || "")}" placeholder="想结合的场景或角色（可选，如：给肥猫称重 / 找小姨泡奶）"${disabledAll ? " disabled" : ""}>
            <button type="button" class="outline-button dp-lib-research-btn${researchAbortController ? " is-stop" : ""}" data-dpl-action="research-meme"${disabledAll && !researchAbortController ? " disabled" : ""}>${researchAbortController ? "■ 停止查梗" : busy ? "查梗中…" : "AI 查梗 &amp; 造变体"}</button>
          </div>
          ${form.researchInfo ? (() => {
            const g = form.researchInfo.grounding || {};
            const known = form.researchInfo.knownVariants || [];
            const badge = g.grounded
              ? `<span class="dp-lib-badge is-always">已联网查证${g.sources?.length ? ` · ${g.sources.length} 条来源` : ""}</span>`
              : `<span class="dp-lib-badge">未联网核验</span>`;
            const sourcesHtml = (g.sources || []).slice(0, 4)
              .map((s) => `<a href="${escapeHtml(s.uri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(truncate(s.title || s.uri, 28))}</a>`)
              .join(" · ");
            const knownHtml = known.length
              ? `<div class="dp-lib-research-known"><small>圈内常见变体：</small>${known.map((k) => `<span class="dp-lib-tag">${escapeHtml(k)}</span>`).join("")}</div>`
              : "";
            return `<div class="dp-lib-research-meta">
              <div class="dp-lib-research-badges">${badge}${g.notice ? `<small>${escapeHtml(g.notice)}</small>` : ""}</div>
              ${sourcesHtml ? `<div class="dp-lib-research-sources"><small>参考来源：</small>${sourcesHtml}</div>` : ""}
              ${knownHtml}
            </div>`;
          })() : `<small class="dp-lib-img-tip">填好「梗名」（如：寿来），点右侧按钮即可联网查出处、拆出变形公式，并结合本系列人物生成变体。</small>`}
        </div>
      ` : ""}
      <label class="field">
        <span>${isMeme ? "可以怎么演 / 怎么说" : "完整设定内容"}</span>
        <textarea data-dpl-field="detail" rows="3" maxlength="700" placeholder="${isMeme ? "具体怎么融入动作或对白…" : "完整独立的一条设定，方便后续跨集复用…"}"${disabledAll ? " disabled" : ""}>${escapeHtml(form.detail)}</textarea>
      </label>
      ${isMeme ? `
        <div class="dp-lib-form-grid">
          <label class="field">
            <span>梗义与笑点机制（可选）</span>
            <input type="text" data-dpl-field="meaning" maxlength="400" value="${escapeHtml(form.meaning || "")}" placeholder="原义是什么、反差笑点在哪？"${disabledAll ? " disabled" : ""}>
          </label>
          <label class="field">
            <span>变形公式 / 可替换槽位（可选）</span>
            <input type="text" data-dpl-field="pattern" maxlength="400" value="${escapeHtml(form.pattern || "")}" placeholder="如：「X来！」——同音替字 + 严肃召唤配日常愿望"${disabledAll ? " disabled" : ""}>
          </label>
        </div>
        <div class="dp-lib-variants-box">
          <div class="dp-lib-variants-head">
            <span>本系列变体（${(form.variants || []).filter((v) => v.selected !== false).length} / 8，点名用梗时带给编剧）</span>
            <button type="button" class="text-button" data-dpl-action="add-variant"${disabledAll || (form.variants || []).length >= 8 ? " disabled" : ""}>+ 添加变体</button>
          </div>
          ${(form.variants || []).length ? `<div class="dp-lib-variants-list">${(form.variants || []).map((v, idx) => `
            <div class="dp-lib-variant-row" data-dpl-variant-row="${idx}">
              <div class="dp-lib-variant-top">
                <label class="dp-lib-check"><input type="checkbox" data-dpl-var-field="selected"${v.selected !== false ? " checked" : ""}${disabledAll ? " disabled" : ""}></label>
                <input type="text" class="dp-lib-var-name" data-dpl-var-field="name" maxlength="60" value="${escapeHtml(v.name || "")}" placeholder="变体名（如：瘦来！）"${disabledAll ? " disabled" : ""}>
                <input type="text" class="dp-lib-var-axis" data-dpl-var-field="axis" maxlength="30" value="${escapeHtml(v.axis || "")}" placeholder="手法（如：谐音替字）"${disabledAll ? " disabled" : ""}>
                <button type="button" class="text-button" data-dpl-action="apply-variant" data-dpl-var-idx="${idx}" title="把这条变体的演法填入上方默认演法"${disabledAll ? " disabled" : ""}>设为演法</button>
                <button type="button" class="text-button is-danger" data-dpl-action="remove-variant" data-dpl-var-idx="${idx}" aria-label="删除变体"${disabledAll ? " disabled" : ""}>×</button>
              </div>
              <input type="text" data-dpl-var-field="angle" maxlength="160" value="${escapeHtml(v.angle || "")}" placeholder="适配本系列哪位角色或生活场景（可选）"${disabledAll ? " disabled" : ""}>
              <input type="text" data-dpl-var-field="delivery" maxlength="260" value="${escapeHtml(v.delivery || "")}" placeholder="1–2 句具体可拍的动作或台词示范（必填）"${disabledAll ? " disabled" : ""}>
            </div>
          `).join("")}</div>` : `<small class="dp-lib-img-tip">暂无变体；可点上方「AI 查梗 & 造变体」自动生成，或手动添加。</small>`}
        </div>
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
      ${isChar ? `<div class="dp-lib-audio-box">
        <label class="outline-button dp-lib-upload-btn">
          选择参考音色
          <input type="file" accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav,audio/x-wav" data-dpl-audio-file hidden${disabledAll ? " disabled" : ""}>
        </label>
        ${audioPreviewHtml}
      </div>
      <p class="dp-lib-img-tip">每套服装/造型或情绪音色可单独建一个栏位（如「默认形象」「学生服版」「参考音色」），剧情和画布可分别选用。</p>` : ""}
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
      const target = event.target?.closest?.("[data-dpl-action], [data-dpl-tab], [data-dpl-facet-preset], [data-dpl-load-preset], [data-dpl-apply-preset]");
      if (!target) return;
      if (target.dataset?.dplLoadPreset !== undefined) {
        const preset = (styleBiblePresets || []).find((p) => p.id === target.dataset.dplLoadPreset);
        if (preset) {
          styleBibleForm = { presetId: preset.id, title: preset.title, content: preset.content, enabled: true };
          setStatus(`已载入模板「${preset.title}」，可直接微调后保存。`, "ok");
          draw();
        }
        return;
      }
      if (target.dataset?.dplApplyPreset !== undefined) {
        const preset = (styleBiblePresets || []).find((p) => p.id === target.dataset.dplApplyPreset);
        if (preset) {
          void saveStyleBiblePayload({
            presetId: preset.id,
            title: preset.title,
            content: preset.content,
            enabled: true
          }, `已保存并启用风格圣经《${preset.title}》！`);
        }
        return;
      }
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
        if (tab === "styleBible") resetStyleBibleForm();
        setStatus("");
        draw();
        return;
      }
      const action = target.dataset?.dplAction;
      const id = target.dataset?.dplId;
      if (action === "close") return close();
      if (action === "refresh") return void loadItems();
      if (action === "clear-style-bible") {
        return void saveStyleBiblePayload(null, "已清除本系列风格圣经。");
      }
      if (action === "new") return openCreate(activeTab);
      if (action === "add-look") return openCreateForCharacter(target.dataset?.dplSubject || "");
      if (action === "add-voice") return openCreateVoiceForCharacter(target.dataset?.dplSubject || "");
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
      if (action === "clear-audio" && form) {
        syncFormDomInputs();
        clearFormAudio();
        return draw();
      }
      if (action === "research-meme" && form) {
        return void researchMeme();
      }
      if (action === "add-variant" && form) {
        syncFormDomInputs();
        if (!Array.isArray(form.variants)) form.variants = [];
        if (form.variants.length < 8) {
          form.variants.push({ name: "", axis: "谐音替字", angle: "", delivery: "", selected: true });
        }
        return draw();
      }
      if (action === "remove-variant" && form) {
        syncFormDomInputs();
        const idx = Number(target.dataset?.dplVarIdx);
        if (Number.isInteger(idx) && Array.isArray(form.variants)) {
          form.variants.splice(idx, 1);
        }
        return draw();
      }
      if (action === "apply-variant" && form) {
        syncFormDomInputs();
        const idx = Number(target.dataset?.dplVarIdx);
        const picked = Number.isInteger(idx) ? form.variants?.[idx] : null;
        if (picked?.delivery?.trim()) {
          form.detail = picked.delivery.trim();
          setStatus(`已将变体「${picked.name || `#${idx + 1}`}」填入默认演法。`, "ok");
        }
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
        if (form.kind !== "character") clearFormAudio();
        form.conflict = null;
        draw();
        return;
      }
      if (target?.dataset?.dplFile !== undefined) {
        const file = target.files?.[0];
        if (file) void applyImageFile(file);
        return;
      }
      if (target?.dataset?.dplAudioFile !== undefined) {
        const file = target.files?.[0];
        if (file) void applyAudioFile(file);
      }
    });

    container.addEventListener("submit", (event) => {
      if (event.target?.dataset?.dplForm !== undefined) {
        event.preventDefault();
        void submitForm(false);
        return;
      }
      if (event.target?.dataset?.dplBibleForm !== undefined) {
        event.preventDefault();
        syncStyleBibleDomInputs();
        if (!styleBibleForm?.title?.trim()) {
          setStatus("请填写圣经名称。", "error");
          return draw();
        }
        if (!styleBibleForm?.content?.trim()) {
          setStatus("请填写圣经正文内容。", "error");
          return draw();
        }
        void saveStyleBiblePayload({
          presetId: styleBibleForm.presetId || "",
          title: styleBibleForm.title.trim(),
          content: styleBibleForm.content.trim(),
          enabled: Boolean(styleBibleForm.enabled)
        });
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
    setStyleBibleInfo(styleBible, presets = []) {
      seriesStyleBible = styleBible || null;
      styleBiblePresets = Array.isArray(presets) ? presets : [];
      if (activeTab !== "styleBible" || !open) resetStyleBibleForm(seriesStyleBible);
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
