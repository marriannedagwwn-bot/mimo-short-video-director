import { cameraSheets } from "../public/shot-camera.js";
import { InputError, OutputContractError } from "./validation.js";

export async function selectCanvasCameras(workflow, shot, input) {
  const {requests, sheets} = input;
  if (!Array.isArray(requests) || !requests.length || requests.length > shot.beats.length ||
      new Set(requests.map(request => request?.startSeconds)).size !== requests.length) {
    throw new InputError("请选择本镜有效的分镜时间段。");
  }
  const beats = requests.map(request => {
    const beat = shot.beats.find(item => item.startSeconds === request?.startSeconds);
    const requirement = request?.requirement ?? "";
    if (!beat || typeof requirement !== "string" || requirement.length > 500) {
      throw new InputError("机位要求或分镜时间段无效。");
    }
    return {...beat, requirement:requirement.trim()};
  });
  const jpeg = /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/u;
  if (!Array.isArray(sheets) || sheets.length !== cameraSheets.length ||
      sheets.some(sheet => typeof sheet !== "string" || sheet.length > 1600000 || !jpeg.test(sheet))) {
    throw new InputError("全景机位候选图无效。");
  }

  const hasOverride = input.modelOverrides?.shotVideoPrompt || input.modelSelection?.shotVideoPrompt;
  const stage = workflow.hasExplicitShotVideoPromptDefault !== false || hasOverride ? "shotVideoPrompt" : "animationPlan";
  const settings = workflow.resolveStage(stage, input);
  if (!workflow.hasLiveClient || settings.provider === "DeepSeek") {
    throw new InputError("AI 选机位需要支持图片输入的单镜写稿模型。");
  }
  const frames = sheets.map((dataUrl, i) => ({
    label:`机位候选 ${cameraSheets[i][0].id} 至 ${cameraSheets[i].at(-1).id}`, dataUrl
  }));
  return workflow.generateStageJson(stage, input, {
    frames,
    systemPrompt:"你是分镜摄影师。接触表中的缩略图都是同一场景从全景投影出来的实际取景，用缩略图上方白色编号识别画面。只按可见画面选取。",
    prompt:[
      "按给定分镜的表演空间、景别、左右站位和用户对该段的可见性要求选机位。角色之后才入画，检查是否留出走位空间。每段独立选一张。",
      "全景应更宽，能交代人物与目的地。先确认指定物件和建筑边界在同一张图里清楚可见，再比较构图。遇到无法满足的明确要求，id 写 0 并说明原因。",
      '输出 JSON {"choices":[{"startSeconds":分镜原始起始秒数,"id":缩略图编号,"visible":"一句可在画面核对的构图说明"}]}。每个时间段恰好一次，保留原始秒数的小数。',
      JSON.stringify(beats)
    ].join("\n"),
    validate(value) {
      const rows = value?.choices;
      if (!Array.isArray(rows) || rows.length !== beats.length) {
        throw new OutputContractError("AI 返回的机位数量与所选分镜不符。");
      }
      const lastId = cameraSheets.at(-1).at(-1).id;
      return beats.map(beat => {
        const row = rows.find(item => item?.startSeconds === beat.startSeconds);
        if (!row || !Number.isInteger(row.id) || row.id < 0 || row.id > lastId ||
            typeof row.visible !== "string" || !row.visible.trim() || row.visible.length > 500) {
          throw new OutputContractError("AI 返回的分镜编号、取景编号或说明无效。");
        }
        return {startSeconds:beat.startSeconds, endSeconds:beat.endSeconds, id:row.id, visible:row.visible.trim()};
      });
    }
  });
}
