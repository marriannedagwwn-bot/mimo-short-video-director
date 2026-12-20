import { DreaminaError, dreaminaPost, readDreaminaCatalogRows, readDreaminaCredits } from "./dreamina-http.js";
import { dreaminaDirectCatalog, directModelSpec, directResolution } from "./dreamina-direct-models.js";

export function videoCreditEstimate(config, metadata, {resolution, duration, count, videoDurations}) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 4 || !Number.isFinite(duration) || duration <= 0 ||
      !Array.isArray(videoDurations)) throw new DreaminaError("即梦视频报价参数无效。");
  const tiers = config?.resolution_price_configs;
  const matches = tiers?.filter(item => item.resolution === resolution);
  if (matches?.length !== 1) throw new DreaminaError("即梦未提供该分辨率的唯一报价。");
  const tier = matches[0];
  const key = videoDurations.length ? tier.price : tier.no_input_video_price ?? tier.price;
  if (!key?.benefit_type || key.resource_id !== "generate_video" || key.resource_sub_type !== "aigc")
    throw new DreaminaError("即梦视频计费项目无效。");
  const prices = metadata.filter(row => row.resource_type === key.resource_sub_type && row.resource_id === key.resource_id)
    .flatMap(row => row.benefits_pay_strategy).filter(row => row?.benefit_type === key.benefit_type);
  const price = prices[0]?.credit_strategy?.credit_pricing_info;
  if (prices.length !== 1 || !["second","count"].includes(prices[0].unit) || !Number.isFinite(price?.credit_unit_price) ||
      price.credit_unit_price <= 0 || !Number.isSafeInteger(price.min_charge_cnt) || price.min_charge_cnt < 0)
    throw new DreaminaError("即梦未返回有效的积分单价。");
  const inputVideoSeconds = videoDurations.reduce((sum, sec) => {
    if (!Number.isFinite(sec) || sec <= 0) throw new DreaminaError("即梦参考视频时长无效。");
    return sum + Math.ceil(sec);
  }, 0);
  // Per-second models with input video references bill output duration + input video duration (chargeInputVideoDuration).
  const units = prices[0].unit === "second" ? duration + inputVideoSeconds : 1;
  return Math.ceil(Math.max(units, price.min_charge_cnt) * price.credit_unit_price) * count;
}

export async function quoteDreaminaVideo(connection, spec) {
  if (connection.mode !== "direct" || spec?.type !== "video") throw new DreaminaError("仅支持即梦直连视频报价。");
  const [rows, credits, reply] = await Promise.all([
    readDreaminaCatalogRows(connection), readDreaminaCredits(connection),
    dreaminaPost("/commerce/v3/resource/benefit_metadata", {
      query_list:[{resource_type:"aigc",resource_id:"get_all",benefit_type_list:[]}]
    }, connection, "web_version=7.5.0&da_version=3.3.40&aigc_features=app_lip_sync")
  ]);
  connection.assertCurrent();
  const model = directModelSpec(dreaminaDirectCatalog(rows), "video", spec.model);
  const resolution = directResolution(model, spec.resolution === "" ? undefined : spec.resolution);
  const config = rows.videos.find(row => row.key === model.key).commercial_config;
  const metadata = reply.data?.metadata_list;
  if (!Array.isArray(metadata)) throw new DreaminaError("即梦未返回积分价目表。");
  return {balance:credits.total, cost:videoCreditEstimate(config, metadata, {...spec,resolution})};
}
