import { canvasDreaminaVideoGroups } from "./shot-video-resolutions.js";

// Both media editors use the same anchored menu. Rows keep provider and model identity separate.
let openMenu;

const symbols = {
  magi: "M6 3h12v3l-9 6 9 6v3H6v-3l3-2m6-8 3-2M6 4v2l12 12",
  seedance: "M4 6v12m5-10v8m5-12v16m5-14v12",
  gemini: "M12 2c1 6 4 9 10 10-6 1-9 4-10 10C11 16 8 13 2 12c6-1 9-4 10-10Z",
  wan: "m7 4 10 0 5 8-5 8H7l-5-8z M7 4l5 8 5-8 M2 12h10l-5 8m5-8 5 8",
  kling: "M9 14a5 5 0 0 1 0-7l2-2a5 5 0 0 1 7 7l-2 2 M15 10a5 5 0 0 1 0 7l-2 2a5 5 0 0 1-7-7l2-2",
  image: "M4 5h16v14H4z M5 17l5-5 3 3 3-4 4 5 M8 9h.1",
  video: "M4 5h16v14H4z M10 9l5 3-5 3z",
  local: "M5 5h14v14H5z M9 9h6v6H9z M8 2v3m8-3v3M8 19v3m8-3v3M2 8h3m-3 8h3m14-8h3m-3 8h3"
};

export function mediaModelIcon(provider, model, stage) {
  let symbol = stage === "imageGeneration" ? symbols.image : symbols.video;
  if (/^magi-/i.test(model)) symbol = symbols.magi;
  else if (provider === "Seedance" || (provider === "Dreamina" && stage === "shotVideo") || /^star-video/i.test(model)) symbol = symbols.seedance;
  else if (/^wanx/i.test(model)) symbol = symbols.wan;
  else if (/^kling-/i.test(model)) symbol = symbols.kling;
  else if (provider === "GeminiImage" || provider === "GeminiOmni" || provider === "Veo") symbol = symbols.gemini;
  else if (provider === "LocalH3") symbol = symbols.local;
  return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + symbol + '"/></svg>';
}

export function closeCanvasModelMenu() {
  openMenu?.close();
}

function mountPopover(trigger, menu) {
  const toggle = openMenu?.trigger === trigger;
  closeCanvasModelMenu();
  if (toggle) return null;
  const listeners = new AbortController();
  const { signal } = listeners;
  function close(restoreFocus = false) {
    listeners.abort();
    observer.disconnect();
    menu.remove();
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    openMenu = null;
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  function position() {
    const box = trigger.getBoundingClientRect();
    if (!box.width || !box.height || box.bottom < 0 || box.top > window.innerHeight) { close(); return; }
    const gap = 5, margin = 8;
    const above = box.top - margin - gap, below = window.innerHeight - box.bottom - margin - gap;
    const up = above >= Math.min(menu.scrollHeight, 360) || above >= below;
    menu.style.maxHeight = Math.max(0, Math.min(up ? above : below, 402)) + "px";
    menu.style.left = Math.max(margin, Math.min(box.left, window.innerWidth - menu.offsetWidth - margin)) + "px";
    menu.style.top = (up ? box.top - gap - menu.offsetHeight : box.bottom + gap) + "px";
  }
  const observer = new ResizeObserver(position);
  openMenu = { trigger, close };
  (trigger.closest("dialog[open]") || document.fullscreenElement || document.body).append(menu);
  trigger.setAttribute("aria-expanded", "true");
  trigger.setAttribute("aria-controls", menu.id);
  position();
  if (signal.aborted) return;
  observer.observe(trigger);
  observer.observe(menu);
  const focusFirst = () => (menu.querySelector('input:checked:not(:disabled),[aria-checked="true"]') || menu.querySelector('input:enabled,button:enabled'))?.focus({ preventScroll: true });
  focusFirst();
  window.addEventListener("resize", position, { signal });
  document.addEventListener("scroll", event => { if (!menu.contains(event.target)) position(); }, { capture: true, signal });
  const dismissOutside = event => {
    if (!menu.contains(event.target) && !trigger.contains(event.target)) close();
  };
  document.addEventListener("pointerdown", dismissOutside, { capture: true, signal });
  document.addEventListener("focusin", dismissOutside, { signal });
  document.addEventListener("wheel", dismissOutside, { capture: true, passive: true, signal });
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  });
  return { close, position, focusFirst, signal };
}

