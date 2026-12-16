import {canvasExtensionRequest} from "./libtv-credits.js";

async function accountRequest(path, body) {
  const response = await fetch(path, body === undefined ? {cache:"no-store"} : {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error?.message || data.error || "读取画布账号失败。");
  return data;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
}

const otherProvider = provider => provider === "LibTV" ? "Lovart" : "LibTV";

export function mountCanvasAccount(button, {onCatalog, refreshQuote, runId, activeTasksCount}) {
  const popover = document.createElement("section");
  popover.className = "sc-account-popover";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "画布账号管理");
  popover.hidden = true;
  (document.fullscreenElement || document.body).append(popover);

  let current, credits, notice = "", busy = false, refreshing = false, disposed = false;
  let open = false, tabId = null, popup = null;
  let pendingAuth = null; // { provider: "LibTV" | "Lovart", mode: "connect" | "relogin" }
  let confirmAction = null; // { type: "switch" | "logout", targetProvider?: string }
  let editLovartKeys = false;
  let revision = 0, attempt = 0;

  const runningCountFor = provider => {
    if (!provider || typeof activeTasksCount !== "function") return 0;
    return Number(activeTasksCount(provider)) || 0;
  };

  function position() {
    if (!open || !button.isConnected) return;
    const rect = button.getBoundingClientRect();
    popover.style.top = Math.round(rect.bottom + 8) + "px";
    popover.style.maxHeight = "calc(100dvh - "+Math.round(rect.bottom + 20)+"px)";
    popover.style.overflowY = "auto";
    popover.style.right = Math.round(Math.max(12, window.innerWidth - rect.right)) + "px";
  }

  function amountText() {
    if (Number.isFinite(credits?.balance)) return credits.balance.toLocaleString("zh-CN");
    if (credits?.pending) return "…";
    return "—";
  }

  function paintPill() {
    const provider = current?.provider;
    const name = current?.account || provider;
    const needsKey = provider === "Lovart" && !current?.generationAuthorized;
    const amount = amountText();

    const dot = button.querySelector("[data-account-dot]");
    if (dot) {
      dot.className = "sc-account-dot" + (!provider ? " is-idle" : needsKey ? " is-warn" : "");
    }
    const label = button.querySelector("[data-account-label]");
    if (label) {
      label.textContent = provider ? [provider, current.account].filter(Boolean).join(" · ") : current ? "连接账号" : "账号";
    }
    const badge = button.querySelector("[data-account-balance]");
    if (badge) {
      badge.hidden = !provider;
      badge.textContent = needsKey ? "待授权" : amount;
      badge.classList.toggle("is-warn", Boolean(needsKey));
    }
    button.setAttribute("aria-expanded", String(open));
    button.title = provider
      ? provider + " · " + name + (needsKey ? " · 待授权生成" : " · 可用积分 " + amount)
      : "连接画布账号";
    button.setAttribute("aria-label", button.title);
  }

  function renderEmptyChoice(provider, desc) {
    const isLovart = provider === "Lovart";
    return `<button class="sc-acc-choice" type="button" data-login="${provider}"${busy ? " disabled" : ""}>
      <span class="sc-acc-brand-row">
        <span class="sc-acc-badge${isLovart ? " is-lovart" : ""}">${isLovart ? "LV" : "LT"}</span>
        <span class="sc-acc-brand-meta">
          <strong>${provider}</strong>
          <small>${desc}</small>
        </span>
      </span>
      <span class="sc-acc-choice-arrow" aria-hidden="true">连接 ↗</span>
    </button>`;
  }

  function renderPendingAuth() {
    if (!pendingAuth) return "";
    if (pendingAuth.provider === "LibTVDirect") {
      return `<div class="sc-acc-auth-progress" role="status">
        <p>请用会员微信扫码，确认登录 LibTV。二维码约两分钟有效。</p>
        <img src="${escapeHtml(pendingAuth.qr)}" width="180" height="180" style="display:block;margin:8px auto" alt="LibTV 微信登录二维码">
        <div class="sc-acc-inline-row"><button type="button" data-auth-cancel>取消扫码</button></div>
      </div>`;
    }
    const isRelogin = pendingAuth.mode === "relogin";
    const msg = isRelogin
      ? "请在打开的 Lovart 官网切换并登录新账号，完成后点下方确认；取消不影响当前账号。"
      : "请在打开的 Lovart 官网完成登录，再回到这里点「我已完成登录」。";
    return `<div class="sc-acc-auth-progress">
      <p>${msg}</p>
      <div class="sc-acc-inline-row">
        <button type="button" data-auth-cancel${busy ? " disabled" : ""}>取消</button>
        <button type="button" class="is-primary" data-finish${busy ? " disabled" : ""}>我已完成登录</button>
      </div>
    </div>`;
  }

  function renderConfirmBox() {
    if (!confirmAction || !current?.provider) return "";
    const count = runningCountFor(current.provider);
    const msg = confirmAction.type === "logout"
      ? `当前有 ${count} 个 ${current.provider} 任务正在生成。退出会清空本机凭证并中止该平台的在途请求，确定退出吗？`
      : `当前有 ${count} 个 ${current.provider} 任务正在生成。切到 ${confirmAction.targetProvider} 会保留 ${current.provider} 凭证，但画布模型菜单将切过去，继续吗？`;
    return `<div class="sc-acc-confirm">
      <p>${escapeHtml(msg)}</p>
      <div class="sc-acc-inline-row">
        <button type="button" data-confirm-cancel${busy ? " disabled" : ""}>先等等</button>
        <button type="button" class="is-danger" data-confirm-ok${busy ? " disabled" : ""}>${confirmAction.type === "logout" ? "确认退出" : "仍然切换"}</button>
      </div>
    </div>`;
  }

  function paintPopover() {
    popover.hidden = !open;
    if (!open) return;
    position();

    const provider = current?.provider;
    const statusText = notice || current?.lovartCatalog?.reason || current?.catalog?.reason || credits?.error || "";

    if (!provider) {
      popover.innerHTML = `
        <div class="sc-acc-head">
          <div class="sc-acc-title">画布账号 <span>选择一个平台连接</span></div>
          <div class="sc-acc-head-actions">
            ${!current ? `<button class="sc-acc-icon-btn${refreshing ? " is-spinning" : ""}" type="button" data-refresh title="重试读取" aria-label="重试读取"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg></button>` : ""}
            <button class="sc-acc-icon-btn" type="button" data-close title="关闭" aria-label="关闭">×</button>
          </div>
        </div>
        <div class="sc-acc-choices">
          ${renderEmptyChoice("LibTV", "微信扫码直连 · 支持图片、视频和参考素材")}
          ${renderEmptyChoice("Lovart", "连接官网账号与个人积分")}
        </div>
        ${renderPendingAuth()}
        <p class="sc-acc-status" role="status">${escapeHtml(statusText)}</p>
      `;
      return;
    }

    const isLovart = provider === "Lovart";
    const needsKey = isLovart && !current.generationAuthorized;
    const other = otherProvider(provider);
    const savedOther = current.saved?.[other] || null;
    const amount = amountText();
    const modelCount = isLovart
      ? ((current.lovartCatalog?.images?.length || 0) + (current.lovartCatalog?.videos?.length || 0))
      : ((current.catalog?.images?.length || 0) + (current.catalog?.videos?.length || 0));
    const rightSummary = isLovart
      ? (current.generationAuthorized ? "已授权生成" : "未填 API 密钥")
      : (modelCount > 0 ? `${modelCount} 个模型可用` : "已连接");
    const otherDesc = savedOther
      ? [savedOther.account || other, other === "Lovart" && !savedOther.generationAuthorized ? "待填密钥" : "已保存凭证"].filter(Boolean).join(" · ")
      : (other === "Lovart" ? "连接官网账号与个人积分" : "微信扫码直连 · 支持图片、视频和参考素材");

    const akVal = popover.querySelector("[data-ak]")?.value || "";
    const skVal = popover.querySelector("[data-sk]")?.value || "";
    const focusName = popover.contains(document.activeElement) ? (document.activeElement.hasAttribute("data-ak") ? "ak" : document.activeElement.hasAttribute("data-sk") ? "sk" : "") : "";

    popover.innerHTML = `
      <div class="sc-acc-head">
        <div class="sc-acc-title">画布账号</div>
        <div class="sc-acc-head-actions">
          <button class="sc-acc-icon-btn${refreshing ? " is-spinning" : ""}" type="button" data-refresh title="刷新积分与状态" aria-label="刷新积分与状态"${busy ? " disabled" : ""}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>
          </button>
          <button class="sc-acc-icon-btn" type="button" data-close title="关闭" aria-label="关闭">×</button>
        </div>
      </div>

      <div class="sc-acc-active-card">
        <div class="sc-acc-brand-row">
          <span class="sc-acc-badge${isLovart ? " is-lovart" : ""}">${isLovart ? "LV" : "LT"}</span>
          <div class="sc-acc-brand-meta">
            <div class="sc-acc-brand-line">
              <strong>${provider}</strong>
              <span class="sc-acc-tag ${needsKey ? "is-warn" : "is-active"}">${needsKey ? "待授权生成" : "当前使用"}</span>
            </div>
            <small>${escapeHtml(current.account || "暂时无法读取")}</small>
          </div>
        </div>

        <div class="sc-acc-stats">
          <div class="sc-acc-balance"><strong>⚡ ${escapeHtml(amount)}</strong><span>可用积分</span></div>
          <span class="sc-acc-meta">${escapeHtml(rightSummary)}</span>
        </div>

        <div class="sc-acc-actions">
          <button class="sc-acc-mini" type="button" data-relogin="${provider}"${busy ? " disabled" : ""}>换号</button>
          ${isLovart && current.generationAuthorized ? `<button class="sc-acc-mini" type="button" data-toggle-keys${busy ? " disabled" : ""}>更新密钥</button>` : ""}
          <button class="sc-acc-mini is-danger-ghost" type="button" data-logout${busy ? " disabled" : ""}>退出</button>
        </div>

        ${(needsKey || editLovartKeys) ? `
          <section class="sc-acc-keys">
            <div class="sc-acc-keys-head">
              <strong>${needsKey ? "最后一步：填入生成密钥" : "更新 Lovart API 密钥"}</strong>
              ${!needsKey ? `<button class="sc-acc-icon-btn" type="button" data-toggle-keys aria-label="收起">×</button>` : ""}
            </div>
            <p>从 <a href="https://www.lovart.ai/zh/projects" target="_blank" rel="noopener noreferrer">Lovart 项目列表</a>打开任意项目，点右上角头像 →「Lovart Agent」→「Lovart 龙虾」→「创建API密钥」。保存后切换平台不会丢失。</p>
            <label>Access Key<input type="password" data-ak autocomplete="off" spellcheck="false"></label>
            <label>Secret Key<input type="password" data-sk autocomplete="off" spellcheck="false"></label>
            <button class="sc-acc-mini is-accent" type="button" data-authorize${busy ? " disabled" : ""}>验证并启用生成</button>
          </section>
        ` : ""}

        ${renderConfirmBox()}
        ${renderPendingAuth()}
      </div>

      <div class="sc-acc-section-label">
        <span>切换平台</span>
        <span>${savedOther ? "已保留登录态，可秒切" : "保留当前登录态"}</span>
      </div>

      <div class="sc-acc-switch-row">
        <span class="sc-acc-badge is-sm${other === "Lovart" ? " is-lovart" : ""}">${other === "Lovart" ? "LV" : "LT"}</span>
        <div class="sc-acc-switch-meta">
          <div class="sc-acc-brand-line">
            <strong>${other}</strong>
            ${savedOther ? `<span class="sc-acc-tag is-saved">已登录</span>` : ""}
          </div>
          <small>${escapeHtml(otherDesc)}</small>
        </div>
        ${savedOther
          ? `<button class="sc-acc-switch-btn" type="button" data-switch="${other}"${busy ? " disabled" : ""}>切换</button>`
          : `<button class="sc-acc-switch-btn is-connect" type="button" data-login="${other}"${busy ? " disabled" : ""}>连接 ↗</button>`}
      </div>

      <p class="sc-acc-status" role="status">${escapeHtml(statusText)}</p>
    `;

    const akEl = popover.querySelector("[data-ak]");
    const skEl = popover.querySelector("[data-sk]");
    if (akEl) akEl.value = akVal;
    if (skEl) skEl.value = skVal;
    if (focusName === "ak") akEl?.focus();
    else if (focusName === "sk") skEl?.focus();
  }

  function paint() {
    paintPill();
    paintPopover();
  }

  function adopt(data) {
    if (data.version !== current?.version) {
      credits = null;
      confirmAction = null;
      if (data.provider !== "Lovart" || data.generationAuthorized) editLovartKeys = false;
    }
    if (data.provider === "LibTV" && data.mode === "direct") credits = {pending:true};
    current = data;
    onCatalog(data.catalog || {connected:false, images:[], videos:[]}, data.version, data.lovartCatalog, data.generationAuthorized);
    paint();
  }

  function libCredits(result, account) {
    if (current?.provider !== "LibTV" || !account || account.user !== current.catalog?.billingAccount?.user ||
        account.team !== current.catalog?.billingAccount?.team) return;
    credits = Number.isFinite(result?.balance) ? {balance:result.balance} : result;
    paint();
  }

  async function refresh() {
    if (disposed || busy || tabId != null) return;
    const owner = ++revision;
    const active = () => owner === revision && !disposed;
    refreshing = true;
    paintPopover();
    try {
      const data = await accountRequest("/api/canvas-account");
      if (!active()) return;
      notice = "";
      adopt(data);
      void refreshQuote();
      if (data.provider === "Lovart") {
        const result = await canvasExtensionRequest({action:"lovart-account", user:data.user});
        if (!active()) return;
        credits = result.user === data.user ? result : {error:result.error || "请登录原 Lovart 官网账号后刷新。"};
        if (result.user === data.user && result.account) current = {...data, account:result.account};
      }
    } catch (error) {
      if (!active()) return;
      credits = null;
      notice = error.message;
    } finally {
      if (active()) {
        refreshing = false;
        paint();
      }
    }
  }

  function cancelPendingAuth(message = "") {
    if (pendingAuth?.provider === "LibTVDirect") {
      void accountRequest("/api/libtv/direct/cancel",{version:current.version,flowId:pendingAuth.flowId}).catch(()=>{});
    }
    attempt++;
    tabId = null;
    pendingAuth = null;
    popup?.close();
    popup = null;
    busy = false;
    if (message) notice = message;
    paint();
  }

  function closePopover() {
    if (!open) return;
    open = false;
    confirmAction = null;
    editLovartKeys = false;
    if (pendingAuth || busy) cancelPendingAuth();
    notice = "";
    paint();
  }

  function openPopover() {
    if (!open) {
      open = true;
      confirmAction = null;
      paint();
      void refresh();
    }
  }

  button.onclick = () => {
    if (open) closePopover();
    else openPopover();
  };

  const listeners = new AbortController();
  const {signal} = listeners;
  document.addEventListener("pointerdown", event => {
    if (!open) return;
    if (popover.contains(event.target) || button.contains(event.target)) return;
    closePopover();
  }, {capture: true, signal});
  document.addEventListener("keydown", event => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      closePopover();
      button.focus({preventScroll: true});
    }
  }, {signal});
  window.addEventListener("resize", position, {signal});

  async function executeSwitch(targetProvider) {
    const owner = ++attempt;
    const active = () => !disposed && owner === attempt;
    busy = true;
    revision++;
    confirmAction = null;
    notice = "";
    paint();
    try {
      const data = await accountRequest("/api/canvas-account/switch", {version:current.version, provider:targetProvider});
      if (!active()) return;
      adopt(data);
      notice = `已切换至 ${targetProvider}（原平台凭证已保留）。`;
      void refreshQuote();
      if (data.provider === "Lovart") {
        const result = await canvasExtensionRequest({action:"lovart-account", user:data.user});
        if (active()) {
          credits = result.user === data.user ? result : {error:result.error || "请登录原 Lovart 官网账号后刷新。"};
        }
      }
    } catch (error) {
      if (active()) notice = error.message;
    } finally {
      if (active()) {
        busy = false;
        paint();
      }
    }
  }

  async function executeLogout() {
    const owner = ++attempt;
    const active = () => !disposed && owner === attempt;
    const oldProvider = current?.provider;
    busy = true;
    revision++;
    confirmAction = null;
    notice = "";
    paint();
    try {
      const data = await accountRequest("/api/canvas-account/logout", {version:current.version, provider:oldProvider});
      if (!active()) return;
      adopt(data);
      notice = data.provider
        ? `已退出 ${oldProvider}，自动切回已保存的 ${data.provider}。`
        : `已退出 ${oldProvider}。`;
      void refreshQuote();
      if (data.provider === "Lovart") {
        const result = await canvasExtensionRequest({action:"lovart-account", user:data.user});
        if (active()) {
          credits = result.user === data.user ? result : {error:result.error || "请登录原 Lovart 官网账号后刷新。"};
        }
      }
    } catch (error) {
      if (active()) notice = error.message;
    } finally {
      if (active()) {
        busy = false;
        paint();
      }
    }
  }

  async function act(control) {
    if (control.hasAttribute("data-close")) { closePopover(); return; }
    if (control.hasAttribute("data-refresh")) { void refresh(); return; }
    if (control.hasAttribute("data-toggle-keys")) {
      editLovartKeys = !editLovartKeys;
      confirmAction = null;
      paintPopover();
      return;
    }
    if (control.hasAttribute("data-auth-cancel")) {
      const wasRelogin = pendingAuth?.mode === "relogin";
      cancelPendingAuth(wasRelogin ? "已取消换号，继续使用原账号。" : "已取消连接。");
      return;
    }
    if (control.hasAttribute("data-confirm-cancel")) {
      confirmAction = null;
      paintPopover();
      return;
    }
    if (control.hasAttribute("data-confirm-ok")) {
      const action = confirmAction;
      if (action?.type === "logout") void executeLogout();
      else if (action?.type === "switch") void executeSwitch(action.targetProvider);
      return;
    }

    if (busy || disposed) return;

    if (control.dataset.switch) {
      const target = control.dataset.switch;
      if (runningCountFor(current?.provider) > 0) {
        confirmAction = {type:"switch", targetProvider:target};
        paintPopover();
        return;
      }
      void executeSwitch(target);
      return;
    }

    if (control.hasAttribute("data-logout")) {
      if (runningCountFor(current?.provider) > 0) {
        confirmAction = {type:"logout"};
        paintPopover();
        return;
      }
      void executeLogout();
      return;
    }

    const owner = ++attempt;
    const active = () => !disposed && owner === attempt;
    busy = true;
    revision++;
    confirmAction = null;
    notice = "";
    paint();

    try {
      const loginProvider = control.dataset.login || control.dataset.relogin;
      const isRelogin = Boolean(control.dataset.relogin);

      if (loginProvider === "LibTV") {
        if (runningCountFor(current?.provider)) throw Error("请等当前平台生成结束后再切换连接。");
        const version = current?.version;
        let result;
        const started = await accountRequest("/api/libtv/direct/start",{version});
        if (!active()) return;
        pendingAuth = {provider:"LibTVDirect",flowId:started.flowId,qr:started.qr};
        paint();
        popover.querySelector(".sc-acc-auth-progress")?.scrollIntoView?.({block:"nearest"});
        while (active() && Date.now()<started.until) {
          await new Promise(resolve=>setTimeout(resolve,2000));
          if (!active()) return;
          result = await accountRequest("/api/libtv/direct/poll",{version,flowId:started.flowId});
          if (result.status === "authorized") break;
        }
        if (!active()) return;
        if (!result?.account) throw Error("二维码已过期，请重新扫码。");
        pendingAuth = null;
        adopt(result.account);
        notice = "已直连 LibTV。";
        void refreshQuote();
      } else if (loginProvider === "Lovart") {
        const opened = await canvasExtensionRequest({action:"lovart-open"});
        if (!active()) return;
        if (!Number.isInteger(opened.tabId)) throw Error(opened.error || "无法打开 Lovart 官网。");
        tabId = opened.tabId;
        pendingAuth = {provider:"Lovart", mode:isRelogin ? "relogin" : "connect"};
      } else if (control.hasAttribute("data-finish")) {
        notice = "正在核对 Lovart 账号与积分…";
        paint();
        const query = {action:"lovart-account", tabId};
        let result = await canvasExtensionRequest(query);
        if (!result.user && active()) {
          await new Promise(resolve => setTimeout(resolve, 900));
          if (!active()) return;
          result = await canvasExtensionRequest(query);
        }
        if (!active()) return;
        if (!result.user) throw Error(result.error || "尚未读到账号，请在 Lovart 官网完成登录。");
        const wasRelogin = pendingAuth?.mode === "relogin";
        const data = await accountRequest("/api/canvas-account/lovart", {version:current.version, user:result.user, account:result.account});
        if (!active()) return;
        tabId = null;
        pendingAuth = null;
        adopt(data);
        credits = result;
        notice = wasRelogin ? "已更换 Lovart 账号。" : "已连接并切换至 Lovart。";
        void refreshQuote();
      } else if (control.hasAttribute("data-authorize")) {
        const accessKey = popover.querySelector("[data-ak]")?.value.trim() || "";
        const secretKey = popover.querySelector("[data-sk]")?.value.trim() || "";
        if (!accessKey || !secretKey) throw Error("请填写两个密钥。");
        const data = await accountRequest("/api/canvas-account/lovart/authorize", {version:current.version, accessKey, secretKey});
        if (!active()) return;
        const balance = credits;
        editLovartKeys = false;
        adopt(data);
        credits = balance;
        notice = "已连接 Lovart 生成服务，后续切换平台会自动保留密钥。";
      }
    } catch (error) {
      if (active()) {
        if (pendingAuth?.provider === "LibTVDirect") pendingAuth = null;
        notice = error.message;
      }
    } finally {
      if (active()) {
        popup?.close();
        popup = null;
        busy = false;
        paint();
      }
    }
  }

  popover.addEventListener("click", event => {
    const control = event.target.closest("[data-close],[data-refresh],[data-login],[data-relogin],[data-switch],[data-finish],[data-auth-cancel],[data-toggle-keys],[data-authorize],[data-logout],[data-confirm-cancel],[data-confirm-ok]");
    if (control) void act(control);
  });

  let checkingQuotes = false;
  const quoteInterval = window.setInterval(async () => {
    if (disposed || checkingQuotes || document.hidden || current?.provider !== "Lovart" || !current?.generationAuthorized || !runId?.()) return;
    const version = current.version, scope = runId();
    checkingQuotes = true;
    try {
      const query = new URLSearchParams({version, runId:scope});
      const {quotes} = await accountRequest("/api/canvas-account/lovart/quotes?" + query);
      if (quotes[0] && !disposed && !document.hidden && scope === runId() && version === current?.version) {
        await answerLovartQuote(quotes[0], scope, version);
      }
    } catch (error) {
      if (!disposed && current?.version === version) { notice = error.message; paint(); }
    } finally { checkingQuotes = false; }
  }, 3000);

  paint();
  return {
    open: openPopover,
    refresh,
    libCredits,
    dispose() {
      disposed = true;
      listeners.abort();
      window.clearInterval(quoteInterval);
      revision++;
      attempt++;
      popup?.close();
      popover.remove();
    }
  };
}

const answeredQuotes = new Set();
export async function answerLovartQuote(quote, runId, version) {
  if (answeredQuotes.has(quote.id)) return;
  answeredQuotes.add(quote.id);
  try {
    const question = quote.kind === "video-plan"
      ? "Lovart 返回了待确认的分镜方案，还没有视频。要在原对话里按本镜原稿生成一条完整视频吗？继续可能会使用 Lovart 积分。"
      : "Lovart 报价 " + quote.cost + " 积分。确认使用当前账号生成？";
    const accept = window.confirm(quote.label + " · " + quote.model + " · 候选 " + quote.candidate + "\n" + question);
    await accountRequest("/api/canvas-account/lovart/quote", {id:quote.id, version, runId, accept});
  } catch (error) {
    answeredQuotes.delete(quote.id);
    throw error;
  }
}
