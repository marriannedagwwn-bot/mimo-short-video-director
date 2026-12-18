const extensionId = "peefiefknlfobenglpmennjkonafdlol";
const installHint = "请在此 Chrome 的扩展程序中加载或重新加载 tools/libtv-credit-extension，然后重试。";

export function queryLibTvCredits(account, spec) {
  if (!account) return Promise.reject(Error("请先在画布右上角登录 LibTV。"));
  const dreamina = account.provider === "Dreamina";
  if (account.direct) return fetch(dreamina ? "/api/canvas-account/dreamina/quote" : "/api/libtv/direct/quote",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({version:account.version,spec})
  }).then(async response=>{
    const data = await response.json();
    if (!response.ok) throw Error(data.error?.message || data.error || (dreamina ? "即梦报价失败。" : "LibTV 直连报价失败。"));
    return data;
  });
  return Promise.reject(Error("请在画布账号里重新扫码连接 LibTV。"));
}

export function canvasExtensionRequest(message) {
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.sendMessage) return Promise.reject(Error(installHint));
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(Error("官网响应超时，请重试。")), 18000);
    runtime.sendMessage(extensionId, message, response => {
      clearTimeout(timer);
      if (runtime.lastError || !response) reject(Error(installHint));
      else resolve(response);
    });
  });
}

export function creditDecision(result, needsQuote) {
  const valid = value => Number.isFinite(value) && value >= 0;
  const balance = valid(result?.balance) ? result.balance : null;
  if (result?.error || balance === null || (needsQuote && !valid(result.cost))) {
    return {balance, error:result?.error || "官网未返回有效积分信息。", allowed:false};
  }
  const cost = needsQuote ? result.cost : null;
  return {balance,cost,allowed:!needsQuote || cost <= balance};
}

// One active selection. Rebuilding its DOM can reuse the result, changing any pricing
// input immediately invalidates it. A submit always obtains a fresh decision.
export function canvasCreditCheck(inputs, paint, query = queryLibTvCredits) {
  let revision = 0, key, current, pending;
  async function refresh(force = false) {
    const input = inputs();
    const nextKey = JSON.stringify(input);
    if (!force && nextKey === key) { paint(current,input); return pending || current; }
    const owner = ++revision;
    key = nextKey;
    current = input ? {pending:true,allowed:false,balance:current?.accountKey === JSON.stringify(input.account) ? current.balance : null,
      accountKey:JSON.stringify(input.account)} : null;
    paint(current,input);
    if (!input) { pending = null; return; }
    const request = (async () => {
      let result;
      try { result = await query(input.account,input.spec); }
      catch (error) { result = {error:error.message}; }
      if (owner !== revision || JSON.stringify(inputs()) !== nextKey) return;
      current = {...creditDecision(result,!!input.spec),accountKey:JSON.stringify(input.account)};
      pending = null;
      paint(current,input);
      return current;
    })();
    pending = request;
    return request;
  }
  return { refresh, async verify(selection, type, count) {
    const requested = inputs();
    if (!requested?.spec || requested.selection !== selection || requested.spec.type !== type || requested.spec.count !== count) throw Error("当前节点或模型已变化，请重新检查报价。");
    const preview = key === JSON.stringify(requested) ? current?.cost : undefined;
    const result = await refresh(true);
    if (!result || JSON.stringify(requested) !== JSON.stringify(inputs())) throw Error("生成参数已变化，请核对新的积分报价。");
    if (!result.allowed) throw Error(result.error || "积分不足");
    if (requested.account?.provider === "Dreamina" && preview !== result.cost)
      throw Error("即梦报价已更新为 " + result.cost + " 积分，请核对后重新点击生成。");
  }, get allowed() { return current?.allowed === true && key === JSON.stringify(inputs()); },
  dispose() { revision++; pending = null; key = undefined; } };
}