function groupDreaminaModels(options,label) {
  const headings = new Map();
  const models = options.filter(item=>item.provider === "Dreamina");
  if (models.length < 4) return {items:options,headings};
  const series = label === "视频模型" ? ["Seedance","HappyHorse","HappyWan","Wan","Vidu","Kling"] : ["Seedream"];
  const groups = new Map(series.map(name=>[name,[]]));
  const other = "其他即梦" + label;
  groups.set(other,[]);
  for (const item of models) {
    const name = item.name.trim().replace(/^即梦\s*/u,"").toLowerCase();
    const family = series.find(prefix=>name.startsWith(prefix.toLowerCase()));
    groups.get(family ?? other).push(item);
  }
  const visible = [...groups].filter(([,rows])=>rows.length);
  if (visible.length < 2) return {items:options,headings};
  // Keep the selected family visible on open, and catalogue order within each family.
  visible.sort(([,a],[,b])=>Number(b.some(row=>row.current))-Number(a.some(row=>row.current)));
  const items = options.filter(item=>item.provider !== "Dreamina");
  let index = options.indexOf(models[0]);
  for (const [name,rows] of visible) {
    headings.set(index,name === "Seedream" ? "Seedream / 图片系列" : name);
    items.splice(index,0,...rows);
    index += rows.length;
  }
  return {items,headings};
}

export function showCanvasModelMenu(trigger, { label, options, select, connect, escape }) {
  const menu = document.createElement("div");
  menu.className = "sc-model-menu";
  menu.id = "canvasModelMenu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  let items;
  function render() {
    const grouped = groupDreaminaModels(options(),label);
    items = grouped.items;
    menu.innerHTML = items.map((item, index) =>
      (grouped.headings.has(index) ? '<div class="sc-model-group" role="presentation">' + escape(grouped.headings.get(index)) + '</div>' : '') +
      '<button type="button" role="menuitemradio" aria-checked="' + item.current + '" tabindex="-1" data-choice="' + index + '" title="' + escape(item.model) + '">' +
      '<span class="sc-model-icon">' + item.icon + '</span><span class="sc-model-name">' + escape(item.name) +
      (item.current ? '<small>当前模型</small>' : '') + '</span><span class="sc-model-source">' + escape(item.source) + '</span></button>'
    ).join("") + (connect && !items.some(item => ["LibTV","Lovart","Dreamina"].includes(item.provider))
      ? '<button type="button" role="menuitem" tabindex="-1" data-connect>连接生成账号</button>' : '');
  }
  render();
  const mounted = mountPopover(trigger, menu);
  if (!mounted) return;
  const { close, position, focusFirst, signal } = mounted;
  menu.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-connect")) {
      button.disabled = true;
      await connect(message => { button.textContent = message; });
      if (signal.aborted) return;
      button.disabled = false;
      if (options().some(item => ["LibTV","Lovart","Dreamina"].includes(item.provider))) { render(); position(); focusFirst(); }
      return;
    }
    const item = items[Number(button.dataset.choice)];
    close(true);
    if (!item.current) select(item);
  });
  menu.addEventListener("keydown", event => {
    if (event.key === "Tab") { close(true); return; }
    const buttons = [...menu.querySelectorAll("button:enabled")];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement);
    let next;
    if (event.key === "ArrowDown") next = (index + 1) % buttons.length;
    else if (event.key === "ArrowUp") next = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    else return;
    event.preventDefault();
    buttons[next].focus();
  });
}

export function canvasParameterSummary(values, escape) {
  const [width, height] = values[0].split(":").map(Number);
  return '<i class="sc-format-icon' + (height > width ? ' portrait' : '') + '" aria-hidden="true"></i>' + values.map(value =>
    '<span>' + escape(value) + '</span>').join('') + '<i class="sc-model-caret" aria-hidden="true"></i>';
}

export function showCanvasParameterMenu(trigger, { groups, select, escape }) {
  const panel = document.createElement("div");
  panel.id = "canvasParameterMenu";
  panel.className = "sc-parameter-menu";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "生成参数");
  function render() {
    const active = panel.contains(document.activeElement) ? document.activeElement : null;
    const params = groups();
    const displayed = trigger.id === "shotVideoCanvasParameters" ? canvasDreaminaVideoGroups(params) : params;
    panel.innerHTML = displayed.map(({ key, label, value, choices, note }) =>
      '<fieldset><legend>' + escape(label) + '</legend><div class="sc-parameter-values">' +
      choices.map(choice => '<label><input type="radio" name="canvas-param-' + escape(key) +
        '" data-param="' + escape(key) + '" value="' + escape(choice.value) + '"' +
        (value === choice.value ? ' checked' : '') + (choice.disabled ? ' disabled' : '') +
        '><span>' + escape(choice.label) + '</span></label>').join('') +
      '</div>' + (note ? '<small>' + escape(note) + '</small>' : '') + '</fieldset>').join('');
    if (active) Array.from(panel.querySelectorAll('input:enabled')).find(input =>
      input.name === active.name && input.checked)?.focus({preventScroll:true});
  }
  render();
  if (!mountPopover(trigger, panel)) return;
  openMenu.refresh = render;
  panel.addEventListener('change', event => {
    const input = event.target;
    if (input.matches('input:checked')) select(input.dataset.param, input.value);
  });
}

export function refreshCanvasParameterMenu(trigger) {
  if (openMenu?.trigger === trigger) openMenu.refresh?.();
}
