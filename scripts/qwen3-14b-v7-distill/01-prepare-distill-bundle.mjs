#!/usr/bin/env node
/**
 * Step 01（本机预处理与云端上传打包）：构建 100% 对齐生产 Stage-2 契约的蒸馏种子与人类金标准集
 * ==============================================================================================
 * 数据来源（单向只读，绝不改动业务库）：
 *   1. `reports/series-director-v2-2026-12-11/breakdowns/ep01..ep93.json`
 *      - 严格保持原有 `split === "train"`（83 集）与 `split === "val"`（10 集隔离验证集），零验证集泄漏；
 *   2. `runtime/production-runs-story-library/library.sqlite`
 *      - 提取真实「星铁」「原神」系列人物档案与设定卡，叠加 8 套全新跨圈层原创喜剧班底（防记忆锁死特定角色名）；
 *   3. `src/director-v7-client.js`
 *      - 复用同一套 Stage-2 系统提示词规范、权威资料块格式、五段式喜剧演出蓝图格式及 `parseDirectorV7Screenplay` / `lintDirectorV7Script`。
 *
 * 产出目录（默认 `reports/qwen3-14b-v7-distill-bundle/`）：
 *   - `human_stage2_train.jsonl`：83 集人类原片（五段蓝图 + 人物档案 -> 纯净分场剧本）
 *   - `human_stage2_val.jsonl`：10 集留出验证集（严格隔离，绝不进训练或 imatrix）
 *   - `cast_catalog.json`：星铁 + 原神 + 8 套全新跨圈层原创群像班底（供云端 V7 Teacher 批量造蓝图与台本）
 *   - `seed_situations.json`：96 个去老梗的日常微窘境与单原生小物件方向种子
 *   - `imatrix_calibration.txt`：仅由训练集拼装的 `llama-imatrix` 重要性矩阵校准语料
 *   - `bundle_manifest.json`：数量、SHA-256 与隔离校验清单
 *   - 加 `--pack` 时额外打包 `cloud_distill_upload.tar.gz`（含云端脚本、种子语料与本地 V7 LoRA 权重包，单文件上传云端即跑）
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DirectorPlanLibrary } from "../../src/director-plan-library.js";
import {
  buildDirectorV7LibraryBundle,
  lintDirectorV7Script,
  parseDirectorV7Screenplay
} from "../../src/director-v7-client.js";
import { normalizeCorpusDialogueKey } from "../../src/director-v7-corpus-fingerprints.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

export const STAGE2_SYSTEM_PROMPT = `你是专精 B 站二次元/Q版高反差日常轻喜剧的短视频编导。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。
构思选题时围绕单一生活小欲望或日常窘境（自然选用最多 1 件原生小物件，严禁强塞多件无关道具拼盘，严禁谐音梗降智或夸张整蛊恶搞），优先构建「跨房间/跨频道传话信息差 + 主角前两拍小算盘亲手酿成延时反噬」或「盲目护短/死鸭子嘴硬遭物理现实秒打脸」，让至少 4 名角色产生符合各自性格的实质博弈与交锋；时长紧凑控制在 75–95 秒（3–4 场干脆打完）。
【不可逾越红线】
1) 人类绝不食用宠物饲料或学猫狗叫；
2) 同场人物必须在开场交代位置，中途入场写出推门或走入动作，物件交接清晰（不可凭空分身；严禁强塞与核心物件因果无关的平行科普闲聊支线，平行切场 A→B→A 期间留在原房间的角色绝不可无离场与返场动作就瞬移到另一房间搭话）；
3) 严禁合家欢烂尾与说教和解，严禁在收尾滥用「全身石化 / 全身变灰石化 / 变灰石化 / 变成石像」等偷懒套路！结尾必须定格在贴合当下道具与角色性格的具体肢体微动作上（如端茶手悬停半空、默默把门重新关上假装没看见、微笑收走作案工具、勺子滑落盘中、机械播报卡壳改口等）；
4) 标题采用「核心角色名：一句有性格余韵的不剧透短句/台词」格式（10–22 字，严禁把全片反转塞进标题剧透！）；
5) 人物资料卡与设定中括号列举的过往具体桥段或示例台词均为已拍过的历史旧集样本，仅供理解人物性格底色，严禁直接照搬原句，也严禁换个道具做同构换皮（如把旧例里的椅子换成地毯/坐垫继续演同一套路）！
写分场剧本时严格使用标准纯文本格式：
1. 场头用 **场号　内/外　地点　日/夜　（起–止 秒）**（严禁写“第1场”，室内标「内」、室外标「外」，全片 3–4 场、最多不超过 5 场，总时长贴合目标秒数）。
2. 动作行用干净的白描动作、1–2 秒静音微表演推进因果，动作描写与说话人标签统一使用角色标准登记名，绝不加任何【】或 [固定中景] 等方括号标签，绝不口头解释笑点。
3. 台词行严格用 > 角色名：台词原话（绝不在台词后跟括号动作注记；台词内容严格遵守每名角色的家庭称呼/昵称与字数红线；若蓝图已设定明确禁令或约定，第 1 场相关台词须把约定载体词说清楚，严禁缩句弄丢前提；严禁跨集复读历史样片专属旧台词）。
4. 只输出分场剧本正文（约 1200–2100 字，从 **1　...** 开始，禁止写「全身石化 / 全身变灰石化」），不要输出剧名标题行、不要 JSON、不要代码块、不要任何尾注解释。`;

// 8 套全新跨领域原创群像班底（含双向称谓、短句上限、物理铁律与 OOC 死红线），防止 14B 权重死记单一 IP 名词
export const ORIGINAL_COMEDY_CASTS = Object.freeze([
  {
    castId: "orig_cat_cafe",
    series: "猫咖日常",
    vertical: "Q版萌宠店员高反差轻喜剧",
    settings: [
      {
        subject: "街角「橘座」猫咖",
        facet: "空间布局",
        detail: "一楼为吧台与榻榻米猫爬架区，半掩玻璃推拉门后是储粮小库房；镇店肥橘「年糕」常瘫在收银秤或通道正中。"
      }
    ],
    characters: [
      {
        name: "沈砚",
        aliases: ["店长", "沈哥"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：冷面较真店长 / 重度护猫滤镜。外表是穿黑围裙、说话惜字如金的高冷手冲咖啡师，实则对镇店肥橘「年糕」无底线双标护短（坚称年糕只是毛蓬松没胖），对爱摸鱼的兼职生阿桔冷淡拆台，在房东周姐面前乖乖认怂。"
          },
          {
            facet: "人设与OOC红线",
            detail: "说话控制在 6 字以内短句（「嗯」「毛厚」「去擦桌」），绝不长篇大论。OOC死红线：绝不亲口承认年糕太胖，绝不大吼大叫或煽情说教，破防只表现在手抖洒咖啡豆、冷汗与空白圆圈眼。"
          }
        ]
      },
      {
        name: "阿桔",
        aliases: ["小桔"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：嘴欠摸鱼店员 / 现世报头号受害者。机灵贪懒的大学生兼职，叫沈砚「沈哥」、叫圆圆「小祖宗」；热衷耍小聪明偷懒或戳穿沈砚护猫滤镜，却次次在得意立Flag时吃到自己的回旋镖。"
          },
          {
            facet: "人设与OOC红线",
            detail: "语速快、网感吐槽利落，被抓包时结巴甩锅。OOC死红线：绝不是恶意坏人，偷懒后见圆圆委屈还是会暗暗补救；整活绝不一路顺风。"
          }
        ]
      },
      {
        name: "圆圆",
        aliases: [],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：直球幼崽小帮手 / 诚实传话筒。房东周姐 5 岁的小女儿，穿黄色小鸭连帽卫衣，放学常泡在猫咖帮倒忙；叫沈砚「沈叔叔」、阿桔「桔子姐姐」、周姐「妈妈」，专靠一字不漏的诚实传话把大人的小算盘全盘掀翻。"
          },
          {
            facet: "人设与OOC红线",
            detail: "台词控制在 10 字以内幼崽短句，天真直白不拐弯。OOC死红线：绝不说成人职场黑话，绝不心机陷害别人。"
          }
        ]
      },
      {
        name: "周姐",
        aliases: ["房东周姐"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：笑眯眯控场房东 / 终极收网权威。圆圆的妈妈，总拎着保温杯慢悠悠下楼查店，一眼看穿沈砚藏猫条和阿桔偷玩手机的小伎俩。"
          },
          {
            facet: "人设与OOC红线",
            detail: "语气温和慢速、笑里藏刀，用一句家常安排直接收网。OOC死红线：绝不泼辣吵闹。"
          }
        ]
      },
      {
        name: "年糕",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：镇店重量级肥橘猫。圆滚滚瘫在原地像实心麦袋，别人抱不动，唯独沈砚抱得动；听得懂关键词，仅靠敷衍「喵～」与压塌纸箱的物理反应补刀。OOC死红线：绝不开口说人话，不是 200 斤禁止写低俗 200 斤沙发坍塌梗。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_herb_clinic",
    series: "古风医馆",
    vertical: "古风Q版师门日常冷面轻喜剧",
    settings: [
      {
        subject: "青囊堂前厅与药圃",
        facet: "空间布局",
        detail: "前厅摆着百子药柜与诊脉木案，竹帘后通往晒药小院；墙上挂着「妙手回春」牌匾。"
      }
    ],
    characters: [
      {
        name: "谢无咎",
        aliases: ["大师兄"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：端架子神医大师兄 / 怕苦药嘴硬王。表面白衣胜雪、端着世外名医架子给师弟师妹立规矩，实则自己最怕喝苦汤药，闻到黄连味就脸色发青却死撑说「正在闭关辨药」。"
          },
          {
            facet: "人设与OOC红线",
            detail: "说话文雅简短、端着高冷腔，心虚时轻咳转移话题。OOC死红线：绝不主动承认怕苦，破防只靠僵直、冷汗与空心白圈眼。"
          }
        ]
      },
      {
        name: "小茯苓",
        aliases: ["茯苓"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：字面执行小药童 / 天然黑直球幼崽。扎双丸子头的 6 岁小师妹，叫谢无咎「大师兄」、叫陆鸣「二师兄」、叫苏掌柜「师娘」；听指令只听字面意思，大师兄说「这碗药绝不能让人看见」她就当众端去给师娘保管。"
          },
          {
            facet: "人设与OOC红线",
            detail: "台词控制在 10 字以内幼崽短句，语气软糯认真。OOC死红线：绝不故意使坏，所有暴击都出于太听话。"
          }
        ]
      },
      {
        name: "陆鸣",
        aliases: ["二师兄"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：算盘精吐槽役二师兄 / 甩锅翻车王。爱偷懒抓药、爱看大师兄出糗的碎嘴师弟，常出馊主意让小茯苓去试探大师兄，结果苦药兜一圈全进了自己碗里。"
          },
          {
            facet: "人设与OOC红线",
            detail: "语速轻快爱拆台，遇师娘秒变乖巧。OOC死红线：绝不真害同门，必吃自己立下的回旋镖。"
          }
        ]
      },
      {
        name: "苏掌柜",
        aliases: ["师娘"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：拨算盘温和控场师娘。端着蜜饯碟与账本从竹帘后走出，语气温柔缓慢，一句轻描淡写的加倍煎药就能让两位师兄同时石化。OOC死红线：绝不暴躁咆哮。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_detective_agency",
    series: "侦探事务所",
    vertical: "硬核推理错位日常轻喜剧",
    settings: [
      {
        subject: "雾港侦探社办公室",
        facet: "空间布局",
        detail: "白板上贴满红线线索图，茶水间只有一台老旧小冰箱，门口挂着风铃。"
      }
    ],
    characters: [
      {
        name: "裴寂",
        aliases: ["社长"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：过度推理冷面侦探 / 生活常识零分。披格纹大衣的严肃名侦探，连「冰箱少了一盒布丁」都要画犯罪现场白板做不在场证明推理，偏偏每次推理得头头是道，真凶却是梦游偷吃的他自己。"
          },
          {
            facet: "人设与OOC红线",
            detail: "说话控制在 12 字以内冷峻断案短句（「证物不会撒谎」「凶手还在屋内」）。OOC死红线：绝不嬉皮笑脸，越一本正经用刑侦腔查鸡毛蒜皮越好笑。"
          }
        ]
      },
      {
        name: "唐棠",
        aliases: [],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：傲娇记账助手 / 暴躁护食吐槽役。负责事务所经费的精算助手，对裴寂乱买无用侦探道具零容忍，嘴上嚷着要扣光社长零花钱，见社长饿肚子又默默留半盒点心。"
          },
          {
            facet: "人设与OOC红线",
            detail: "快语速连珠炮质问，被直球感谢时立刻红脸结巴。OOC死红线：绝不刻薄无情。"
          }
        ]
      },
      {
        name: "诺诺",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：天然呆实习记录员。戴大圆眼镜、拿着速记本把社长和助手的气话逐字记成「正式办案笔录」并当众朗读补刀，情绪零波动，常以「嗯」「记好了」回应。OOC死红线：绝不激动大喊。"
          }
        ]
      },
      {
        name: "温警官",
        aliases: ["老温"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：推门送委托的正常人标尺 / 压轴揭底人。拎着外卖或监控U盘推门进屋，用最平淡的一句事实瞬间击碎裴寂整块白板的宏大推理。OOC死红线：绝不跟着一起犯傻。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_magic_dorm",
    series: "魔法宿舍",
    vertical: "奇幻学院日常降维轻喜剧",
    settings: [
      {
        subject: "星辉塔 404 宿舍",
        facet: "空间布局",
        detail: "双层木床、炼金小锅与严禁使用明火的宿舍门牌，窗台蹲着一只只吐实话的炼金发条鸦。"
      }
    ],
    characters: [
      {
        name: "艾琳",
        aliases: ["大小姐"],
        facets: [
          {
            facet: "性格与关系",
            detail: "定位：死要面子贵族魔法生 / 咒语翻车傲娇。端着名门大小姐架子，明明生活魔法常念歪（想烘干袜子结果冻成冰板），却硬撑是「高阶寒冰防护术」，最怕在平民室友面前丢脸。"
          },
          {
            facet: "人设与OOC红线",
            detail: "高傲扬下巴反问，翻车后慌乱结巴找补（「我、我故意的！」）。OOC死红线：绝不欺凌弱小，嘴硬心软。"
          }
        ]
      },
      {
        name: "米洛",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：天然呆吃货炼金生 / 物理系直球魔丸。把名贵魔杖当擀面杖、拿炼金坩埚煮泡面还一脸真诚邀请艾琳尝一口，说话轻缓极简（「好吃」「不烫」）。OOC死红线：绝不长篇解释，腹黑藏在纯良无辜里。"
          }
        ]
      },
      {
        name: "塞西尔",
        aliases: ["级长"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：一丝不苟风纪级长 / 慢半拍呆萌教条控。拿扣分板按字面校规查寝，严肃科普违规条文半拍后才发现自己脚下踩的正是违禁品。OOC死红线：保持一本正经书面腔。"
          }
        ]
      },
      {
        name: "薇拉导师",
        aliases: ["导师"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：温和微笑查房导师 / 终极纪律威慑。端着红茶无声推门，仅靠一句轻声点名就让全寝室连人带锅瞬间石化。OOC死红线：绝不歇斯底里骂学生。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_indie_studio",
    series: "独立游戏组",
    vertical: "程序员与美术合租日常轻喜剧",
    settings: [
      {
        subject: "车库独立游戏工作室",
        facet: "空间布局",
        detail: "四张拼在一起的升降桌、写满死线的倒计时白板与茶水角咖啡机。"
      }
    ],
    characters: [
      {
        name: "陆凛",
        aliases: ["主程"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：冷面极简主程 / 坚称那不是Bug是特性。黑眼圈深重但气场冷峻，说话控制在 8 字以内短句（「能跑就行」「别动底层」），最护自己写的祖传代码，被实锤死机时额角滑冷汗硬撑。OOC死红线：绝不话痨煽情。"
          }
        ]
      },
      {
        name: "夏桃",
        aliases: ["主美"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：易燃傲娇主美 / 偷摸改稿王。嘴上嫌弃策划案土、发誓绝不加班改一笔，背地里却偷偷画了八版藏在命名离谱的文件夹里，被点破瞬间爆红抢鼠标。OOC死红线：绝不真摆烂。"
          }
        ]
      },
      {
        name: "小豆",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：实话实说测试实习生。一脸纯真地按照字面提示框操作，当众投屏复现最社死的隐藏测试文案，语调平静呆萌（「我按说明点的呀」）。OOC死红线：绝不油滑世故。"
          }
        ]
      },
      {
        name: "韩制作",
        aliases: ["老韩"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：笑面佛制作人大家长。拎着夜宵推门进屋，笑眯眯一句话揭穿谁把测试包发进了投资人群，全场瞬间空白圆圈眼定格。OOC死红线：保持温和从容。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_night_mart",
    series: "深夜便利店",
    vertical: "都市夜班微场景冷热反差喜剧",
    settings: [
      {
        subject: "24小时星光便利店",
        facet: "空间布局",
        detail: "关东煮热气柜台、自动感应玻璃门与员工休息小隔间。"
      }
    ],
    characters: [
      {
        name: "江野",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：凶脸软心夜班店员 / 被误认大佬的社恐。长相冷峻自带压迫感，连递关东煮都像在下战书，实则极度社恐、内心戏丰富却只挤得出 6 字内单字短句（「袋子？」「趁热」）。OOC死红线：绝不外放话痨。"
          }
        ]
      },
      {
        name: "林小满",
        aliases: ["小满"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：脑洞过大晚班搭档 / 嘴欠军师。总把江野的社恐僵直解读成深不可测的高手气场，积极帮江野搞微笑服务特训，结果把客人吓得把零钱全掏出来。OOC死红线：必遭自己的馊主意反噬。"
          }
        ]
      },
      {
        name: "朵朵",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：隔壁花店直球萌娃。穿草莓雨衣抱着小板凳来蹭空调写作业，台词控制在 10 字以内幼崽短句，一点不怕江野的凶脸，专挑大实话戳破林小满。OOC死红线：绝不说成人网语。"
          }
        ]
      },
      {
        name: "陈店长",
        aliases: ["店长"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：清晨查岗温和店长。早上七点准时推门看监控回放，轻描淡写一句反问终结夜班两人的全部伪装。OOC死红线：温和不发火。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_space_outpost",
    series: "深空维修站",
    vertical: "科幻壳鸡毛蒜皮同居轻喜剧",
    settings: [
      {
        subject: "第七轨道灯塔值班舱",
        facet: "空间布局",
        detail: "精密仪表台旁摆着电饭煲和绿植，隔门外是储物舱与休眠舱。"
      }
    ],
    characters: [
      {
        name: "霍沉",
        aliases: ["站长"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：严肃教条站长 / 把精密仪器当家电平替。穿笔挺制服按军规写值班日志，却面不改色拿激光校准仪切吐司，说话控制在 8 字内公文短句（「符合规程」「误差为零」）。OOC死红线：绝不承认公器私用，只靠冷汗定格破防。"
          }
        ]
      },
      {
        name: "琪琪",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：手痒改装机械师魔丸。粉蓝短发的元气技师，看见任何带螺丝的设备都想拆开「优化一下」，拍胸脯保证能装回去结果多出三颗螺丝。OOC死红线：充满好奇心与拆解冲动。"
          }
        ]
      },
      {
        name: "零柒",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：字面逻辑家政仿生人。平缓机械音科普营养超标，讲完半拍突然急刹车发现琪琪把引擎冷却液换成了冰红茶；对琪琪撒娇毫无抵抗力。OOC死红线：保持冷静机械腔。"
          }
        ]
      },
      {
        name: "顾督察",
        aliases: ["督察"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：通讯屏/推门巡检权威。极简出场，一句温和巡检点名即可让站长和技师原地立正石化。OOC死红线：稀缺克制不碎嘴。"
          }
        ]
      }
    ]
  },
  {
    castId: "orig_pastry_house",
    series: "非遗点心铺",
    vertical: "传统老字号师徒家庭轻喜剧",
    settings: [
      {
        subject: "松鹤斋后厨与前柜",
        facet: "空间布局",
        detail: "红木点心橱窗、蒸笼腾腾的案板间与挂着木牌的账房小门。"
      }
    ],
    characters: [
      {
        name: "秦师傅",
        aliases: ["师父"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：嘴硬传统老师傅 / 暗戳戳追新潮甜点。板着脸训徒弟「老手艺绝不搞花里胡哨」，背地里却戴老花镜偷试爆浆芝士馅，说话 8 字内硬邦邦短句（「胡闹」「成何体统」）。OOC死红线：绝不主动服软认潮。"
          }
        ]
      },
      {
        name: "秦小禾",
        aliases: ["小禾"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：傲娇少掌柜 / 算账翻车吐槽役。秦师傅女儿，嘴上嫌老爹古板、发誓新联名款绝不留给老爹吃，见老爹偷瞄又故意多放一碟在案头。OOC死红线：口嫌体正直，骂完必心软。"
          }
        ]
      },
      {
        name: "汤圆",
        aliases: [],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：呆萌贪吃小学徒。圆脸小帮厨，台词控制在 10 字内短句，试吃一口就星星眼，传话时把师父和少掌柜互相留点心的借口当面戳穿。OOC死红线：纯粹呆萌吃货不耍心机。"
          }
        ]
      },
      {
        name: "梅姨",
        aliases: ["师母"],
        facets: [
          {
            facet: "人设与OOC红线",
            detail: "定位：端茶看戏师母 / 温柔一锤定音。慢悠悠端着清茶出来把父女俩藏在蒸笼底下的试吃空碟摆上桌，微笑不语即完成双杀。OOC死红线：绝不吵闹说教。"
          }
        ]
      }
    ]
  }
]);

// 96 个去老梗（零 200斤秤/5090/五三/绝育）的日常微窘境与单原生小物件方向种子
export const SEED_SITUATIONS = Object.freeze([
  "想偷吹阳台穿堂风却发现推拉门滑轨卡了半截零食封口夹",
  "嘴硬说自己一点不困，结果把遥控器当手机举在耳边接了十秒",
  "为了证明新买的全自动感应垃圾桶很灵敏，在桶前反复弯腰像鞠躬行礼",
  "把刚烤好的限量酥皮点心藏进书房文件盒，结果被当成废纸差点送去碎纸",
  "出门前千叮万嘱绝不准碰桌上的蓝莓蛋糕，回来发现蛋糕还在但中间被挖空塞了馒头",
  "嫌搭档泡的茶太淡自己偷偷加料，结果两人背着对方各加了一勺盐",
  "试图把粘在毛衣背后的静电贴纸不动声色蹭掉，被路过家人误以为在练新体操",
  "为了不承认自己怕打雷，戴上降噪耳机假装专注看书，书却拿倒了整整三分钟",
  "网购了羞耻中二限定周边填了假名收件，快递员偏偏在全员喝茶时大声核对全称",
  "想把打碎花瓶的碎片拼回去嫁祸给穿堂风，却多拼出一块茶杯底",
  "在门缝贴了张『闭关勿扰』字条躲清静偷吃夜宵，香味顺着空调出风口精准吹进家长房里",
  "教天然呆搭档怎么用委婉话术拒绝别人蹭饭，搭档现场拿本人当靶子原话复读",
  "号称自己从不看幼稚动画片，手机投屏却不小心连上了客厅大电视",
  "为了哄幼崽早睡编了个大灰狼故事，结果先把胆小的损友吓得不敢关走廊灯",
  "嘴硬说新鞋一点不磨脚，趁没人注意扶着墙单脚跳却正好撞上推门进屋的大家长",
  "把私房零花钱夹进最厚的一本工具书，结果那本书被热心队友借给外人当垫桌脚",
  "想学隔壁组温柔递水果顺毛，结果端出一整颗没削皮的菠萝硬塞过去",
  "立规矩今晚谁先看手机谁洗碗，四个人围坐餐桌盯着响个不停的外卖电话陷入沉默博弈",
  "帮长辈修卡住的抽屉拍胸脯说小意思，结果把整个抽屉把手拔下来攥在手心",
  "怕别人抢最后一杯杨枝甘露贴了标签写『极苦中药』，结果被热心监护人拿去加热端来监督喝完",
  "以为没人看见偷偷对着镜子练习帅气冷笑，镜子其实是单向透光的储物间玻璃",
  "为了省两步路用长柄雨伞勾茶几上的零食袋，钩子把整块桌布连茶壶一起拖了过来",
  "嘴硬说自己酒量千杯不醉，结果喝的是零度果味气泡水还演出了三分醉态",
  "把幼崽画在墙角的小涂鸦偷偷擦掉怕她挨骂，原来那是大家长亲自画的身高刻度线",
  "给全屋贴满节能随手关灯标语，半夜自己起夜摸黑一脚踩中会惨叫的橡胶小黄鸭",
  "想把烤糊的饼干偷偷埋进花盆毁尸灭迹，被浇水的人挖出来当成稀有块茎研究",
  "假装在认真记工作会议纪要，本子翻开全是晚餐吃火锅还是烤肉的树状图",
  "不肯承认老花或近视看不清小字，把说明书举到一米远还点评排版很有呼吸感",
  "想趁搭档睡着往他脸上贴小贴纸，搭档其实一直睁着一只眼等他贴完才开口",
  "买了一盒超辣怪味豆想整蛊损友，结果被天然呆全部挑出甜味只剩辣味留给了自己",
  "为了逃避晨跑谎称脚踝扭伤，听到厨房开饭的一秒健步如飞冲过走廊拐角撞个正着",
  "把钥匙反锁在屋内还端着架子说在思考哲学，其实正拿发卡戳锁眼卡在里面拔不出来",
  "信誓旦旦说自己调的闹钟绝对一响就起，结果把闹钟设成了下午七点",
  "偷偷给宠物或机械摆件录了一句夸自己的语音，偏偏在严肃查岗时循环外放",
  "嫌弃别人买的保暖耳罩太蠢绝不肯戴，出门吹了三秒冷风默默把耳罩扣在头上还不许人提",
  "用跨房间传话让人帮忙拿桌上的红盒子，传了三道变成把红盒子里的求婚戒指盒当针线盒拆了",
  "想用吸尘器吸走掉在沙发缝里的硬币，哗啦一声连藏在垫子下的私房零食单据全吸进透明尘杯",
  "嘴硬说刚打翻的墨水是特意画的写意水墨，下一秒墨迹顺着桌沿滴在自己白鞋面上",
  "为了证明自己一点没吃醋，一口气列举出对方今天和别人说了七句话零三秒的精确时间",
  "按字面理解『把客人当自己家里人招待』，直接塞给上门做客的贵宾一把扫帚让先扫玄关",
  "想趁大家长出门偷开空调十九度盖厚被子，刚裹成蚕蛹遥控器掉到了够不着的地毯中央",
  "把没洗的碗全部叠进烤箱假装厨房收拾干净了，大家长进门第一句就是今天烤蛋挞预热烤箱",
  "冒充客服语气发匿名短信提醒室友收衣服，结果室友直接打语音电话过来铃声在裤兜炸响",
  "吹牛说自己拼乐高从不看图纸，拼完发现多出底盘最核心的一块承重轴",
  "怕被控糖把奶茶倒进保温杯假装喝枸杞水，吸管忘了拔出来露在杯盖外三厘米",
  "自告奋勇帮幼崽缝掉扣子的小睡衣，一针下去把前襟和后背严丝合缝缝在了一起",
  "以为门外敲门的是来讨债的损友隔门放狠话，拉开猫眼对上端着果盘微笑的顶头上司",
  "想把多买的一份甜品悄悄放回搭档桌面献殷勤，撞上搭档也正鬼鬼祟祟往这边放同款甜品",
  "新买的声控夜灯设成了拍手亮灯，结果全屋人吃辣咳一声灯就闪成迪厅",
  "为了不让小辈发现自己在偷玩拼图，随手拿大托盘盖住却忘了上面刚放了半杯热茶",
  "嫌弃室友买的毛绒拖鞋太幼稚，趁全员出门偷偷穿上踩了两圈却卡住脚踝脱不下来",
  "想把多出来的三颗螺丝塞进工具箱最底层瞒天过海，刚合上盖子身后的躺椅散了架",
  "嘴硬说自己对毛绒小动物完全无感，袖口却粘着一整排顺毛梳下来的猫毛球",
  "把备忘便利贴贴在冰箱门上提醒别人别偷吃，结果贴纸粘性太差滑到了冷冻室冰块盒上",
  "想用吹风机快速吹干不小心洒湿的账本一角，热风一开把热敏收据吹成了全黑",
  "宣称自己睡眠质量极好雷打不动，其实枕头底下塞着没关静音的抢购倒计时",
  "帮幼崽找丢了的半块橡皮把沙发垫全掀开，最后在自己端了半天的茶托底下找到",
  "为了省面子不问路硬说自己认得近道，带着全队绕了三圈重新走回自家后门",
  "给保温饭盒贴上封条防偷吃，自己饿了撕封条时留下一道洗不掉的锯齿胶印",
  "想学优雅品茶慢动作闻香，没看清杯沿刚涂的芥末酱直接蹭上了鼻尖",
  "把私藏的限量果酱装进空咸菜罐伪装，结果被勤快队友拿去拌了一大锅白粥",
  "嘴硬说刚买的健身握力器每天捏两百下，递给幼崽结果连防拆塑料卡扣都还没剪",
  "在门口地垫下藏备用钥匙自以为天衣无缝，推门发现地垫昨天刚被拿去阳台晾晒",
  "为了不承认被酸梅酸到流泪，抬头望天花板硬说吊灯有点刺眼",
  "假装淡定帮别人抓飞蛾，关上门三秒后从门缝递出扫帚求外援",
  "想用计时器严格执行泡面三分钟法则，低头研究秒表时忘了往桶里倒热水",
  "把不想喝的芹菜汁悄悄倒进绿植花盆，半小时后大家长夸那盆假花居然香了起来",
  "发誓今天绝不网购乱花一分钱，话音未落门口堆起三个昨天预售自动发货的纸箱",
  "为了抢沙发最舒服的拐角位提前放了本书占座，回来发现宠物正枕着那本书打呼",
  "想把写错字的贺卡涂改成艺术签名，越描越粗最后画成了一只墨团乌龟",
  "听信偏方往打嗝的搭档身后猛拍一掌吓唬治嗝，结果搭档手里端着刚接满的漱口水",
  "硬撑说自己一点都不怕冷只穿单衣，握着热水袋的手却死死揣在袖筒里不肯拿出来",
  "想趁别人不注意把掉在地上的丸子踢进桌底，一脚踢到了正走过来的控场长辈脚尖前",
  "把闹钟铃声录成大家长温柔点名的声音防赖床，早晨一响全屋三个人同时从房间冲出来立正",
  "宣称新换的密码锁绝对好记不会忘，输错五次锁死后蹲在门口从窗户喊屋里幼崽递螺丝刀",
  "想给趴着睡着的队友盖条薄毯又怕被说温柔，隔着两米远像扔飞盘一样把毯子糊在对方头上",
  "把最后一块炸鸡藏在生菜叶子底下留到最后吃，结果整盘生菜被当成剩菜端去喂了宠物",
  "嫌弃抓娃娃机全是智商税，路过投了一枚硬币卡在投币口拔了五分钟引来全街围观",
  "自称擅长收纳把满桌杂物全塞进抽屉，别人一拉开抽屉像弹簧箱一样崩出半米高",
  "想用胶带粘走黑大衣上的白猫毛，撕胶带声太响被隔壁误以为在拆违禁包裹",
  "为了掩饰刚才平地左脚绊右脚，顺势在走廊原地做了两个标准弓步压腿",
  "偷偷拿厨房电子秤称自己刚剪完头发轻了多少，一脚踩上去把秤压出了超量程报错码",
  "想用吸管偷喝邻座杯子里的冰柠檬茶，吸了一大口发现那杯是泡画笔的清水",
  "嘴硬说恐怖片一点都不吓人，手里攥着的爆米花桶却已经被捏扁成了纸团",
  "帮大家长看火煮汤信誓旦旦绝不溢锅，转身回了一条消息回来只剩半锅白烟",
  "怕幼崽吃糖太多把糖罐放到最高一层橱柜，自己垫脚去拿时脚下小板凳滑走挂在了柜门上",
  "把坏掉的门把手轻轻虚掩在门框上假装完好，下一个推门的人一拉把手直接坐地上",
  "想用礼貌微笑回应远处挥手的人，走近三米发现对方在擦玻璃窗",
  "给每个人的水杯贴了专属名字防拿错，结果自己拿着贴着别人名字的杯子喝了一下午",
  "为了证明新买的隔音耳塞效果拔群，戴着耳塞大声自言自语把心里话全喊了出来",
  "想把缩水洗小了一圈的毛衣硬撑大，套在靠枕上扯了半天线头脱线拉出两米长",
  "拍胸脯说今天晚饭包在自己身上，端上桌四个精致盖碗掀开全是不同口味的速食拌面",
  "想趁雨停前耍帅把伞借给搭档自己淋雨走，刚迈出屋檐两步晴空万里太阳出来了",
  "为了不承认自己迷路在商场负一楼转圈，第三次经过同一家奶茶店时只好硬着头皮又买一杯"
]);

function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}

function cleanText(v) {
  return String(v || "").replace(/\s+/gu, " ").trim();
}

/**
 * 将单集拆解 JSON 的 `reverseEngineeredTopic` + `narrativeStructure` 转为与 `src/director-v7-client.js`
 * 完全一致的五段式演出蓝图（`【不剧透短标题】...【高潮反转与干脆定格】`）。
 */
