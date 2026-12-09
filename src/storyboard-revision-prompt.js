import {revisionPrompt} from "./storyboard-editorial.js";
import { styleBiblePromptInput } from "./director-plan-style-bibles.js";
export function storyboardRevisionPrompt(context) {
  const old=revisionPrompt({ ...context, input: styleBiblePromptInput(context.input, "storyboardGuide") });
  const marker='## 先判断问题，再修改';
  if (!old.includes(marker)) throw new Error('Revision prompt anchor changed');
  return old.replace(marker, `${marker}
- 先区分用户明确的修订要求与外部编辑意见。用户明确选择了某种表达时，在已有授权内由你亲自设计并写出具体修订，不能以“原稿也有另一种合理解释”为由忽略该选择。其余编辑意见仍按下述保守尺度独立判断；意见中的示例不是必须照抄的答案。
- 让修改落在观众真正能看见、听见的表演里。只改剧情作用、情绪目标、验收条件或解释性说明，不等于修好了实际场面。不要让正文写一种动作、说明和验收又要求另一种动作。
- 需要澄清动作依据时，从已有空间、物件和人物状态中自行选择足以读懂的可见信息；不机械增加一次失败或另起一段情节。检查人物是否能从当前站位完成所写动作。
- 紧张场面不必每段都有新增动作或切镜。持续停留若已成立，可以保留并给表演引导；确有必要修订时，以已有动作的替换、精简或联动为先，避免堆叠受苦特征或升级危险。但若本片属快节奏轻喜剧或附带喜剧风格圣经，修稿时主动砍掉拖沓发呆镜、冗余拆拍与慢动作拉长收尾，保留鲜活的 Q 版表情（O_O/豆豆眼/大汗滴）、开心飘花星光与可爱动作人声，不把慢动作注水当成有效停留保住。
- 尾声检查给予与接受的方向、双方反应和手部动作顺序；在既有时长内安排，不把修订变成追加动作清单。保留已有效的观众先知道、角色后知道的同框关系和声音层次。
`);
}

