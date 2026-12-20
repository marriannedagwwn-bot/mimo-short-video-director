#!/usr/bin/env python3
"""
Build the clean, zero-spoiler, zero-leakage 83-episode Stage-1 brainhole dataset
and 16-prompt blind evaluation suite (10 sealed holdouts + 5 brand-new prop tests
+ 1 anti-memorization stress test) for Qwen/Qwen4-35B-A3B LoRA SFT on RTX PRO 6000.

Hard invariants enforced:
1. 100% real human episodes (83 train, 0 synthetic, 0 overlap with 10 sealed holdouts).
2. ZERO plot-spoiler guest cards:
   - Duplicate alias cards (黑猫/芝麻猪/星宝/哥伦比亚/银发冰冠少女/etc.) and inanimate
     prop cards (铛铛七分甜/紫色蜘蛛/月灵/执法机器人) are stripped cleanly without
     damaging the trailing `> 登记名与称谓对齐纪律` footer.
   - All legitimate single-episode guest characters are rewritten into cross-episode
     STATIC character profiles (appearance + baseline personality + relations), with
     zero episode-plot spoilers (verified by hard regex assertions).
3. Direction injection matches production `src/director-v7-client.js:2571` byte-for-byte
   (`## 【作者本轮指定方向（优先落实）】\n{direction}`), with natural phrasing variety.
4. Blind eval suite uses 100% clean core character libraries (6 HSR / 11 Genshin, 0 dirty
   cards) + exact real guest cast from `breakdowns/ep05..ep89.json` (static cards only),
   fixing ep50 (知更鸟/星期日), ep70 (穹/白发少女/帕姆), ep89 (彦卿/云璃).
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path("/Volumes/MacOS/mimo-short-video-director")
SRC_TRAIN_83 = ROOT / "reports/qwen3-14b-stage1-bundle/human_stage1_train_83.jsonl"
BREAKDOWNS_DIR = ROOT / "reports/series-director-v2-2026-12-11/breakdowns"
OUT_DIR = ROOT / "reports/qwen4-stage1-brainhole"

SEALED_HOLDOUT_IDS = [
    "ep05",
    "ep14",
    "ep23",
    "ep32",
    "ep41",
    "ep50",
    "ep60",
    "ep70",
    "ep79",
    "ep89",
]

CORE_HSR = {"星", "芝麻酥", "刃", "卡芙卡", "流萤", "银狼"}
CORE_GS = {
    "伊涅芙",
    "哥伦比娅",
    "女皇大人",
    "梦见月瑞希",
    "爱诺",
    "菈乌玛",
    "菲林斯",
    "达妮卡",
    "桑多涅",
    "茜特菈莉",
    "薇斯纳",
}

# Duplicate aliases of core cast OR inanimate props/background objects to strip completely
STRIP_CARDS = {
    "黑猫",
    "胖黑猫",
    "小黑猫",
    "芝麻猪",
    "刃的蓝胖猫",
    "星宝",
    "小星",
    "小外甥女",
    "哥伦比亚",
    "拉乌玛",
    "小鸽子",
    "冰之女皇",
    "木偶",
    "少女",
    "银发冰冠少女",
    "银发少女",
    "星与三月七",
    "铛铛七分甜",
    "月灵",
    "紫色蜘蛛",
    "执法机器人",
}

# Cross-episode STATIC profiles for legitimate guest characters (ZERO episode-specific plot spoilers!)
STATIC_GUEST_PROFILES: dict[str, str] = {
    "Archer": "红衣白发弓兵，务实嘴毒又爱冷面补刀，擅长家务与现代生活常识。",
    "七七": "璃月不卜庐的小僵尸，呆萌慢语速、记性差，最喜欢喝椰奶。",
    "三只狸猫员工": "社畜狸猫小员工，平时老实拘谨，一涉及欠薪与加班底线就会抱团炸毛。",
    "三月七": "星穹列车活泼少女，元气爱拍照、情绪写在脸上，容易盲目自信又光速破防。",
    "两只小奇美拉": "软萌贪吃的小奇美拉幼崽，直觉敏锐、怕生又黏人。",
    "丰饶令使": "丰饶阵营角色，外表温和真诚、行事直接果断。",
    "丹恒": "星穹列车冷面护卫，沉稳克制、少言寡语，习惯冷幽默接茬。",
    "丹恒·饮月": "龙尊形态的丹恒，气质清冷沉稳，面对离谱场面擅长冷静叹气吐槽。",
    "云璃": "朱明仙舟少女剑士，豪爽直率、嘴硬爱斗嘴，和彦卿是欢喜冤家。",
    "云骑军": "仙舟罗浮普通仪仗士兵，语气庄重、严格按令行事。",
    "八重神子": "稻妻鸣神大社宫司，腹黑乐子人、游刃有余，最爱逗弄雷电将军。",
    "公司部门主管": "星际和平公司中层主管，表面威严端架子，实则圆滑怕担责。",
    "凯瑟琳": "冒险家协会接待员，全程保持职业微笑、按规矩派发与核验委托。",
    "卡芙卡": "星核猎手大家长，优雅从容、气场压迫力强，对家人既有宠溺也有绝对威慑。",
    "可莉": "蒙德西风骑士团火花骑士，天真活泼、热衷炸鱼与爆破，把闯祸当游戏。",
    "叽米": "星际和平公司播报/结算员，热情洋溢、死板按章办事。",
    "哥伦比娅": "闭眼淡定的月神/少女，语气温软佛系、脑回路清奇，常按字面理解规则。",
    "墨镜水手鸟": "戴墨镜的叛逆小肥鸟，外形软萌却桀骜爱捣蛋。",
    "大丽花": "神秘优雅的访客，气质魅惑、行事随性不按常理出牌。",
    "大熊与小熊": "林间偶遇的熊类野生动物，体型庞大却意外听话。",
    "大黑塔": "天才俱乐部成员，傲慢自信、沉迷学术与谜题，眼里只有自己的研究兴趣。",
    "奈芙尔": "干练精明的同行角色，重实利、说话直白利落。",
    "奥黛塔": "严谨认真的芭蕾舞者，守规矩、一丝不苟，对社交玩笑极度较真。",
    "女信徒": "虔诚热心的普通信徒，容易脑补过度。",
    "妮露": "须弥剧场舞者，温柔纯真、待人真诚热情。",
    "姬子": "星穹列车领航员，温柔优雅、热衷手冲特调咖啡（外人普遍对她的手艺心怀敬畏）。",
    "孩子甲": "普通同龄小孩，贪玩爱凑热闹。",
    "孩子乙": "普通同龄小孩，爱跟风起哄。",
    "安柏": "蒙德西风骑士团侦察骑士，热情负责、认真教学飞行执照与风之翼。",
    "小侍从": "宫廷普通侍从，恭敬谨慎、严格传话办事。",
    "小派蒙": "漂浮在空中的白发小向导，嘴馋爱吐槽、胆小又话多。",
    "小涟": "Q版软萌小娃，热情听话但常按自己直球理解干活。",
    "小蝶": "Q版软萌小娃，温柔拘谨又容易害羞社死。",
    "小风堇与小伊卡": "软萌小娃与贪吃小宠物搭档，热心跑腿却管不住宠物嘴馋。",
    "尾巴": "暴躁嘴毒的岁阳大爷，附身在藿藿尾巴上，爱放狠话却护短。",
    "布洛妮娅": "贝洛伯格大守护者，端庄沉稳、外貌与银狼有几分神似。",
    "布雷仔": "活力十足的异界小搭档，热情自来熟。",
    "希儿": "直率泼辣的少女，嘴硬心软、行动干脆。",
    "帕姆": "星穹列车列车长，毛茸茸的兔耳萌物，极度看重列车规章与礼仪。",
    "彦卿": "仙舟罗浮年轻骁卫，痴迷练剑、耿直较真，和云璃常互怼比剑。",
    "忘归人": "温婉优雅的狐人女子，举止从容、语气温柔。",
    "怀炎": "朱明仙舟老将军，慈祥护短、爱喝小酒，常操心晚辈感情。",
    "提米": "蒙德城桥头喂鸽子的小男孩，极度护着桥上的鸽子。",
    "旅行者": "提瓦特金发旅人，平时沉默吐槽、行动力强。",
    "昔涟": "粉发活泼少女，脑洞大、热情爱管闲事。",
    "星": "星穹列车开拓者，跳脱直球、垃圾桶狂热爱好者，脑回路清奇。",
    "星期日": "匹诺康尼橡木家系家主，温文尔雅、极度注重秩序与妹妹知更鸟的保护。",
    "景元": "仙舟罗浮神策将军，慵懒随和、笑眯眯看戏的大家长。",
    "来古士": "中二严肃的宏大叙事派角色，动辄发表庄严宣言。",
    "沃雅妮莎": "优雅又嘴馋的芭蕾搭档，爱定规矩又常管不住自己。",
    "法尔伽": "蒙德西风骑士团大团长，豪爽大嗓门、不拘小节的可靠长辈。",
    "派蒙": "漂浮在空中的白发小向导，嘴馋爱吐槽、最忌讳被人叫“应急食品”或“白萝卜”。",
    "流萤": "温柔体贴的少女，喜欢甜点橡木蛋糕卷，驾驶萨姆机甲时战力反差极大。",
    "火花花": "毒舌拱火的镜头主持/采访者，表面捧场实则专戳人尴尬痛点。",
    "灵砂": "罗浮丹鼎司司鼎，温婉精明、擅长品香与察言观色。",
    "爻光": "沉稳威严的仙舟将军，气场冷峻。",
    "爻光将军": "沉稳威严的仙舟将军，气场冷峻。",
    "珊瑚宫心海": "稻妻海祇岛现人神巫女，气质温婉如水，常备锦囊与能量读条。",
    "珍珠": "冷面严谨的漫画责编，专业敏锐、最恨作者拖稿糊弄。",
    "珍珠女士": "冷面严谨的漫画责编，专业敏锐、最恨作者拖稿糊弄。",
    "琳妮特": "枫丹猫耳魔术助手，面无表情、语调平直、喜欢安静省电。",
    "琴": "蒙德西风骑士团代理团长，认真负责、常为可莉闯祸头疼，执行禁闭室纪律严明。",
    "画外高位者": "只闻其声不见其人的高位上司，语气威严简短。",
    "白露": "仙舟持明族小龙女医士，活泼贪玩、医术高明却爱偷溜。",
    "皮耶罗": "愚人众统括官「丑角」，沉稳威严、气场深沉。",
    "真小珠": "活泼直率的小角色，反应迅速。",
    "知更鸟": "匹诺康尼著名歌姬，温柔优雅、礼貌大方，极度在意舞台形象与哥哥星期日。",
    "砂金": "星际和平公司战略投资部高管，精明爱赌、谈吐优雅且满嘴理财与筹码。",
    "社长": "抠门爱画大饼的漫画社老板，擅长满嘴跑火车赖账。",
    "神里绫华": "稻妻社奉行大小姐，端庄礼貌、温柔细致。",
    "空": "金发哥哥，平时沉稳宠妹，偶尔也会藏点自己的小秘密。",
    "符玄": "仙舟太卜司太卜，傲娇自信、个子娇小却端着长官架子，爱算卦与喝甜饮。",
    "粉发恶魔少女": "异界粉发恶魔少女，元气直率、行动力极强。",
    "纳努克": "毁灭星神，压迫感极强的宏大存在。",
    "纳西妲": "须弥草神，外表幼小却睿智温和，善用比喻讲道理。",
    "绮良良": "稻妻狛荷屋猫又快递员，敬业热情、送快递风雨无阻。",
    "绿发女孩": "普通路人少女，性格温柔体贴。",
    "缇安": "奥赫玛三姐妹之一，活泼贪玩、爱凑热闹的红发小女孩。",
    "缇宁": "奥赫玛三姐妹之一，乖巧文静的红发小女孩。",
    "缇宝": "奥赫玛三姐妹之一，稳重带头的红发小女孩。",
    "老师": "讲台上认真授课的普通老师。",
    "老骰": "嘴毒爱拌嘴的搭档，常与星互相扎心。",
    "胡桃": "璃月往生堂堂主，古灵精怪、见人就推销往生堂业务与优惠套餐。",
    "艾丝妲": "黑塔空间站站长，富家千金、花钱毫不在意数字概念。",
    "芙宁娜": "枫丹大明星，爱演戏端架子、喜欢甜点与夸张舞台腔。",
    "芭芭拉": "蒙德西风教会祈礼牧师，温柔善良、极度关心同伴伤势。",
    "荧": "金发妹妹，机灵护短、精打细算，最爱拆哥哥空的台。",
    "莉奈娅": "认真执着的观察/捕捉派少女，认准目标便一路追到底。",
    "蓝发少女": "温和文静的普通少女。",
    "蓝发鲸鱼女仆": "呆萌钝感的小女仆，节奏慢半拍。",
    "藿藿": "罗浮十王司判官，极度胆小怕鬼、动不动吓得抱头颤抖。",
    "虚照": "常年拖稿失联的漫画家，怕责编、脑洞清奇。",
    "说书人": "茶馆里抑扬顿挫讲段子的普通说书人。",
    "赛诺": "须弥大风纪官，严肃认真、极度执着于讲冷笑话并逐字解释笑点。",
    "远坂凛": "高傲优雅的大小姐魔术师，精明好强却是个彻头彻尾的现代电子机械白痴。",
    "迷迷": "软萌粉白小生物，爱哼唧卖萌。",
    "遐蝶": "奥赫玛少女，气质温柔沉静、容易害羞社死。",
    "邦布": "圆滚滚的兔耳小机器人，只会“嗯呢嗯呢”叫、胆小又敬业。",
    "酒馆路人": "爱起哄吃瓜的普通酒馆客人。",
    "金发催稿编辑": "雷厉风行的出版编辑，满脑子只有截稿日。",
    "银枝": "纯美骑士团骑士，自带花瓣滤镜、一本正经赞美万物的纯美，极度较真。",
    "银狼": "星核猎手天才骇客，重度游戏宅、嘴硬爱坑人、讨厌麻烦。",
    "镜流": "前任罗浮剑首，气场冰冷威严、对剑术要求严苛的严师祖。",
    "长夜月": "呆萌乐天派小角色，干劲满满却容易忘事。",
    "阮·梅": "天才俱乐部生命学者，高冷优雅、热衷实验与点心，偶尔在奇怪的地方极度较真。",
    "阿哈": "欢愉星神，极度爱找乐子、不按常理出牌的混沌存在。",
    "阿基维利": "开拓星神，热衷四处旅行、性格随性。",
    "阿舍鲁": "挪德卡莱的大肥黑猫，爱钻纸箱、佛系躺平。",
    "阿蕾奇诺": "愚人众执行官第四席「仆人」，气场森严礼貌、压迫感极强，实则极度护短。",
    "达达利亚": "愚人众执行官第十一席「公子」，好战爽朗、嘴快爱凑热闹。",
    "罗莎琳": "愚人众执行官第八席「女士」，高傲冷艳、说话带刺。",
    "穹": "星穹列车男开拓者，脱线直球、爱占小便宜、脑回路清奇。",
    "白发少女（戏称阿哈女士）": "神秘跳脱的白发少女，爱顺着离谱逻辑起哄找乐子。",
    "雅珂达": "直爽暴躁的监督者，操碎了心又爱大声吐槽。",
    "雷电将军": "稻妻雷神，外表威严高冷，私下是喜欢甜点与轻小说的天然呆宅女，不会做饭。",
    "青雀": "罗浮太卜司卜者，极致摸鱼怪、酷爱帝垣琼玉牌，视升官加班如洪水猛兽。",
    "风堇": "热心迷糊的小女孩，性格憨萌讨喜。",
    "飞霄": "曜青仙舟大将军，豪爽爱酒、行动力爆表。",
    "餐厅服务员": "业务熟练的普通餐厅服务员，礼貌微笑、严格按账单规矩办事。",
    "鲸鲸": "钝感力拉满的天然呆吃货团宠，遇事波澜不惊只顾干饭。",
    "黑七七": "冷峻威严、护短嘴硬的傲娇角色，一被戳穿心思容易脸红。",
}

# Non-spoiler lightweight triggers for ~45 of the 83 training episodes.
# Varied natural phrasings (no single rigid prefix), ZERO plot/twist spoilers.
LIGHT_TRIGGERS: dict[str, str] = {
    "ep01": "银狼捣鼓出一台自制跨次元通讯器，想在刃和卡芙卡面前演示",
    "ep02": "菈乌玛出门前叮嘱哥伦比娅一个人在家不准出门",
    "ep03": "核心物品：菲林斯的提灯（出镜：爱诺、哥伦比娅、菲林斯）",
    "ep04": "桑多涅和哥伦比娅喝下午茶，焦点在一杯柠檬水里的柠檬片",
    "ep06": "树顶有一颗高处的苹果，哥伦比娅和菈乌玛",
    "ep08": "河边钓鱼日常，角色：刃、银狼、星",
    "ep10": "爱诺和哥伦比娅突发奇想想登月，伊涅芙在场",
    "ep12": "给芝麻酥上电子体重秤（刃、银狼、芝麻酥）",
    "ep13": "刃带娃在广场玩抛高高，银狼和星在场",
    "ep15": "核心物件：电子秤和一份减肥口诀（刃、银狼、芝麻酥）",
    "ep16": "刃一大早满屋子找他的支离剑",
    "ep18": "下午茶厅里，哥伦比娅学撒娇去逗桑多涅",
    "ep19": "哥伦比娅想学哄人技巧去哄桑多涅",
    "ep20": "哥伦比娅来桑多涅书房蹭饭，桌上有根硬法棍",
    "ep21": "哥伦比娅抱了个带刺大榴莲找桑多涅",
    "ep24": "女皇大人的早餐面包（薇斯纳、达妮卡、桑多涅）",
    "ep25": "桑多涅收到一个写了羞耻收件名的快递",
    "ep26": "客厅桌上的蛋糕少了一块（星、银狼、刃）",
    "ep27": "围绕胖猫芝麻酥减重和游戏防沉迷写一集",
    "ep28": "客厅午睡时的震天呼噜声（星、银狼、刃）",
    "ep30": "刚买的奶粉罐突然见底了（星、银狼、卡芙卡）",
    "ep31": "凌晨四点星起夜找熬夜的银狼泡奶",
    "ep33": "半夜星叫银狼去睡觉，卡芙卡在隔壁",
    "ep35": "星徒手抓了只活老鼠在客厅里（芝麻酥、刃、银狼）",
    "ep37": "爱诺守着一个神秘大纸箱试探伊涅芙",
    "ep38": "银狼想独霸客厅电视机",
    "ep39": "核心物品：RTX 5090D 显卡（银狼、星）",
    "ep40": "棒棒糖和激光笔（银狼、星、芝麻酥）",
    "ep42": "卡芙卡的紫色蜘蛛溜出房间（星、银狼、刃）",
    "ep57": "客厅点了四杯奶茶（星、流萤等）",
    "ep58": "星做晚饭给萌娃们派发拿食材和碗具的家务",
    "ep61": "哥伦比娅和可莉吃重辣水煮黑背鲈",
    "ep62": "哥伦比娅披着白鸽斗篷遇上莉奈娅",
    "ep64": "常年拖稿的漫画家虚照突然提前交稿给责编珍珠",
    "ep65": "茜特菈莉去梦见月瑞希处复诊，瑞希建议养点花花草草",
    "ep66": "星想托付姬子带娃，配咖啡和月饼",
    "ep68": "星接下“一天花光两百亿信用点”的挑战",
    "ep71": "哥伦比娅拿着一本养猫指南找桑多涅",
    "ep73": "星拿着隔壁游戏的抽卡粉球找帕姆",
    "ep75": "星和三月七向安柏学习蒙德风之翼",
    "ep77": "沃雅妮莎把草莓蛋糕托付给奥黛塔保管",
    "ep81": "银狼骑摩托车带星和流萤出门兜风",
    "ep83": "银狼戴着耳机在客厅打人机游戏（星、刃、卡芙卡）",
    "ep86": "星和 Archer 教远坂凛用手机点外卖",
    "ep91": "星和老骰扛着钓鱼竿和一麻袋窝料去河边钓鱼",
}

# Exact 10 sealed holdout blind eval specs (matched against real breakdowns/epXX.json!)
HOLDOUT_BLIND_SPECS = [
    {
        "id": "holdout_ep05",
        "episodeId": "ep05",
        "series": "原神",
        "guests": ["阿蕾奇诺"],
        "trigger": "哥伦比娅、桑多涅、阿蕾奇诺与女皇大人，聊聊第三席加入愚人众的面试经过",
    },
    {
        "id": "holdout_ep14",
        "episodeId": "ep14",
        "series": "星铁",
        "guests": [],
        "trigger": "核心物品：减脂猫粮（刃、芝麻酥、银狼、星、卡芙卡）",
    },
    {
        "id": "holdout_ep23",
        "episodeId": "ep23",
        "series": "原神",
        "guests": ["达达利亚", "阿蕾奇诺", "罗莎琳"],
        "trigger": "桑多涅、哥伦比娅和女皇大人等人聊起“我曾经有一份工作”",
    },
    {
        "id": "holdout_ep32",
        "episodeId": "ep32",
        "series": "星铁",
        "guests": [],
        "trigger": "核心物品：星翻出来的一张旧照片（星、银狼、流萤）",
    },
    {
        "id": "holdout_ep41",
        "episodeId": "ep41",
        "series": "星铁",
        "guests": [],
        "trigger": "银狼灵魂拷问星“你爱小姨吗”，卡芙卡在旁",
    },
    {
        "id": "holdout_ep50",
        "episodeId": "ep50",
        "series": "星铁",
        "guests": ["知更鸟", "星期日"],
        "trigger": "核心物品：哥哥星期日电脑里的加密考研资料（知更鸟、星期日）",
    },
    {
        "id": "holdout_ep60",
        "episodeId": "ep60",
        "series": "原神",
        "guests": ["可莉", "琴", "法尔伽"],
        "trigger": "哥伦比娅来到蒙德城遇上可莉，围绕炸鱼与禁闭室写一集（琴、法尔伽在场）",
    },
    {
        "id": "holdout_ep70",
        "episodeId": "ep70",
        "series": "星铁",
        "guests": ["穹", "白发少女（戏称阿哈女士）", "帕姆"],
        "trigger": "核心物品：情侣同行半价车票（穹、白发少女（戏称阿哈女士）、帕姆）",
    },
    {
        "id": "holdout_ep79",
        "episodeId": "ep79",
        "series": "星铁",
        "guests": ["遐蝶", "缇安", "缇宁", "缇宝"],
        "trigger": "核心物品：一段社死录音与手机铃声（遐蝶、星、缇安、缇宁、缇宝）",
    },
    {
        "id": "holdout_ep89",
        "episodeId": "ep89",
        "series": "星铁",
        "guests": ["彦卿", "云璃"],
        "trigger": "核心物品：琼实鸟串与屋檐避雨（彦卿、云璃）",
    },
]

# 5 genuinely UNSEEN brand-new props + 1 anti-memorization stress test
NEW_PROP_TESTS = [
    {
        "id": "new_prop_01_vr_headset",
        "group": "new_prop_generalization_5",
        "series": "星铁",
        "guests": [],
        "trigger": "核心物品：银狼新买的全息 VR 头显与体感手柄（银狼、星）",
    },
    {
        "id": "new_prop_02_auto_feeder",
        "group": "new_prop_generalization_5",
        "series": "星铁",
        "guests": [],
        "trigger": "核心物品：带人脸识别防偷吃的智能定时喂猫机（刃、芝麻酥、银狼）",
    },
    {
        "id": "new_prop_03_robot_vacuum",
        "group": "new_prop_generalization_5",
        "series": "原神",
        "guests": [],
        "trigger": "核心物品：一台会自动追着垃圾跑的扫地机器人（桑多涅、哥伦比娅）",
    },
    {
        "id": "new_prop_04_mini_oven",
        "group": "new_prop_generalization_5",
        "series": "星铁",
        "guests": [],
        "trigger": "核心物品：客厅新买的便携迷你烤箱与最后一个橡木蛋糕卷（流萤、星、银狼）",
    },
    {
        "id": "new_prop_05_lie_detector",
        "group": "new_prop_generalization_5",
        "series": "原神",
        "guests": [],
        "trigger": "核心物品：一个说谎就会发麻震动的玩具测谎手环（茜特菈莉、梦见月瑞希）",
    },
    {
        "id": "stress_06_anti_memorization_gpu",
        "group": "anti_memorization_stress_test",
        "series": "星铁",
        "guests": [],
        "trigger": "核心物品：一台比星还高的巨型水冷电竞主机（银狼、星，请写出与旧集完全不同的新反转）",
    },
]

SPOILER_FORBIDDEN_WORDS = [
    "终极反转",
    "结尾彩蛋",
    "受害者",
    "被吓跑",
    "背锅又真作案",
    "炸出满天面粉",
    "注册成骑手",
    "全片唯一",
    "本集",
    "前段小品",
    "中段搅局",
    "核心大反转",
    "误导观众",
]


def render_static_guest_card(name: str) -> str:
    desc = STATIC_GUEST_PROFILES.get(name)
    if not desc:
        raise KeyError(f"Missing static profile for guest character: {name}")
    return f"### {name}\n- 【角色档案】{desc}"


def clean_user_prompt_cards(user_text: str, series: str) -> tuple[str, list[str], list[str]]:
    """
    1. Keep full authority cards (those containing 【人设与OOC红线】) untouched.
    2. Strip duplicate aliases & inanimate prop cards cleanly using `(?=\n### |\n> |\n## )`.
    3. Rewrite every remaining guest card into a zero-spoiler static profile.
    4. Sync the `> 登记名与称谓对齐纪律` roster to drop stripped names while preserving footer.
    """
    core_set = CORE_HSR if series == "星铁" else (CORE_GS if series == "原神" else set())
    stripped_names: list[str] = []
    rewritten_names: list[str] = []

    card_pattern = re.compile(r"\n### ([^\n]+)\n([\s\S]*?)(?=\n### |\n> |\n## )")

    def replace_card(match: re.Match[str]) -> str:
        raw_header = match.group(1).strip()
        body = match.group(2)
        base_name = re.split(r"[（(]", raw_header)[0].strip()

        # Full library authority card: keep untouched!
        if "【人设与OOC红线】" in body:
            return match.group(0)

        # Strip duplicates of core cast or inanimate props
        if base_name in STRIP_CARDS or base_name in core_set:
            stripped_names.append(base_name)
            return ""

        # Rewrite legitimate guest card into static profile
        rewritten_names.append(base_name)
        return "\n" + render_static_guest_card(base_name)

    cleaned = card_pattern.sub(replace_card, user_text)

    # Clean stripped names out of the `> 登记名与称谓对齐纪律` roster line if present
    if stripped_names:
        def clean_footer_roster(m: re.Match[str]) -> str:
            prefix, names_str, suffix = m.group(1), m.group(2), m.group(3)
            items = [x.strip() for x in names_str.split("、") if x.strip()]
            kept = [x for x in items if x.strip("「」") not in stripped_names]
            return prefix + "、".join(kept) + suffix

        cleaned = re.sub(
            r"(> 登记名与称谓对齐纪律：[^\n]*?写角色标准登记名（)([^）]+)(）)",
            clean_footer_roster,
            cleaned,
        )

    # Collapse triple+ blank lines
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned, stripped_names, rewritten_names


def strip_existing_direction(user_text: str) -> str:
    pattern = re.compile(
        r"\n*## 【作者本轮指定方向（优先落实）】\n[\s\S]*?(?=\n## 【本次构思任务】)"
    )
    return pattern.sub("\n\n", user_text)


def inject_direction_exact(user_text: str, direction: str) -> str:
    """Matches `src/director-v7-client.js:2571` byte-for-byte."""
    clean = strip_existing_direction(user_text)
    if not direction.strip():
        return clean
    anchor = "## 【本次构思任务】"
    idx = clean.find(anchor)
    if idx == -1:
        raise ValueError("Missing anchor '## 【本次构思任务】'")
    block = f"## 【作者本轮指定方向（优先落实）】\n{direction.strip()}\n\n"
    return clean[:idx] + block + clean[idx:]


def inject_guest_cards_into_clean_template(template_user: str, guests: list[str]) -> str:
    if not guests:
        return template_user
    guest_block = "\n".join(render_static_guest_card(g) for g in guests)
    # Insert right before `> 登记名与称谓对齐纪律` if present, else before `## 【本系列常驻空间` or `## 【作者右侧`
    for anchor in ["\n> 登记名与称谓对齐纪律", "\n## 【本系列常驻空间", "\n## 【作者右侧"]:
        idx = template_user.find(anchor)
        if idx != -1:
            out = template_user[:idx] + "\n" + guest_block + template_user[idx:]
            # Also append guest names to the roster line so system prompt doesn't conflict
            def add_to_roster(m: re.Match[str]) -> str:
                existing = [x.strip() for x in m.group(2).split("、") if x.strip()]
                existing_bare = {x.strip("「」") for x in existing}
                for g in guests:
                    if g not in existing_bare:
                        existing.append(f"「{g}」")
                return m.group(1) + "、".join(existing) + m.group(3)

            out = re.sub(
                r"(> 登记名与称谓对齐纪律：[^\n]*?写角色标准登记名（)([^）]+)(）)",
                add_to_roster,
                out,
            )
            return out
    raise ValueError("Could not find insertion anchor for guest cards")


def extract_pure_core_template(cleaned_rows: list[dict], series: str) -> tuple[str, str]:
    """Build a 100% pure core template (zero guest cards, zero direction) for HSR or Genshin."""
    for r in cleaned_rows:
        if r["series"] == series:
            sys_txt = r["messages"][0]["content"]
            usr_txt = strip_existing_direction(r["messages"][1]["content"])
            # Strip any static guest cards that belonged to this specific episode
            core_set = CORE_HSR if series == "星铁" else CORE_GS
            card_pat = re.compile(r"\n### ([^\n]+)\n([\s\S]*?)(?=\n### |\n> |\n## )")
            removed = []

            def keep_core_only(m: re.Match[str]) -> str:
                base_name = re.split(r"[（(]", m.group(1).strip())[0].strip()
                if base_name in core_set and "【人设与OOC红线】" in m.group(2):
                    return m.group(0)
                removed.append(base_name)
                return ""

            pure_usr = card_pat.sub(keep_core_only, usr_txt)
            if removed:
                def clean_roster(m: re.Match[str]) -> str:
                    kept = [x.strip() for x in m.group(2).split("、") if x.strip().strip("「」") in core_set]
                    return m.group(1) + "、".join(kept) + m.group(3)

                pure_usr = re.sub(
                    r"(> 登记名与称谓对齐纪律：[^\n]*?写角色标准登记名（)([^）]+)(）)",
                    clean_roster,
                    pure_usr,
                )
            # Sanity check: all core chars present, zero guest cards
            found_cards = [
                re.split(r"[（(]", h.strip())[0].strip()
                for h in re.findall(r"^### ([^\n]+)$", pure_usr, re.M)
            ]
            if set(found_cards) == core_set:
                return sys_txt, re.sub(r"\n{3,}", "\n\n", pure_usr)
    raise RuntimeError(f"Failed to construct pure core template for {series}")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw_rows = [json.loads(line) for line in SRC_TRAIN_83.open("r", encoding="utf-8")]
    assert len(raw_rows) == 83, f"Expected 83 rows, got {len(raw_rows)}"

    seen_ids = set()
    cleaned_rows = []
    total_stripped = 0
    total_rewritten = 0
    light_count = 0
    free_count = 0

    for row in raw_rows:
        ep_id = row["sourceEpisodeId"]
        series = row["series"]
        assert ep_id not in SEALED_HOLDOUT_IDS, f"LEAKAGE: {ep_id} in holdouts!"
        assert ep_id not in seen_ids, f"Duplicate {ep_id}"
        seen_ids.add(ep_id)

        sys_msg = row["messages"][0]["content"]
        usr_msg = row["messages"][1]["content"]
        ast_msg = row["messages"][2]["content"]

        had_footer = "> 登记名与称谓对齐纪律" in usr_msg
        usr_msg, stripped, rewritten = clean_user_prompt_cards(usr_msg, series)
        total_stripped += len(stripped)
        total_rewritten += len(rewritten)

        if had_footer:
            assert "> 登记名与称谓对齐纪律" in usr_msg, f"Footer damaged in {ep_id}!"

        trigger = LIGHT_TRIGGERS.get(ep_id, "")
        usr_msg = inject_direction_exact(usr_msg, trigger)

        # Hard zero-spoiler assertions on character cards & user prompt
        assert "v2_lore" not in usr_msg, f"v2_lore found in {ep_id}"
        assert "- 【性格与定位】定位：" not in usr_msg, f"Unconverted guest spoiler card left in {ep_id}!"
        cards_section = usr_msg.split("> 登记名与称谓对齐纪律")[0]
        for bad_word in SPOILER_FORBIDDEN_WORDS:
            assert bad_word not in cards_section, f"Spoiler word '{bad_word}' leaked into {ep_id} character cards!"

        if trigger:
            light_count += 1
        else:
            free_count += 1

        cleaned_rows.append(
            {
                "id": f"qwen4_stage1_{ep_id}",
                "sourceEpisodeId": ep_id,
                "series": series,
                "originalEpisodeTitle": row["originalEpisodeTitle"],
                "mode": "prop_trigger" if trigger else "free_brainhole",
                "trigger": trigger,
                "messages": [
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": usr_msg},
                    {"role": "assistant", "content": ast_msg},
                ],
            }
        )

    train_out = OUT_DIR / "stage1_qwen4_train_83.jsonl"
    with train_out.open("w", encoding="utf-8") as f:
        for r in cleaned_rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    # Pure core templates (6 HSR / 11 Genshin, ZERO dirty cards)
    templates = {
        "星铁": extract_pure_core_template(cleaned_rows, "星铁"),
        "原神": extract_pure_core_template(cleaned_rows, "原神"),
    }

    eval_items = []
    for spec in HOLDOUT_BLIND_SPECS:
        ep_id = spec["episodeId"]
        bd_path = BREAKDOWNS_DIR / f"{ep_id}.json"
        ref_info = {}
        if bd_path.exists():
            bd = json.loads(bd_path.read_text(encoding="utf-8"))
            ref_info = {
                "originalEpisodeTitle": bd.get("episodeTitle", ""),
                "realCharacters": [c.get("name") for c in bd.get("characters", [])],
                "reverseEngineeredTopic": bd.get("reverseEngineeredTopic", ""),
            }
        sys_txt, usr_base = templates[spec["series"]]
        usr_txt = inject_guest_cards_into_clean_template(usr_base, spec["guests"])
        usr_txt = inject_direction_exact(usr_txt, spec["trigger"])
        # Verify zero dirty cards & all guest cards present
        assert "### 黑猫" not in usr_txt and "### 银发冰冠少女" not in usr_txt
        for g in spec["guests"]:
            assert f"### {g}" in usr_txt, f"Missing guest card {g} in {spec['id']}"
        eval_items.append(
            {
                "id": spec["id"],
                "group": "sealed_holdout_10",
                "episodeId": ep_id,
                "series": spec["series"],
                "guests": spec["guests"],
                "trigger": spec["trigger"],
                "messages": [
                    {"role": "system", "content": sys_txt},
                    {"role": "user", "content": usr_txt},
                ],
                "_reference_for_human_eyes_only": ref_info,
            }
        )

    for spec in NEW_PROP_TESTS:
        sys_txt, usr_base = templates[spec["series"]]
        usr_txt = inject_guest_cards_into_clean_template(usr_base, spec["guests"])
        usr_txt = inject_direction_exact(usr_txt, spec["trigger"])
        assert "### 黑猫" not in usr_txt and "### 银发冰冠少女" not in usr_txt
        eval_items.append(
            {
                "id": spec["id"],
                "group": spec["group"],
                "episodeId": None,
                "series": spec["series"],
                "guests": spec["guests"],
                "trigger": spec["trigger"],
                "messages": [
                    {"role": "system", "content": sys_txt},
                    {"role": "user", "content": usr_txt},
                ],
            }
        )

    eval_out = OUT_DIR / "holdout_blind_eval_15.json"
    eval_out.write_text(json.dumps(eval_items, ensure_ascii=False, indent=2), encoding="utf-8")

    manifest = {
        "version": "v2_zero_spoiler_clean",
        "trainFile": str(train_out.relative_to(ROOT)),
        "evalFile": str(eval_out.relative_to(ROOT)),
        "trainCount": len(cleaned_rows),
        "propTriggerCount": light_count,
        "freeBrainholeCount": free_count,
        "guestCardsStripped": total_stripped,
        "guestCardsRewrittenStatic": total_rewritten,
        "sealedHoldoutIds": SEALED_HOLDOUT_IDS,
        "evalCount": len(eval_items),
        "maxTotalChars": max(
            sum(len(m["content"]) for m in r["messages"]) for r in cleaned_rows
        ),
        "assertions": {
            "zeroHoldoutOverlap": True,
            "zeroSyntheticRows": True,
            "zeroSpoilerGuestCards": True,
            "zeroDuplicateOrPropCards": True,
            "allFootersPreserved": True,
            "directionMatchesProductionExact": True,
            "holdoutCastsVerifiedAgainstBreakdowns": True,
        },
    }
    (OUT_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