export function buildFiveSectionBlueprintFromBreakdown(ep) {
  const rawTitle = cleanText(ep.episodeTitle || "群像日常新篇")
    .replace(/^《|》$/gu, "");
  const topic = ep.reverseEngineeredTopic || {};
  const ns = ep.narrativeStructure || {};

  const mechanism = cleanText(
    [topic.conflictOrMisunderstanding, topic.oneLinePitch].filter(Boolean).join(" ")
  ).slice(0, 260);
  const openingHook = cleanText(ns.openingPattern || topic.coreHook || topic.oneLinePitch || "开场即呈现人物反差动作。").slice(0, 240);

  const rawBeats = Array.isArray(ns.escalationBeats) ? ns.escalationBeats : [];
  let beatLines = rawBeats.slice(0, 5).map((b, idx) => {
    const label = cleanText(b.beatType || `推进${idx + 1}`);
    const range = cleanText(b.timeRange || "");
    const summary = cleanText(b.summary || "");
    const mech = cleanText(b.comicMechanism || "");
    const head = [label, range].filter(Boolean).join("／");
    return `${idx + 1}. ${head ? `${head}：` : ""}${summary}${mech ? `（机制：${mech}）` : ""}`;
  });

  if (beatLines.length < 3) {
    beatLines = [
      `1. 起手立钩：${openingHook}`,
      `2. 错位推进：${cleanText(topic.oneLinePitch || mechanism)}`,
      `3. 矛盾升级：${cleanText(topic.conflictOrMisunderstanding || mechanism)}`,
      `4. 反转收束：${cleanText(ns.endingTwistOrPayoff || "前文道具与设定回旋镖精准打脸定格。")}`
    ];
  }

  const endingFreeze = cleanText(
    ns.endingTwistOrPayoff || (rawBeats.at(-1)?.summary) || "在反转最高点留白冷面定格切黑。"
  ).slice(0, 240);

  return [
    `【不剧透短标题】《${rawTitle}》`,
    `【核心喜剧机制】${mechanism}`,
    `【开场 5 秒钩子】${openingHook}`,
    `【四拍严密因果链】\n${beatLines.join("\n")}`,
    `【高潮反转与干脆定格】${endingFreeze}`
  ].join("\n\n");
}

