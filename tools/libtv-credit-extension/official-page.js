// Loaded in the official canvas so its own billing client can use the signed-in session.
async function readOfficialCredits(account, spec) {
  if (!["https://www.libtv.com", "https://www.liblib.tv"].includes(location.origin) || location.pathname !== "/canvas") return;
  const moduleId = "mimo-director-read-billing-1";
  const symbol = Symbol.for(moduleId);
  try {
    if (!window[symbol]) {
      const loader = window.TURBOPACK;
      if (!loader?.push || Array.isArray(loader)) throw Error();
      const chunk = "mimo-director-read-billing.js";
      // These exports belong to the published canvas build. A changed API must invalidate the quote.
      window[symbol] = new Promise((resolve, reject) => {
        loader.push([chunk, moduleId, runtime => {
          try {
            resolve({
              vip: runtime.i(185264).vipInfoStore,
              stores: runtime.i(216257).G,
              quote: runtime.i(299750).calculatePower,
              normalize: runtime.i(459812).b,
              build: runtime.i(10036).buildRequestData
            });
          } catch (error) { reject(error); }
        }]);
        loader.push([chunk, {otherChunks:[], runtimeModuleIds:[moduleId]}]);
      });
    }
    const {vip, stores, quote, normalize, build} = await window[symbol];
    const sameAccount = () => {
      const state = vip.getState();
      return state.vipInfoOwnerUuid === account.user && !!state.vipInfo
        && Number(state.vipInfo.teamId || 0) === account.team
        && (stores.canvas?.projectTeamId == null || Number(stores.canvas.projectTeamId) === account.team);
    };
    if (!sameAccount()) return {error:"官网与项目的 LibTV 账户或团队不同，或官网尚未登录。"};
    if (!await vip.getState().syncVipInfoResult() || !sameAccount()) return {error:"LibTV 账户积分读取失败，请检查官网登录状态。"};
    const attr = vip.getState().vipInfo.attr;
    const valid = n => Number.isFinite(n) && n >= 0;
    const general = valid(attr?.usablePower) ? attr.usablePower :
      valid(attr?.totalPower) && valid(attr?.usedPower) ? Math.max(0, attr.totalPower - attr.usedPower) : null;
    const tv = attr?.libtvUsablePower ?? 0;
    const cards = attr?.exPowerSummary?.usablePower ?? 0;
    if (![general,tv,cards].every(valid)) return {matched:true,error:"官网未返回可用积分。"};
    const balance = general + tv + cards;
    if (!spec) return {matched:true,balance};

    try {
      const model = stores.global?.getModel(spec.type, spec.model);
      if (!model?.modelVendor) throw Error("官网未加载此模型，请刷新 LibTV 画布。");
      const mode = spec.type === "image" ? (spec.reference ? "image2image" : "text2image") :
        (spec.reference ? "mixed2video" : "text2video");
      const settings = {ratio:spec.ratio};
      if (spec.type === "video") settings.duration = spec.duration;
      if (spec.type === "image" && spec.model === "lib-image-2") Object.assign(settings,{quality:"low",resolution:"1K"});
      if (spec.resolution) settings.resolution = spec.resolution;
      const normalized = normalize(settings, {}, model, mode);
      const inputs = {model:spec.model,modeType:mode,count:1,prompt:"",settings:normalized.settings,advancedSettings:normalized.advancedSettings};
      if (spec.reference) {
        const imageCount = spec.imageCount ?? (spec.type === "image" ? 1 : 0);
        if (!Number.isSafeInteger(imageCount) || imageCount < 0 || imageCount > 100) throw Error("参考图片数量无效。");
        // The quote requires URL-shaped slots for its reference lists. Use a reserved, non-resolving
        // domain and only the selected media types/counts/durations. Never send the user's media or prompt.
        const refs = Array.from({length:imageCount}, () => ({type:"image"}));
        for (const [type, durations] of [["video",spec.videoDurations], ["audio",spec.audioDurations]]) {
          if (durations == null) continue;
          if (!Array.isArray(durations) || durations.length > 100) throw Error("参考素材数量无效。");
          for (const duration of durations) {
            if (!valid(duration) || duration === 0) throw Error("参考媒体时长未知，无法取得准确报价。");
            refs.push({type,duration});
          }
        }
        if (!refs.length) throw Error("参考素材信息不完整，请重新选择节点。");
        refs.forEach(({type,duration}, index) => {
          const url = "https://mimo.invalid/reference/" + type + "/" + (index + 1);
          (inputs[type + "List"] ||= []).push({url,mediaType:type,durationSec:duration});
        });
      }
      const nodeId = (spec.type === "video" ? "v-" : "i-") + crypto.randomUUID().slice(0,10);
      const request = build(inputs, spec.type, nodeId, stores.canvas?.projectId || "", stores.global.getModel, undefined, account.team);
      if (request?.model !== spec.model || !request.params || (request.params.modeType && request.params.modeType !== mode)) {
        throw Error("官网未确认所选模型的报价参数。");
      }
      const response = await quote(request, sameAccount);
      if (!sameAccount()) return {error:"官网账户已切换，请重新查询积分。"};
      if (response?.code !== 0 || !valid(response.data?.power)) {
        const code = Number.isFinite(response?.code) ? "（" + response.code + "）" : "";
        throw Error("LibTV 报价" + code + "：" + (response?.msg || "官网未返回有效积分"));
      }
      return {matched:true,balance,cost:response.data.power * spec.count};
    } catch (error) { return {matched:true,balance,error:String(error.message || "官网报价暂不可用。").slice(0,180)}; }
  } catch { return {error:"无法读取官网计费接口，请刷新 LibTV 画布并检查积分扩展版本。"}; }
}

window[Symbol.for("mimo-director.credit-reader")] = readOfficialCredits;
