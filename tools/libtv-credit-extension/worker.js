
import {readLovartAccount} from "./lovart-account.js";

const origins = new Set(["http://localhost:4173", "http://127.0.0.1:4173"]);
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (!origins.has(sender.origin) || sender.frameId !== 0) return;
  if (message?.action === "lovart-open") {
    chrome.tabs.create({url:"https://www.lovart.ai/zh/projects"}).then(tab => respond({tabId:tab.id}),
      () => respond({error:"无法打开 Lovart 官网。"}));
    return true;
  }
  if (message?.action === "lovart-account") {
    readLovart(message).then(respond, () => respond({error:"请重新打开 Lovart 官网项目页。"}));
    return true;
  }
  if (message?.action !== "libtv-credits") return;
  async function read() {
    const { account, spec } = message;
    if (!account || typeof account.user !== "string" || !Number.isSafeInteger(account.team)) throw Error("请先在模型设置中连接 LibTV。");
    if (spec && (!["video", "image"].includes(spec.type) || typeof spec.model !== "string" || spec.model.length > 150 ||
        !Number.isInteger(spec.count) || spec.count < 1 || spec.count > 4)) throw Error("本次生成参数无效。");
    const tabs = await chrome.tabs.query({url:["https://www.libtv.com/canvas*", "https://www.liblib.tv/canvas*"]});
    if (!tabs.length) throw Error("请在此 Chrome 中打开已登录的 LibTV 画布。");
    let reason;
    for (const tab of tabs.sort((a,b) => Number(b.active) - Number(a.active))) {
      try {
        const target = {tabId:tab.id};
        await chrome.scripting.executeScript({target,world:"MAIN",files:["official-page.js"]});
        const [{ result }] = await chrome.scripting.executeScript({target,world:"MAIN",
          func:(account,spec) => window[Symbol.for("mimo-director.credit-reader")](account,spec), args:[account,spec || null]});
        if (result?.matched) return result;
        reason = result?.error || reason;
      } catch { reason ||= "LibTV 画布暂不可读取，请刷新官网画布。"; }
    }
    throw Error(reason || "官网与项目连接的 LibTV 账户不同。");
  }
  read().then(respond, error => respond({error:error.message}));
  return true;
});

async function readLovart({tabId, user}) {
  if (!Number.isInteger(tabId) && (typeof user !== "string" || !user)) return {error:"请先登录 Lovart。"};
  const tabs = Number.isInteger(tabId) ? [await chrome.tabs.get(tabId)] :
    await chrome.tabs.query({url:"https://www.lovart.ai/*"});
  let failure = {error:"请在此 Chrome 打开已登录的 Lovart 官网项目页。"};
  for (const tab of tabs) {
    if (!tab.url?.startsWith("https://www.lovart.ai/")) continue;
    if (tab.status === "loading") { failure = {waiting:true}; continue; }
    try {
      const [{result}] = await chrome.scripting.executeScript({target:{tabId:tab.id}, world:"MAIN",
        func:readLovartAccount, args:[user || null]});
      if (result?.user) return result;
      if (result) failure = result;
    } catch { /* Another tab may have completed sign-in. */ }
  }
  return failure;
}