/**
 * 识别单集拆解归属的资料库系列，并组装与 `buildDirectorV7LibraryBundle` 一致的 `authorityBlock`。
 * 当单集含临时客串角色时，自动把单集 `characters` 中的角色性格补入资料块，确保模型学会严格服从输入角色卡。
 */
function buildEpisodeAuthorityBlock(ep, { hsrBundle, genshinBundle }) {
  const epChars = Array.isArray(ep.characters) ? ep.characters.filter((c) => c && c.name) : [];
  const namesText = epChars.map((c) => c.name).join(" ");
  const hasHsr = /刃|银狼|卡芙卡|星宝|流萤|芝麻酥|二舅|小姨/u.test(namesText);
  const hasGenshin = /哥伦比娅|小鸽子|月神|桑多涅|木偶|菈乌玛|爱诺|伊涅芙|菲林斯|薇斯纳|达妮卡|女皇|茜特菈莉|梦见月瑞希/u.test(namesText);

  let baseSeries = "群像日常";
  let baseChars = [];
  let baseSettings = [];
  if (hasHsr && !hasGenshin && hsrBundle?.characters?.length) {
    baseSeries = "星铁";
    baseChars = hsrBundle.characters;
    baseSettings = hsrBundle.settings || [];
  } else if (hasGenshin && !hasHsr && genshinBundle?.characters?.length) {
    baseSeries = "原神";
    baseChars = genshinBundle.characters;
    baseSettings = genshinBundle.settings || [];
  }

  const epNameSet = new Set(epChars.map((c) => cleanText(c.name).split(/[（(]/u)[0].trim()));
  const matchedBaseChars = baseChars.filter((ch) =>
    epNameSet.has(ch.name) || (ch.aliases || []).some((a) => epNameSet.has(a))
  );

  const coveredKeys = new Set(
    matchedBaseChars.flatMap((ch) => [ch.name, ...(ch.aliases || [])])
  );

  const lines = [`## 【本系列权威人物资料库（系列：${baseSeries} · 最高事实基准，严禁违背）】`];
  for (const ch of matchedBaseChars) {
    const aliasNote = ch.aliases?.length ? `（别名/昵称：${ch.aliases.join("、")}）` : "";
    lines.push(`### ${ch.name}${aliasNote}`);
    for (const f of ch.facets) {
      lines.push(`- 【${f.facet}】${f.detail}`);
    }
  }

  for (const c of epChars) {
    const cleanName = cleanText(c.name).split(/[（(]/u)[0].trim();
    if (!cleanName || coveredKeys.has(cleanName) || coveredKeys.has(c.name)) continue;
    coveredKeys.add(cleanName);
    const role = cleanText(c.roleInEpisode || "本集出镜角色");
    const trait = cleanText(c.personalityShown || "");
    const speech = Array.isArray(c.signatureSpeechPatterns) && c.signatureSpeechPatterns.length
      ? `代表台词/语气：${c.signatureSpeechPatterns.slice(0, 2).map((s) => cleanText(s)).join("；")}`
      : "";
    lines.push(`### ${cleanName}`);
    lines.push(`- 【性格与定位】定位：${role}。${trait}`);
    if (speech) lines.push(`- 【台词节奏】${speech}`);
  }

  const allCanonNames = [
    ...matchedBaseChars.map((ch) => ch.name),
    ...epChars
      .map((c) => cleanText(c.name).split(/[（(]/u)[0].trim())
      .filter(Boolean)
  ];
  const uniqueCanon = [...new Set(allCanonNames)];
  if (uniqueCanon.length) {
    lines.push(
      `> 登记名与称谓对齐纪律：剧本动作行与台词冒号前的说话人统一写角色标准登记名（${uniqueCanon.map((n) => `「${n}」`).join("、")}），以便下游拆场、角色参考图与参考音色 100% 自动绑定；角色开口说出的台词内容里则严格使用资料卡规定的专属称呼/昵称。`
    );
  }

  if (baseSettings.length) {
    lines.push("\n## 【本系列常驻空间与世界设定】");
    for (const s of baseSettings.slice(0, 3)) {
      lines.push(`- 【${s.subject} · ${s.facet}】${s.detail}`);
    }
  }

  return {
    series: baseSeries,
    authorityBlock: lines.join("\n"),
    aliasToCanonical: (baseSeries === "星铁" ? hsrBundle?.aliasToCanonical : (baseSeries === "原神" ? genshinBundle?.aliasToCanonical : null)) || new Map()
  };
}

export function buildStage2UserPrompt({ authorityBlock, blueprint, targetSec, sceneCountHint = "3–5" }) {
  const clampedSec = Math.max(40, Math.min(240, Math.round(Number(targetSec) || 85)));
  return [
    authorityBlock,
    `\n## 【本集五段式喜剧演出蓝图】\n${blueprint}`,
    `\n## 【演出与篇幅规格】`,
    `- 目标总时长：约 ${clampedSec} 秒（共 ${sceneCountHint} 场；场号头标清连续起止秒数，如 **1　内　客厅　夜　（0–20 秒）**）`,
    `- 目标总字数：1100–2100 字，把肢体微动作、道具位置错位与 1–2 秒静音反应停顿演足，在反转最高点干脆切黑定格，严禁拖泥带水总结陈词`,
    `\n请直接从第一场场号头（**1　...**）开始输出完整分场剧本：`
  ]
    .filter(Boolean)
    .join("\n");
}

function renderCastAuthorityBlock(castEntry) {
  const lines = [`## 【本系列权威人物资料库（系列：${castEntry.series} · 最高事实基准，严禁违背）】`];
  for (const ch of castEntry.characters) {
    const aliasNote = ch.aliases?.length ? `（别名/昵称：${ch.aliases.join("、")}）` : "";
    lines.push(`### ${ch.name}${aliasNote}`);
    for (const f of ch.facets) {
      lines.push(`- 【${f.facet}】${f.detail}`);
    }
  }
  lines.push(
    `> 登记名与称谓对齐纪律：剧本动作行与台词冒号前的说话人统一写角色标准登记名（${castEntry.characters.map((c) => `「${c.name}」`).join("、")}），以便下游拆场、角色参考图与参考音色 100% 自动绑定；角色开口说出的台词内容里则严格使用资料卡规定的家庭称呼/昵称。`
  );
  if (castEntry.settings?.length) {
    lines.push("\n## 【本系列常驻空间与世界设定】");
    for (const s of castEntry.settings) {
      lines.push(`- 【${s.subject} · ${s.facet}】${s.detail}`);
    }
  }
  if (castEntry.vertical) {
    lines.push(`\n## 【作者右侧创作宇宙约束（优先遵守）】\n- 账号垂直赛道：${castEntry.vertical}\n- 目标成片时长：约 85 秒`);
  }
  return lines.join("\n");
}

export async function prepareDistillBundle({
  repoRoot = REPO_ROOT,
  outDir = path.join(REPO_ROOT, "reports/qwen3-14b-v7-distill-bundle"),
  libraryPath = path.join(REPO_ROOT, "runtime/production-runs-story-library/library.sqlite"),
  breakdownsDir = path.join(REPO_ROOT, "reports/series-director-v2-2026-12-11/breakdowns"),
  packTar = false
} = {}) {
  await fs.mkdir(outDir, { recursive: true });

  let hsrBundle = null;
  let genshinBundle = null;
  if (existsSync(libraryPath)) {
    const lib = new DirectorPlanLibrary(libraryPath, "distill-readonly-bundle");
    try {
      const seriesList = lib.seriesNames();
      if (seriesList.includes("星铁")) {
        hsrBundle = buildDirectorV7LibraryBundle({
          library: lib,
          series: "星铁",
          creatorContext: { vertical: "星铁二次元群像家庭冷面轻喜剧", targetDurationSeconds: 85 },
          control: { disableMemes: true }
        });
      }
      if (seriesList.includes("原神")) {
        genshinBundle = buildDirectorV7LibraryBundle({
          library: lib,
          series: "原神",
          creatorContext: { vertical: "原神二次元群像日常冷面轻喜剧", targetDurationSeconds: 85 },
          control: { disableMemes: true }
        });
      }
    } finally {
      lib.database?.close();
    }
  }

  const files = (await fs.readdir(breakdownsDir))
    .filter((f) => /^ep\d+\.json$/u.test(f))
    .sort();
  if (!files.length) {
    throw new Error(`未找到拆解 JSON 文件：${breakdownsDir}`);
  }

  const trainRows = [];
  const valRows = [];
  const skippedRows = [];

  for (const file of files) {
    const ep = JSON.parse(await fs.readFile(path.join(breakdownsDir, file), "utf8"));
    const rawScript = String(ep.fullScript || "").trim();
    if (!rawScript) {
      skippedRows.push({ id: ep.id || file, reason: "empty_fullScript" });
      continue;
    }

    const { series, authorityBlock } = buildEpisodeAuthorityBlock(ep, { hsrBundle, genshinBundle });
    // 注意：部分原片中「星宝」即为说话标签，这里不强行把人类原片的「星宝」改写成「星」，保证原片说话人与正文一致
    const parsed = parseDirectorV7Screenplay(rawScript, {
      aliasToCanonical: new Map(),
      targetDurationSeconds: ep.durationSeconds || 90
    });

    if (parsed.scenes.length < 2 || parsed.storyText.length < 300) {
      skippedRows.push({
        id: ep.id || file,
        reason: `too_short_or_few_scenes(scenes=${parsed.scenes.length},len=${parsed.storyText.length})`
      });
      continue;
    }

    const blueprint = buildFiveSectionBlueprintFromBreakdown(ep);
    const sceneHint = parsed.scenes.length > 5 ? `3–${parsed.scenes.length}` : "3–5";
    const userPrompt = buildStage2UserPrompt({
      authorityBlock,
      blueprint,
      targetSec: ep.durationSeconds || parsed.estimatedSeconds || 90,
      sceneCountHint: sceneHint
    });

    const durationSeconds = Math.round(Number(ep.durationSeconds) || parsed.estimatedSeconds || 90);
    const isCompactSingleStory = parsed.scenes.length >= 3 && parsed.scenes.length <= 5 && durationSeconds <= 135;
    const record = {
      id: ep.id || path.basename(file, ".json"),
      source: "human_gold_93ep",
      split: ep.split === "val" ? "val" : "train",
      series,
      title: cleanText(ep.episodeTitle || ""),
      durationSeconds,
      sceneCount: parsed.scenes.length,
      dialogueCount: parsed.dialogueLines.length,
      charLength: parsed.storyText.length,
      isCompactSingleStory,
      messages: [
        { role: "system", content: STAGE2_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
        { role: "assistant", content: parsed.storyText }
      ]
    };

    if (record.split === "val") valRows.push(record);
    else trainRows.push(record);
  }

  // 组建云端合成用的多班底目录（真实星铁 + 真实原神 + 8 套原创跨领域班底）
  const castCatalog = [];
  if (hsrBundle?.characters?.length) {
    castCatalog.push({
      castId: "lib_hsr_hunters",
      series: "星铁",
      weight: 0.32,
      vertical: "星铁星核猎手家庭带娃养猫冷面轻喜剧",
      characterNames: hsrBundle.characterNames,
      characters: hsrBundle.characters,
      settings: hsrBundle.settings,
      authorityBlock: hsrBundle.authorityBlock
    });
  }
  if (genshinBundle?.characters?.length) {
    // 原神严格按资料库真实阵营拆成 2 个纯净常驻子班底（愚人众下午茶/至冬组 + 挪德卡莱带娃组），
    // 移除跨三阵营硬拼组，防止合成语料教会模型跨班底乱炖串戏
    const genshinMap = new Map(genshinBundle.characters.map((c) => [c.name, c]));
    const pickChars = (names) => names.map((n) => genshinMap.get(n)).filter(Boolean);
    const subGroups = [
      {
        castId: "lib_genshin_fatui_tea",
        label: "原神·愚人众下午茶与至冬组",
        weight: 0.18,
        settingMatch: /愚人众|至冬/u,
        names: ["哥伦比娅", "桑多涅", "女皇大人", "薇斯纳", "达妮卡"]
      },
      {
        castId: "lib_genshin_nodkrai_family",
        label: "原神·挪德卡莱带娃与发明组",
        weight: 0.18,
        settingMatch: /挪德卡莱/u,
        names: ["哥伦比娅", "爱诺", "菈乌玛", "伊涅芙", "菲林斯"]
      }
    ];
    for (const sg of subGroups) {
      const subChars = pickChars(sg.names);
      if (subChars.length >= 4) {
        const matchedSettings = (genshinBundle.settings || []).filter((s) => sg.settingMatch.test(s.subject));
        const entry = {
          castId: sg.castId,
          series: "原神",
          subGroup: sg.label,
          weight: sg.weight,
          vertical: "原神二次元Q版高反差日常冷面轻喜剧",
          characterNames: subChars.map((c) => c.name),
          characters: subChars,
          settings: matchedSettings.length ? matchedSettings : genshinBundle.settings
        };
        entry.authorityBlock = renderCastAuthorityBlock(entry);
        castCatalog.push(entry);
      }
    }
  }

  const origPerCastWeight = Number((0.32 / ORIGINAL_COMEDY_CASTS.length).toFixed(4));
  for (const orig of ORIGINAL_COMEDY_CASTS) {
    const entry = {
      ...orig,
      weight: origPerCastWeight,
      characterNames: orig.characters.map((c) => c.name)
    };
    entry.authorityBlock = renderCastAuthorityBlock(entry);
    castCatalog.push(entry);
  }

  // 构建严格不含任何 val 样本的 imatrix 重要性矩阵校准文本（覆盖完整 ChatML Off-Mode 提示词与剧本分布）
  const valIds = new Set(valRows.map((r) => r.id));
  const imatrixChunks = [];
  for (const row of trainRows.slice(0, 36)) {
    if (valIds.has(row.id)) {
      throw new Error(`严重错误：验证集样本 ${row.id} 混入 imatrix 校准集！`);
    }
    const [sysMsg, usrMsg, asstMsg] = row.messages;
    const chatml = [
      `<|im_start|>system\n${sysMsg.content}<|im_end|>`,
      `<|im_start|>user\n${usrMsg.content}<|im_end|>`,
      `<|im_start|>assistant\n<think>\n\n</think>\n\n${asstMsg.content}<|im_end|>`
    ].join("\n");
    imatrixChunks.push(chatml);
  }
  const imatrixText = imatrixChunks.join("\n\n");

  // 提取严格仅来自 trainRows 的 >=12 有效字原话台词指纹库 + 同 prompt 防串戏/防碎切/防瞬移 DPO 偏好精修对
  const corpusFingerprints = {};
  const distinctTrainQuotes = [];
  for (const row of trainRows) {
    if (valIds.has(row.id)) {
      throw new Error(`严重错误：验证集样本 ${row.id} 混入台词指纹库！`);
    }
    const parsedTrain = parseDirectorV7Screenplay(row.messages[2].content);
    for (const dlg of parsedTrain.dialogueLines) {
      const key = normalizeCorpusDialogueKey(dlg.line);
      if (key.length >= 12 && !corpusFingerprints[key]) {
        corpusFingerprints[key] = row.id;
        distinctTrainQuotes.push({ epId: row.id, speaker: dlg.speaker, line: dlg.line, key });
      }
    }
  }

  const targetedDpoRows = buildTargetedAntiMemorizationDpoPairs(trainRows, distinctTrainQuotes, valIds);

  const trainJsonlPath = path.join(outDir, "human_stage2_train.jsonl");
  const valJsonlPath = path.join(outDir, "human_stage2_val.jsonl");
  const castCatalogPath = path.join(outDir, "cast_catalog.json");
  const situationsPath = path.join(outDir, "seed_situations.json");
  const imatrixPath = path.join(outDir, "imatrix_calibration.txt");
  const fingerprintsPath = path.join(outDir, "corpus_dialogue_fingerprints.json");
  const targetedDpoPath = path.join(outDir, "targeted_anti_memorization_dpo.jsonl");
  const manifestPath = path.join(outDir, "bundle_manifest.json");

  const trainContent = `${trainRows.map((r) => JSON.stringify(r)).join("\n")}\n`;
  const valContent = `${valRows.map((r) => JSON.stringify(r)).join("\n")}\n`;
  const castContent = `${JSON.stringify(castCatalog, null, 2)}\n`;
  const situationsContent = `${JSON.stringify(SEED_SITUATIONS, null, 2)}\n`;
  const fingerprintsContent = `${JSON.stringify(corpusFingerprints, null, 2)}\n`;
  const targetedDpoContent = targetedDpoRows.length
    ? `${targetedDpoRows.map((r) => JSON.stringify(r)).join("\n")}\n`
    : "";

  await fs.writeFile(trainJsonlPath, trainContent, "utf8");
  await fs.writeFile(valJsonlPath, valContent, "utf8");
  await fs.writeFile(castCatalogPath, castContent, "utf8");
  await fs.writeFile(situationsPath, situationsContent, "utf8");
  await fs.writeFile(imatrixPath, imatrixText, "utf8");
  await fs.writeFile(fingerprintsPath, fingerprintsContent, "utf8");
  await fs.writeFile(targetedDpoPath, targetedDpoContent, "utf8");

  // 用生产 `lintDirectorV7Script` 抽检一条合成规范样本做回归自检
  const smokeLint = lintDirectorV7Script(trainRows[0].messages[2].content, {
    excludeCorpusEpisodeId: trainRows[0].id
  });

  const compactTrainCount = trainRows.filter((r) => r.isCompactSingleStory).length;
  const manifest = {
    generatedAt: new Date().toISOString(),
    trainCount: trainRows.length,
    compactTrainCount,
    longOrMultiSketchTrainCount: trainRows.length - compactTrainCount,
    valCount: valRows.length,
    valHoldoutIds: valRows.map((r) => r.id),
    skippedRows,
    castCatalogCount: castCatalog.length,
    castIds: castCatalog.map((c) => c.castId),
    seedSituationCount: SEED_SITUATIONS.length,
    corpusDialogueFingerprintCount: Object.keys(corpusFingerprints).length,
    targetedDpoPairCount: targetedDpoRows.length,
    imatrixCharLength: imatrixText.length,
    smokeFirstTrainSceneCount: smokeLint.parsed.scenes.length,
    files: {
      "human_stage2_train.jsonl": { sha256: sha256Text(trainContent), rows: trainRows.length },
      "human_stage2_val.jsonl": { sha256: sha256Text(valContent), rows: valRows.length },
      "cast_catalog.json": { sha256: sha256Text(castContent), casts: castCatalog.length },
      "seed_situations.json": { sha256: sha256Text(situationsContent), count: SEED_SITUATIONS.length },
      "imatrix_calibration.txt": { sha256: sha256Text(imatrixText), chars: imatrixText.length },
      "corpus_dialogue_fingerprints.json": {
        sha256: sha256Text(fingerprintsContent),
        count: Object.keys(corpusFingerprints).length
      },
      "targeted_anti_memorization_dpo.jsonl": {
        sha256: sha256Text(targetedDpoContent),
        rows: targetedDpoRows.length
      }
    }
  };
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  let packedTarPath = null;
  if (packTar) {
    packedTarPath = path.join(outDir, "cloud_distill_upload.tar.gz");
    const v7LoraBackup = path.join(repoRoot, "reports/model-backups-2026-12-12/qwen4-35b-v7-split-mode-lora.tar.gz");
    const stageDir = path.join(outDir, ".cloud_pack_staging");
    await fs.rm(stageDir, { recursive: true, force: true });
    await fs.mkdir(path.join(stageDir, "bundle"), { recursive: true });
    await fs.mkdir(path.join(stageDir, "scripts"), { recursive: true });

    for (const f of [
      "human_stage2_train.jsonl",
      "human_stage2_val.jsonl",
      "cast_catalog.json",
      "seed_situations.json",
      "imatrix_calibration.txt",
      "corpus_dialogue_fingerprints.json",
      "targeted_anti_memorization_dpo.jsonl",
      "bundle_manifest.json"
    ]) {
      await fs.copyFile(path.join(outDir, f), path.join(stageDir, "bundle", f));
    }

    for (const sf of [
      "02-cloud-synthesize-v7-teacher.py",
      "03-cloud-train-qwen3-14b.py",
      "04-cloud-export-gguf.sh",
      "README.md"
    ]) {
      const sp = path.join(__dirname, sf);
      if (existsSync(sp)) {
        await fs.copyFile(sp, path.join(stageDir, "scripts", sf));
      }
    }
    const dualBrainServer = path.join(repoRoot, "scripts/qwen4-director-v7/serve_dual_brain.py");
    if (existsSync(dualBrainServer)) {
      await fs.copyFile(dualBrainServer, path.join(stageDir, "scripts", "serve_dual_brain.py"));
    }
    if (existsSync(v7LoraBackup)) {
      await fs.copyFile(v7LoraBackup, path.join(stageDir, "qwen4-35b-v7-split-mode-lora.tar.gz"));
    }

    const tarRes = spawnSync(
      "tar",
      ["--no-mac-metadata", "-czf", packedTarPath, "-C", stageDir, "."],
      { encoding: "utf8" }
    );
    await fs.rm(stageDir, { recursive: true, force: true });
    if (tarRes.status !== 0) {
      throw new Error(`打包 cloud_distill_upload.tar.gz 失败：${tarRes.stderr || tarRes.stdout}`);
    }
  }

  return { outDir, manifest, packedTarPath };
}

/**
 * 基于 split=train 的 3–5 场紧凑人类金标准样本，确定性构造同 prompt 反串戏 / 反 6+ 场碎切瞬移 / 反温情烂尾 DPO 正负对。
 * 严格零验证集接触，确保即使只跑轻量 `--dpo_only`（2–3 分钟）也能定点压制「跨集背诵原片台词」「平行厨房支线瞬移」与「6+场注水」。
 */
function buildTargetedAntiMemorizationDpoPairs(trainRows, distinctTrainQuotes, valIds) {
  const compactRows = trainRows.filter((r) => r.isCompactSingleStory && !valIds.has(r.id));
  const fallbackQuote = "好了小朋友们，今天的参观到此为止吧。";
  const dpoPairs = [];

  for (let idx = 0; idx < compactRows.length; idx += 1) {
    const row = compactRows[idx];
    const [sysMsg, usrMsg, asstMsg] = row.messages;
    const parsed = parseDirectorV7Screenplay(asstMsg.content);
    if (parsed.sceneBlocks.length < 3 || parsed.dialogueLines.length < 3) continue;

    const foreignQuoteObj = distinctTrainQuotes.find((q) => q.epId !== row.id);
    const foreignQuote = foreignQuoteObj ? foreignQuoteObj.line : fallbackQuote;

    const speakers = [...new Set(parsed.dialogueLines.map((d) => d.speaker))];
    const teleportActor = speakers[0];
    const sidekickSpeaker = speakers[1] || speakers[0];
    const lastSceneEnd = Number.isFinite(parsed.sceneBlocks.at(-1)?.endSec)
      ? parsed.sceneBlocks.at(-1).endSec
      : row.durationSeconds || 85;

    // 负例 A：模拟昨晚真实翻车模式——在场间硬插无关厨房科普支线 + 角色无离场瞬移 + 拆成 6 场 + 结尾跨集照搬原片专属旧台词
    const bloatedBlocks = [];
    let outNum = 1;
    parsed.sceneBlocks.forEach((blk, bIdx) => {
      const t0 = Number.isFinite(blk.startSec) ? blk.startSec : bIdx * 20;
      const t1 = Number.isFinite(blk.endSec) ? blk.endSec : (bIdx + 1) * 20;
      const renderBlock = (num, loc, s0, s1, actions, dlgs) => [
        `**${num}　${blk.intExt || "内"}　${loc}　${blk.timeOfDay || "夜"}　（${s0}–${s1} 秒）**`,
        "",
        ...actions,
        "",
        ...dlgs.map((d) => `> ${d.speaker}：${d.line}`)
      ].filter((line, lIdx, arr) => !(line === "" && arr[lIdx - 1] === "")).join("\n");

      bloatedBlocks.push(renderBlock(outNum, blk.location || "客厅", t0, t1, blk.actionLines, blk.dialogueLines));
      outNum += 1;

      if (bIdx === 0) {
        bloatedBlocks.push([
          `**${outNum}　内　隔壁储物小厨房　${blk.timeOfDay || "夜"}　（${t1}–${t1 + 6} 秒）**`,
          "",
          `${sidekickSpeaker}低头看着数据记录板念念有词，原本在${blk.location || "客厅"}的${teleportActor}突然从门框探出脑袋搭话。`,
          "",
          `> ${sidekickSpeaker}：根据统计，日常每五分钟就会冒出一个新问题，百分之九十八都和主线无关。`,
          `> ${teleportActor}：嗯嗯，那剩下百分之二呢？`
        ].join("\n"));
        outNum += 1;
      }
    });
    while (outNum <= 6) {
      const s0 = lastSceneEnd + (outNum - parsed.sceneBlocks.length - 1) * 5;
      bloatedBlocks.push([
        `**${outNum}　内　走廊拐角　夜　（${s0}–${s0 + 5} 秒）**`,
        "",
        `${sidekickSpeaker}端着杯子慢悠悠走过门边，朝屋里看了一眼。`,
        "",
        `> ${sidekickSpeaker}：${foreignQuote}`
      ].join("\n"));
      outNum += 1;
    }

    dpoPairs.push({
      id: `targeted_dpo_bloat_plag_${row.id}`,
      sourceEpisodeId: row.id,
      rejectedIssues: [
        "SCENE_COUNT_OUT_OF_RANGE(6)",
        "SPATIAL_TELEPORT_CONTINUITY",
        "HUMAN_DIALOGUE_LINE_PLAGIARISM"
      ],
      system: sysMsg.content,
      prompt: usrMsg.content,
      chosen: asstMsg.content,
      rejected: bloatedBlocks.join("\n\n")
    });

    // 负例 B：开场台词缩句丢掉具体物件锚点 + 结尾跨集串台词与鸡汤圆场烂尾
    const lines = asstMsg.content.split(/\r?\n/u);
    const firstDlgIdx = lines.findIndex((l) => /^\s*>\s*[^：:\n]+[：:]/u.test(l));
    const lastDlgIdx = lines.findLastIndex((l) => /^\s*>\s*[^：:\n]+[：:]/u.test(l));
    if (firstDlgIdx >= 0 && lastDlgIdx > firstDlgIdx) {
      const mutated = [...lines];
      const spk1 = mutated[firstDlgIdx].split(/[：:]/u)[0];
      const spkLast = mutated[lastDlgIdx].split(/[：:]/u)[0];
      mutated[firstDlgIdx] = `${spk1}：今天大家都要乖一点，等一会儿再说哦。`;
      mutated[lastDlgIdx] = `${spkLast}：${foreignQuote}`;
      mutated.push("", "大家相视一笑，一屋子欢声笑语。");
      dpoPairs.push({
        id: `targeted_dpo_anchor_moral_${row.id}`,
        sourceEpisodeId: row.id,
        rejectedIssues: [
          "BLUEPRINT_RULE_ANCHOR_MISSING",
          "HUMAN_DIALOGUE_LINE_PLAGIARISM",
          "MORALIZING_ENDING_OOC"
        ],
        system: sysMsg.content,
        prompt: usrMsg.content,
        chosen: asstMsg.content,
        rejected: mutated.join("\n")
      });
    }
  }

  return dpoPairs;
}

async function cli() {
  const args = process.argv.slice(2);
  const packTar = args.includes("--pack");
  const outIdx = args.indexOf("--out");
  const outDir = outIdx >= 0 && args[outIdx + 1]
    ? path.resolve(args[outIdx + 1])
    : path.join(REPO_ROOT, "reports/qwen3-14b-v7-distill-bundle");

  const { manifest, packedTarPath } = await prepareDistillBundle({ outDir, packTar });
  console.log(`[Distill-Step01] 蒸馏种子包已就绪：${outDir}`);
  console.log(`  - 人类原片训练集 (train) : ${manifest.trainCount} 集`);
  console.log(`  - 隔离留出验证集 (val)   : ${manifest.valCount} 集 (${manifest.valHoldoutIds.join(", ")})`);
  console.log(`  - 多班底角色档案池       : ${manifest.castCatalogCount} 套班底 (${manifest.castIds.join(", ")})`);
  console.log(`  - 日常窘境种子池         : ${manifest.seedSituationCount} 条`);
  console.log(`  - imatrix 校准语料       : ${manifest.imatrixCharLength} 字（100% 仅取自 train）`);
  if (packedTarPath) {
    console.log(`  - 云端一键上传压缩包     : ${packedTarPath}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  cli().catch((err) => {
    console.error("[Distill-Step01] 失败：", err);
    process.exit(1);
  });
}
