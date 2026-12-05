// Runs in Lovart's projects page. The site's own client authenticates its two read-only queries.
export async function readLovartAccount(expectedUser) {
  if (location.origin !== "https://www.lovart.ai") return {error:"请打开 Lovart 官网。"};
  const symbol = Symbol.for("mimo-director.lovart-account-v1");
  try {
    if (!window[symbol]) {
      const loader = window.TURBOPACK;
      if (!loader?.push || Array.isArray(loader)) return {waiting:true};
      const chunk = "mimo-director-lovart-account.js", id = "mimo-director-lovart-account";
      window[symbol] = new Promise((resolve, reject) => {
        loader.push([chunk, id, runtime => {
          try {
            const api = runtime.i(548997), paths = runtime.i(687170).default;
            resolve({profile: () => api.u(paths.getUserInfoByToken, {}), credits: () => runtime.i(666771).l()});
          } catch (error) { reject(error); }
        }]);
        loader.push([chunk, {otherChunks:[], runtimeModuleIds:[id]}]);
      });
    }
    const {profile, credits} = await window[symbol];
    const identity = await profile();
    if (identity?.code === 401) return {waiting:true};
    const user = identity?.data?.uuid, account = identity?.data?.nickname || identity?.data?.email || user;
    if (identity?.code !== 0 || typeof user !== "string" || !user || typeof account !== "string") {
      return {error:"无法确认 Lovart 官网账号，请刷新官网项目页。"};
    }
    if (expectedUser && expectedUser !== user) return {error:"官网已切换 Lovart 账号，请在画布退出后重新登录。"};
    const info = await credits();
    const confirm = await profile();
    if (confirm?.code !== 0 || confirm?.data?.uuid !== user) return {error:"Lovart 登录状态已变化，请重新读取。"};
    const {totalPower, usedPower} = info?.attr || {};
    const valid = value => Number.isFinite(value) && value >= 0;
    if (!valid(totalPower) || !valid(usedPower) || usedPower > totalPower) {
      return {user, account, error:"Lovart 官网未返回有效的个人积分。"};
    }
    return {user, account, balance:totalPower - usedPower};
  } catch {
    return {error:"Lovart 账号读取失败，请检查官网登录状态并刷新项目页。"};
  }
}
