#!/usr/bin/env python3
"""
Step 02（云端 GPU 第 1 步）：用 V7.2 双脑 Teacher 批量合成「五段因果蓝图 -> 严筛过检台本」蒸馏集
====================================================================================================
设计原则：
  - `Qwen4-35B-A3B`（混合线性注意力 MoE）与 `Qwen3-14B`（标准 Dense）架构不同，采用最稳健的
    **Sequence-Level Rejection-Sampled Distillation + 同蓝图正负对 DPO 采集**；
  - Stage-1（产五段因果蓝图）支持两种模式：
      1) `--stage1_mode base`（默认，零外部 API 费用）：调用同机 `qwen4-director-v7-base`（原生未合并基座，开启短思考）；
      2) `--stage1_mode gemini`（极速高并发）：使用环境变量 `GEMINI_API_KEY` 并发生成蓝图，GPU 专职跑合并后的 V7 LoRA；
  - Stage-2（产分场演出台本）调用 `qwen4-director-v7-lora`（V7 Epoch-4 Off-Mode，`enable_thinking=False`），
    每条蓝图采样 `--k_samples` 份（默认 2），执行与本地生产 `src/director-v7-client.js` 同构的硬质检：
      * 零 `<think>` 泄漏、零代码块、零大纲标签残留
      * 3–5 场标准场号头 `**1　内/外　地点　日/夜　（0–20 秒）**`，时间轴单调递增
      * 零编造路人（全部说话人必须命中当前班底登记名/别名，并统一归一化为标准登记名）
      * 动态人物卡红线（短句字数上限、唯独某人抱得动、禁 200 斤坍塌老梗、禁鸡汤和解烂尾）
      * 动作行密度 <= 17 字/秒（防散文堆砌），与 83 集人类训练集 12-gram 重合率 < 1%
  - 逐条原子追加写盘，天然支持 `--resume` 断点续跑；同一蓝图下若有高分过检稿与违规稿，自动额外产出 `teacher_dpo_pairs.jsonl`。
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import random
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

V72_SHARED_SYSTEM_PROMPT = """你是专精 B 站二次元/Q版高反差日常轻喜剧的短视频编导。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。
构思选题时围绕单一生活小欲望或日常窘境（自然选用最多 1 件原生小物件，严禁强塞多件无关道具拼盘，严禁谐音梗降智或夸张整蛊恶搞），优先构建「跨房间/跨频道传话信息差 + 主角前两拍小算盘亲手酿成延时反噬」或「盲目护短/死鸭子嘴硬遭物理现实秒打脸」，让至少 4 名角色产生符合各自性格的实质博弈与交锋；时长紧凑控制在 75–95 秒（3–4 场干脆打完）。
【不可逾越红线】
1) 人类绝不食用宠物饲料或学猫狗叫；
2) 同场人物必须在开场交代位置，中途入场写出推门或走入动作，物件交接清晰（不可凭空分身；严禁强塞与核心物件因果无关的平行科普闲聊支线，平行切场 A→B→A 期间留在原房间的角色绝不可无离场与返场动作就瞬移到另一房间搭话）；
3) 严禁合家欢烂尾与说教和解，严禁在收尾滥用「全身石化 / 全身变灰石化 / 变灰石化 / 变成石像」等偷懒套路！结尾必须定格在贴合当下道具与角色性格的具体肢体微动作上（如端茶手悬停半空、默默把门重新关上假装没看见、微笑收走作案工具、勺子滑落盘中、机械播报卡壳改口等）；
4) 标题采用「核心角色名：一句有性格余韵的不剧透短句/台词」格式（10–22 字，严禁把全片反转塞进标题剧透！）；
5) 人物资料卡与设定中括号列举的过往具体桥段或示例台词均为已拍过的历史旧集样本，仅供理解人物性格底色，严禁直接照搬原句，也严禁换个道具做同构换皮（如把旧例里的椅子换成地毯/坐垫继续演同一套路）！"""

STAGE1_TOPICS_SYSTEM_PROMPT = (
    V72_SHARED_SYSTEM_PROMPT
    + "\n严格按要求的纯文本五段标签格式输出，严禁输出 JSON、Markdown 代码块或任何寒暄解释。"
)

STAGE2_LORA_SYSTEM_PROMPT = (
    V72_SHARED_SYSTEM_PROMPT
    + """
写分场剧本时严格使用标准纯文本格式：
1. 场头用 **场号　内/外　地点　日/夜　（起–止 秒）**（严禁写“第1场”，室内标「内」、室外标「外」，全片 3–4 场、最多不超过 5 场，总时长贴合目标秒数）。
2. 动作行用干净的白描动作、1–2 秒静音微表演推进因果，动作描写与说话人标签统一使用角色标准登记名，绝不加任何【】或 [固定中景] 等方括号标签，绝不口头解释笑点。
3. 台词行严格用 > 角色名：台词原话（绝不在台词后跟括号动作注记；台词内容严格遵守每名角色的家庭称呼/昵称与字数红线；若蓝图已设定明确禁令或约定，第 1 场相关台词须把约定载体词说清楚，严禁缩句弄丢前提；严禁跨集复读历史样片专属旧台词）。
4. 只输出分场剧本正文（约 1200–2100 字，从 **1　...** 开始，禁止写「全身石化 / 全身变灰石化」），不要输出剧名标题行、不要 JSON、不要代码块、不要任何尾注解释。"""
)

CROSS_CAST_EXEMPLAR_FATUI = """【跨班底爆款选题结构示范（仅供对齐喜剧巧思与五段格式，严禁借用示范中的角色、道具或桥段）】
【不剧透短标题】桑多涅：谁跟你说拆掉发条我就动不了的？
【核心喜剧机制】两重错位叠加：一是温馨对照组（好剥易吃的橘子）与硬核模仿组（带刺重型榴莲）的尺度荒诞错位；二是哥伦比娅的字面直球脑回路，听到桑多涅借口“我又不是不能动”后，误以为拆掉人偶背后的发条就能让对方物理停机、乖乖接受喂食。
【开场 5 秒钩子】前 3 秒用邻桌甜甜的撒娇“奥黛塔，帮我剥个橘子嘛”配合主角耳朵一动的偷听特写起势，迅速建立“看别人贴贴、自己准备学样”的喜剧期待。
【四拍严密因果链】
1. 起势／尺度错位／0-19 秒：邻桌少女撒娇求剥橘子；哥伦比娅偷听后眼前一亮，费劲从桌下抱出一颗巨型带刺榴莲拍在桌上照搬台词求桑多涅剥，惨遭冷酷拒绝。
2. 苦肉计升级／傲娇破防／19-40 秒：哥伦比娅赌气自己硬掰，“咚”一声额头撞上榴莲刺捂头两眼发白；桑多涅看不下去连喊停，嘴上骂着“烦死了”还是接过榴莲帮她剥。
3. 二次抄作业／黑历史应激／40-65 秒：邻桌升级到亲手喂橘子；哥伦比娅举起大块榴莲肉照搬“张嘴”，桑多涅拒绝称“我又不是不能动”，见哥伦比娅微笑靠近立刻应激大喊别再捆她。
4. 神转折／设定打脸／65-82 秒：哥伦比娅绕到桑多涅身后一把拔下金色发条拍在桌上，认真递出榴莲宣布“现在你动不了了”；桑多涅僵住两秒后暴走，将半个榴莲壳倒扣在哥伦比娅头上咆哮拆穿误区。
【高潮反转与干脆定格】桑多涅把桌上现成的半个榴莲壳扣在哥伦比娅头上怒吼“谁跟你说拆掉发条我就动不了了的！”，定格在哥伦比娅顶着榴莲壳呆滞的画面干脆收尾。"""

CROSS_CAST_EXEMPLAR_HUNTERS = """【跨班底爆款选题结构示范（仅供对齐喜剧巧思与五段格式，严禁借用示范中的角色、道具或桥段）】
【不剧透短标题】芝麻酥：门是它堵的，路得我自己让
【核心喜剧机制】三重错位叠加：一是幼崽只想去阳台吹三分钟穿堂风的极小欲望，撞上巨型黑猫严丝合缝糊满整扇推拉门的体量降维打击；二是搬猫责任在家人间来回试探均以物理失败告终；三是猫奴“没胖、它自己会挪”的嘴硬被地板上仅两厘米的猫形擦痕当场处刑，最后被大家长一句温柔的晨练排班彻底收网。
【开场 5 秒钩子】卧室地板特写：星热得脸颊发红扑向阳台推拉门刚要吹风——玻璃外侧一团黑猫肚皮随着电锯般呼噜声一起一伏，把整扇门从地面糊到把手，一丝风都进不来。
【四拍严密因果链】
1. 推不动／0-20 秒：星小手死命推猫纹丝不动，喊来银狼帮忙；银狼双手抄进猫腋下发力，猫像浇铸在水泥地里，银狼失重摔回地毯还嘴硬“地板滑”。
2. 传话与天真一问／20-45 秒：流萤走来温柔询问并试着开侧窗发现没穿堂风，真诚发问“阿刃是不是能抱得动？”恰好飘进半开的卧室门。
3. 刀哥的谎／45-68 秒：刃走出来轻轻松松把猫拎到旁边垫子上，猫三步又爬回原处糊死推拉门；刃面无表情称“它自己会挪”，地砖上却只留下一道两厘米猫形擦痕，被银狼怼脸拍下后刃冒冷汗硬挤出“没胖”。
4. 温柔收网／68-85 秒：卡芙卡端咖啡走来哄走星宝，临出门偏头慢悠悠通知刃“明早六点半，我和芝麻酥去公园。你不用起。”
【高潮反转与干脆定格】走廊灯灭，客厅只剩电锯呼噜声与银狼憋笑鼻音，刃独自僵在原地死盯地上那道两厘米猫形擦痕，冷汗滑到下颌干脆定格。"""

SCENE_HEADING_RE = re.compile(r"^\s*(?:\*\*)?(\d+)[　\s]+(内|外|内外)[　\s]+(.+?)(?:\*\*)?\s*$")
SCENE_SEC_RE = re.compile(r"[（(]\s*(\d+)\s*[-–—~～至]\s*(\d+)\s*秒\s*[）)]")
DIALOGUE_LINE_RE = re.compile(r"^\s*>\s*([^：:\n]{1,32})[：:]\s*(.+?)\s*$")
BANNED_MORALIZING_RE = re.compile(
    r"(其实[，,]?真正重要的|家人的意义在于|学会了珍惜|深刻地明白了一个道理|在这个温暖的|陪伴才是最长情|大家相视一笑|一屋子欢声笑语)"
)
BANNED_OLD_CLICHES_RE = re.compile(r"(五年高考三年模拟|RTX\s*5090|给猫绝育)")
BLUEPRINT_QUOTED_RE = re.compile(r"[『「“\"]([^』」”\"\n]{3,42})[』」”\"]")
PROHIBITION_CARRIER_RE = re.compile(
    r"(?:绝对)?(?:不准|不许|禁止|严禁|不能)\s*(?:擅自|随便|偷偷)?"
    r"(?:离开|下|走出|迈出|跨出|踏出|出|碰|动|吃|打开|掀开|拆掉|拆|摘掉|摘|拿走|拿)"
    r"(?:这张|这把|这个|这间|这扇|这条|这块|这盘|这只|这台|这碗)?([\u4e00-\u9fff]{1,6})"
)
PHYSICAL_CARRIER_HEAD_RE = re.compile(r"[椅门窗床桌房屋线圈盒箱柜瓶杯盘碗灯袋笼垫毯梯]$")
SCENE_EXIT_ACTION_RE = re.compile(
    r"(?:走出|跑出|冲出|离开|溜出|翻出|转身出|朝门外|走向门外|往外走|去厨房|去客厅|去走廊|去卧室|奔向门口|退了出去|推门出去|走向画面右侧|走向画面左侧|跑向门口|冲向门口)"
)
SCENE_REENTER_ACTION_RE = re.compile(r"(?:走进|跑进|冲进|推门|推开房门|回到|跑回|溜回|翻回|跨入|走回|钻回)")
NON_PHYSICAL_SPACE_RE = re.compile(r"(?:幻想|内心|脑海|回忆|梦境|小剧场|虚空|星海)")
FLASHBACK_OPENING_CUE_RE = re.compile(r"(?:回忆|分钟前|小时前|昨天|刚才|闪回)")


def normalize_dialogue_fingerprint(text: str) -> str:
    return re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]", "", str(text or "").lower())


def build_dialogue_fingerprint_map(human_rows: list[dict[str, Any]]) -> dict[str, str]:
    fp_map: dict[str, str] = {}
    for row in human_rows:
        ep_id = str(row.get("id") or "train_ep")
        script = str((row.get("messages") or [{}, {}, {}])[2].get("content") or "")
        for ln in script.splitlines():
            m = DIALOGUE_LINE_RE.match(ln.strip())
            if not m:
                continue
            clean_line = re.sub(r"^\s*[（(][^）)]{1,24}[）)]\s*|\s*[（(][^）)]{1,24}[）)]\s*$", "", m.group(2)).strip()
            key = normalize_dialogue_fingerprint(clean_line)
            if len(key) >= 12 and key not in fp_map:
                fp_map[key] = ep_id
    return fp_map


def extract_blueprint_prohibition_anchors(blueprint_text: str) -> list[tuple[str, str, str]]:
    anchors: list[tuple[str, str, str]] = []
    seen: set[str] = set()
    for qm in BLUEPRINT_QUOTED_RE.finditer(str(blueprint_text or "")):
        clause = qm.group(1).strip()
        pm = PROHIBITION_CARRIER_RE.search(clause)
        if not pm:
            continue
        noun = re.sub(r"[了的哦啊呀呢吧嘛]+$", "", pm.group(1)).strip()
        if not noun:
            continue
        stripped = re.sub(r"[子儿]$", "", noun) if len(noun) >= 2 else noun
        core = stripped[-1] if len(stripped) >= 2 and PHYSICAL_CARRIER_HEAD_RE.search(stripped) else stripped
        if core and core not in seen:
            seen.add(core)
            anchors.append((clause, noun, core))
    return anchors


def are_disjoint_physical_locations(loc_a: str, loc_b: str) -> bool:
    a, b = loc_a.strip(), loc_b.strip()
    if not a or not b or a == b or a in b or b in a:
        return False
    va = re.split(r"[·/・]", a)[0].strip()
    vb = re.split(r"[·/・]", b)[0].strip()
    if len(va) >= 2 and va == vb:
        return False
    if len(a) >= 3 and len(b) >= 3 and a[:3] == b[:3]:
        return False
    return True


def extract_cast_redlines(characters: list[dict[str, Any]]) -> dict[str, Any]:
    alias_to_canon: dict[str, str] = {}
    speech_max: dict[str, int] = {}
    exclusive_carriers: list[tuple[str, str]] = []
    no_fat_subjects: list[tuple[str, bool]] = []
    forbidden_phrases: list[tuple[str, str]] = []

    for ch in characters:
        name = ch["name"].strip()
        alias_to_canon[name] = name
        for al in ch.get("aliases") or []:
            al_s = str(al).strip()
            if al_s and al_s not in alias_to_canon:
                alias_to_canon[al_s] = name

        joined = "\n".join(str(f.get("detail", "")) for f in (ch.get("facets") or []))
        m_len = re.search(
            r"(?:台词控制在|说话控制在|只说|不超过)\s*(?:\d+\s*[-~～至到]\s*)?(\d+)\s*字(?:以内)?",
            joined,
        ) or re.search(r"(\d+)\s*[-~～至到]\s*(\d+)\s*字(?:幼崽|直白|极简|奶音)?短句", joined)
        if m_len:
            upper = int(m_len.group(2) if m_len.lastindex and m_len.lastindex >= 2 and m_len.group(2) else m_len.group(1))
            if 3 <= upper <= 25:
                speech_max[name] = max(upper + 8, round(upper * 1.8))

        if re.search(r"坚称(?:自己|猫|芝麻酥|年糕)?(?:没胖|不胖)|不是\s*200\s*斤|绝不承认胖", joined):
            no_fat_subjects.append((name, bool(re.search(r"不是\s*200\s*斤", joined))))

        m_carry = re.search(
            r"别人抱不动[，,、\s]*(?:唯独|只有)(?:在)?([^\s，,。；;！!（）()“”\"'面前]+)(?:面前)?(?:抱得动|乖巧轻盈)",
            joined,
        )
        if m_carry:
            exclusive_carriers.append((name, m_carry.group(1).strip()))

        for m_forb in re.finditer(r"(?:绝不说|严禁说|禁止出现|不许说)[“「『\"]([^”」』\"\n]{2,24})[”」』\"]", joined):
            forbidden_phrases.append((name, m_forb.group(1).strip()))

    return {
        "alias_to_canon": alias_to_canon,
        "canon_names": [c["name"].strip() for c in characters],
        "speech_max": speech_max,
        "exclusive_carriers": exclusive_carriers,
        "no_fat_subjects": no_fat_subjects,
        "forbidden_phrases": forbidden_phrases,
    }


def build_12gram_set(texts: list[str]) -> set[str]:
    grams: set[str] = set()
    for t in texts:
        compact = re.sub(r"\s+", "", t)
        for i in range(0, max(0, len(compact) - 11)):
            grams.add(compact[i : i + 12])
    return grams


def compute_12gram_overlap(script_text: str, ref_12grams: set[str]) -> float:
    compact = re.sub(r"\s+", "", script_text)
    if len(compact) < 24 or not ref_12grams:
        return 0.0
    total = len(compact) - 11
    hits = sum(1 for i in range(total) if compact[i : i + 12] in ref_12grams)
    return hits / total


def parse_and_lint_stage2_script(
    raw_text: str,
    cast_entry: dict[str, Any],
    redlines: dict[str, Any],
    ref_12grams: set[str],
    blueprint_text: str = "",
    ref_dialogue_fingerprints: dict[str, str] | None = None,
) -> tuple[list[str], str, dict[str, Any]]:
    """
    与 `src/director-v7-client.js` `lintDirectorV7Script` + §4.3 四条硬质检标尺对齐。
    返回 `(issues, normalized_story_text, stats)`；`issues == []` 表示 100% 过检。
    """
    issues: list[str] = []
    raw = str(raw_text or "")

    if re.search(r"<think>|</think>", raw, flags=re.I):
        issues.append("THINK_TAG_LEAK")
    if "```" in raw:
        issues.append("CODE_FENCE_LEAK")
    if re.search(r"【(?:不剧透短标题|核心喜剧机制|开场\s*5\s*秒钩子|四拍严密因果链|高潮反转与干脆定格)】", raw):
        issues.append("BLUEPRINT_HEADER_LEAK")
    if re.search(r"\[(?:固定|中景|近景|特写|全景|切)", raw):
        issues.append("BRACKET_CAMERA_TAG_LEAK")
    if BANNED_MORALIZING_RE.search(raw):
        issues.append("MORALIZING_ENDING_OOC")
    if re.search(r"(?:全身(?:瞬间)?(?:变灰|灰白)?石化|变灰石化|灰白石化|化作(?:灰白)?石像|变成(?:灰白)?石像)", raw):
        issues.append("FULL_BODY_PETRIFICATION_CLICHE")
    if cast_entry.get("series") != "星铁" and BANNED_OLD_CLICHES_RE.search(raw):
        issues.append("CROSS_IP_OLD_CLICHE_LEAK")

    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.I).strip()
    raw_lines = cleaned.splitlines()
    first_scene_idx = next((i for i, ln in enumerate(raw_lines) if SCENE_HEADING_RE.match(ln.strip())), -1)
    if 0 < first_scene_idx <= 3:
        raw_lines = raw_lines[first_scene_idx:]

    alias_to_canon: dict[str, str] = redlines["alias_to_canon"]
    canon_set = set(redlines["canon_names"])

    norm_lines: list[str] = []
    scenes: list[tuple[int, int]] = []
    scene_blocks: list[dict[str, Any]] = []
    current_block: dict[str, Any] | None = None
    dialogues: list[tuple[str, str]] = []
    action_char_count = 0
    unknown_speakers: set[str] = set()

    for ln in raw_lines:
        s = ln.strip()
        if not s:
            if norm_lines and norm_lines[-1] != "":
                norm_lines.append("")
            continue

        m_head = SCENE_HEADING_RE.match(s)
        if m_head:
            plain = s.strip("*").strip()
            if "第" in plain.split()[0]:
                issues.append("NON_STANDARD_SCENE_NUMBER")
            m_sec = SCENE_SEC_RE.search(plain)
            t0_val, t1_val = -1, -1
            if m_sec:
                t0_val, t1_val = int(m_sec.group(1)), int(m_sec.group(2))
                if t1_val <= t0_val:
                    issues.append(f"INVALID_SCENE_TIME({t0_val}-{t1_val})")
                if scenes and t0_val < scenes[-1][1] - 2:
                    issues.append(f"NON_MONOTONIC_SCENE_TIME({scenes[-1][1]}->{t0_val})")
                scenes.append((t0_val, t1_val))
            else:
                issues.append("MISSING_SCENE_SECONDS")
            tail_tokens = re.sub(r"[（(][^）)]*[）)]", "", m_head.group(3)).strip().split()
            loc_name = tail_tokens[0] if tail_tokens else ""
            current_block = {
                "num": int(m_head.group(1)) if m_head.group(1).isdigit() else len(scene_blocks) + 1,
                "loc": loc_name,
                "t0": t0_val,
                "t1": t1_val,
                "actions": [],
                "dialogues": [],
            }
            scene_blocks.append(current_block)
            norm_lines.append(f"**{plain}**")
            continue

        m_dlg = DIALOGUE_LINE_RE.match(s)
        if m_dlg:
            raw_spk = m_dlg.group(1).strip("*").strip()
            spk = alias_to_canon.get(raw_spk, raw_spk)
            if spk not in canon_set:
                unknown_speakers.add(raw_spk)
            line_body = m_dlg.group(2).strip()
            if re.search(r"[（(][^）)]{1,24}[）)]", line_body):
                issues.append("DIALOGUE_PARENTHETICAL_STAGE_NOTE")
            line_clean = re.sub(r"^\s*[（(][^）)]{1,24}[）)]\s*|\s*[（(][^）)]{1,24}[）)]\s*$", "", line_body).strip()
            if spk and line_clean:
                dialogues.append((spk, line_clean))
                if current_block is not None:
                    current_block["dialogues"].append((spk, line_clean))
                norm_lines.append(f"> {spk}：{line_clean}")
                continue

        action_char_count += len(s)
        if current_block is not None:
            current_block["actions"].append(s)
        norm_lines.append(s)

    story_text = "\n".join(norm_lines).strip()
    total_chars = len(story_text)
    total_sec = scenes[-1][1] if scenes else 85

    if not (3 <= len(scenes) <= 5):
        issues.append(f"SCENE_COUNT_OUT_OF_RANGE({len(scenes)})")
    if len(dialogues) < 6:
        issues.append(f"DIALOGUE_TOO_FEW({len(dialogues)})")
    if total_chars < 950:
        issues.append(f"STORY_TOO_SHORT({total_chars})")
    elif total_chars > 2400:
        issues.append(f"STORY_TOO_LONG({total_chars})")
    if unknown_speakers:
        issues.append(f"UNREGISTERED_PASSERBY_SPEAKERS({','.join(sorted(unknown_speakers))})")

    distinct_speakers = {spk for spk, _ in dialogues if spk in canon_set}
    if len(distinct_speakers) < min(3, len(canon_set)):
        issues.append(f"ENSEMBLE_TOO_SMALL({len(distinct_speakers)})")

    action_density = action_char_count / max(30, total_sec)
    if action_density > 17.0:
        issues.append(f"ACTION_DENSITY_TOO_HIGH({action_density:.1f}>17.0)")

    # 动态人物卡红线校验
    for spk, line_txt in dialogues:
        cap = redlines["speech_max"].get(spk)
        if cap:
            eff_len = len(re.sub(r"[\s，。！？、…—~～「」『』“”\"':：；;·.!?]", "", line_txt))
            if eff_len > cap:
                issues.append(f"SPEECH_LENGTH_OOC({spk}:{eff_len}>{cap})")

    for subj, has_not_200 in redlines["no_fat_subjects"]:
        if has_not_200 and subj in story_text:
            if re.search(r"(?:200\s*斤|两百斤|二百斤)[^。\n]{0,18}(?:承重不够|沙发塌|压塌)", story_text):
                issues.append(f"WEIGHT_200_CLICHE_OOC({subj})")
        for spk, line_txt in dialogues:
            if spk == subj and re.search(r"(?:沙发承重不够|坐塌|太胖了|确实胖)", line_txt):
                issues.append(f"FAT_ADMISSION_OOC({subj})")

    action_only_text = "\n".join(
        ln for ln in norm_lines
        if not DIALOGUE_LINE_RE.match(ln) and not re.search(r"抱不动|没抱动|纹丝不动|没挪动", ln)
    )
    for pet_subj, allowed_carrier in redlines["exclusive_carriers"]:
        if pet_subj not in story_text:
            continue
        for actor in canon_set:
            if actor in (pet_subj, allowed_carrier):
                continue
            pat = rf"{re.escape(actor)}[^。！？\n]{{0,16}}(?:一把抱起|抱起|单手拎起|抱在怀里走|轻松抱住|举起)[^。！？\n]{{0,12}}{re.escape(pet_subj)}"
            if re.search(pat, action_only_text):
                issues.append(f"EXCLUSIVE_CARRY_OOC({actor}->{pet_subj})")

    for char_name, phrase in redlines["forbidden_phrases"]:
        for spk, line_txt in dialogues:
            if spk == char_name and phrase in line_txt:
                issues.append(f"FORBIDDEN_PHRASE_OOC({char_name}:{phrase})")

    # 蓝图字面规矩物理锚点召回检查（如『不准离开这张椅子』的「椅」必须在第 1 场叮嘱台词说出）
    if blueprint_text and scene_blocks:
        anchors = extract_blueprint_prohibition_anchors(blueprint_text)
        if anchors:
            all_actions_joined = "\n".join("\n".join(b["actions"]) for b in scene_blocks)
            s1_dlg_joined = "\n".join(d[1] for d in scene_blocks[0]["dialogues"])
            for _clause, noun, core in anchors:
                if core in all_actions_joined and core not in s1_dlg_joined:
                    issues.append(f"BLUEPRINT_RULE_ANCHOR_MISSING({noun})")

    # 平行切场（LocA -> LocB -> LocA）角色无离场/返场动作瞬移拦截
    if len(scene_blocks) >= 3:
        candidate_names = sorted(canon_set | {spk for spk, _ in dialogues})

        def _present(blk: dict[str, Any]) -> set[str]:
            act_no_bubble = re.sub(r"气泡[：:][^\n。！？]+", "", "\n".join(blk["actions"]))
            pres = {spk for spk, _ in blk["dialogues"] if spk in candidate_names}
            for nm in candidate_names:
                if nm and nm not in pres and re.search(rf"{re.escape(nm)}(?!的)", act_no_bubble):
                    pres.add(nm)
            return pres

        for idx in range(len(scene_blocks) - 2):
            sa, sb, sc = scene_blocks[idx], scene_blocks[idx + 1], scene_blocks[idx + 2]
            if sa["loc"] != sc["loc"] or not are_disjoint_physical_locations(sa["loc"], sb["loc"]):
                continue
            sb_head = " ".join(sb["actions"])[:80]
            if NON_PHYSICAL_SPACE_RE.search(sb["loc"]) or FLASHBACK_OPENING_CUE_RE.search(sb_head):
                continue
            if (sa["t1"] >= 0 and sb["t0"] >= 0 and sb["t0"] > sa["t1"] + 2) or (
                sb["t1"] >= 0 and sc["t0"] >= 0 and sc["t0"] > sb["t1"] + 2
            ):
                continue
            pa, pb, pc = _present(sa), _present(sb), _present(sc)
            stationary = (pa & pc) - pb
            if not stationary:
                continue
            for ch in sorted(pa & pb & pc):
                sa_sents = [st for st in re.split(r"[。！？\n]+", "。".join(sa["actions"])) if ch in st]
                sc_sents = [st for st in re.split(r"[。！？\n]+", "。".join(sc["actions"]))[:2] if ch in st]
                if not any(SCENE_EXIT_ACTION_RE.search(st) for st in sa_sents) and not any(
                    SCENE_REENTER_ACTION_RE.search(st) for st in sc_sents
                ):
                    issues.append(f"SPATIAL_TELEPORT_CONTINUITY({ch}:{sa['loc']}->{sb['loc']}->{sc['loc']})")

    # 逐句拦截跨集背诵原片专属旧台词（如「好了小朋友们，今天的参观到此为止吧。」）
    if ref_dialogue_fingerprints:
        auth_norm = normalize_dialogue_fingerprint(blueprint_text)
        long_fp_items = [(k, ep) for k, ep in ref_dialogue_fingerprints.items() if len(k) >= 14]
        for spk, line_txt in dialogues:
            d_key = normalize_dialogue_fingerprint(line_txt)
            if len(d_key) < 12 or (auth_norm and d_key in auth_norm):
                continue
            if d_key in ref_dialogue_fingerprints:
                issues.append(f"HUMAN_DIALOGUE_LINE_PLAGIARISM({spk}:{ref_dialogue_fingerprints[d_key]})")
                continue
            if len(d_key) >= 14:
                for sub_k, ep_id in long_fp_items:
                    if sub_k in d_key and not (auth_norm and sub_k in auth_norm):
                        issues.append(f"HUMAN_DIALOGUE_LINE_PLAGIARISM({spk}:{ep_id})")
                        break

    overlap_12g = compute_12gram_overlap(story_text, ref_12grams)
    if overlap_12g >= 0.01:
        issues.append(f"TRAIN_12GRAM_OVERLAP_HIGH({overlap_12g:.3f})")

    # 质量打分（用于在 K 份过检候选中挑最干脆利落的一份）
    ideal_len_bonus = max(0.0, 20.0 - abs(total_chars - 1450) / 40.0)
    ideal_density_bonus = max(0.0, 15.0 - abs(action_density - 11.5) * 2.0)
    ensemble_bonus = min(12.0, len(distinct_speakers) * 3.0)
    score = round(ideal_len_bonus + ideal_density_bonus + ensemble_bonus - overlap_12g * 500.0, 2)

    stats = {
        "scenes": len(scenes),
        "dialogues": len(dialogues),
        "distinctSpeakers": sorted(distinct_speakers),
        "totalChars": total_chars,
        "totalSeconds": total_sec,
        "actionDensity": round(action_density, 2),
        "overlap12g": round(overlap_12g, 4),
        "qualityScore": score,
    }
    return issues, story_text, stats


def parse_five_section_blueprint(raw_text: str) -> dict[str, str] | None:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", str(raw_text or ""), flags=re.I)
    cleaned = re.sub(r"```[a-zA-Z]*\n?|```", "", cleaned).strip()
    if "【不剧透短标题】" in cleaned:
        parts = [p.strip() for p in re.split(r"(?=【不剧透短标题】)", cleaned) if p.strip().startswith("【不剧透短标题】")]
        cleaned = parts[0] if parts else cleaned

    m_title = re.search(r"【不剧透短标题】\s*([^\n]+)", cleaned)
    m_mech = re.search(r"【核心喜剧机制】\s*([\s\S]*?)(?=【开场\s*5\s*秒钩子】|$)", cleaned)
    m_hook = re.search(r"【开场\s*5\s*秒钩子】\s*([\s\S]*?)(?=【四拍严密因果链】|$)", cleaned)
    m_beats = re.search(r"【四拍严密因果链】\s*([\s\S]*?)(?=【高潮反转与干脆定格】|$)", cleaned)
    m_end = re.search(r"【高潮反转与干脆定格】\s*([\s\S]*?)$", cleaned)

    if not (m_title and m_mech and m_hook and m_beats and m_end):
        return None

    title = re.sub(r"^[\s《「『【\"']+|[》」』】\"'\s]+$", "", m_title.group(1)).strip()
    if not (4 <= len(title) <= 24):
        return None
    beats_lines = [
        ln.strip()
        for ln in m_beats.group(1).strip().splitlines()
        if re.match(r"^\s*(?:[-*]\s*)?(?:第?[1-5一二三四五][拍步.、:：\s])", ln.strip())
    ]
    if len(beats_lines) < 3:
        return None

    mech = re.sub(r"\s+", " ", m_mech.group(1)).strip()
    hook = re.sub(r"\s+", " ", m_hook.group(1)).strip()
    end = re.sub(r"\s+", " ", m_end.group(1)).strip()
    if not (mech and hook and end):
        return None

    formatted = "\n\n".join([
        f"【不剧透短标题】《{title}》",
        f"【核心喜剧机制】{mech}",
        f"【开场 5 秒钩子】{hook}",
        "【四拍严密因果链】\n" + "\n".join(beats_lines[:5]),
        f"【高潮反转与干脆定格】{end}",
    ])
    return {"title": title, "blueprint": formatted}


def openai_chat_request(
    base_url: str,
    api_key: str,
    payload: dict[str, Any],
    timeout_sec: int = 300,
) -> str:
    url = base_url.rstrip("/") + "/chat/completions"
    req_body = json.dumps({**payload, "stream": False}).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(url, data=req_body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    choice = (data.get("choices") or [{}])[0]
    msg = choice.get("message") or {}
    return str(msg.get("content") or "")


def gemini_blueprint_request(
    api_key: str,
    model_name: str,
    system_prompt: str,
    user_prompt: str,
    timeout_sec: int = 120,
) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
    body = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": 0.78,
            "topP": 0.9,
            "maxOutputTokens": 2048,
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    parts = (((data.get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
    return "".join(str(p.get("text") or "") for p in parts if "thought" not in p or not p.get("thought"))


def build_stage1_prompt(cast_entry: dict[str, Any], situation: str, exclude_titles: list[str]) -> str:
    exemplar = CROSS_CAST_EXEMPLAR_FATUI if cast_entry.get("series") == "星铁" else CROSS_CAST_EXEMPLAR_HUNTERS
    excl = "、".join(f"《{t}》" for t in exclude_titles[-18:])
    return "\n".join(filter(None, [
        cast_entry["authorityBlock"],
        f"\n{exemplar}",
        f"\n禁止重名标题：{excl}" if excl else "",
        f"\n## 【作者本轮指定日常微窘境种子（以此为起点贴合本班底人设自然演化，严禁生搬硬套无关旧物）】\n- 生活情境种子：{situation}",
        "\n## 【本次构思任务】",
        "请围绕上述角色班底与生活微窘境，构思 **恰好 1 个** 75–90 秒单集五段式群像冷面喜剧方案（至少 4 名角色实质交锋）：",
        "- 角色遇到阻碍时必须先走 100% 符合正常人直觉的解法，再因角色自身性格软肋把正常解法自然带偏；",
        "- 总字数精炼在 420–620 字，严格按以下五段纯文本标签输出（直接以「【不剧透短标题】」开头，严禁输出 JSON 或代码块）：",
        "【不剧透短标题】角色名：一句有性格余韵的不剧透短句（10–20字，严禁把结局写进标题）",
        "【核心喜剧机制】两到三重人物性格与物理尺度的错位叠加（2-3句话）",
        "【开场 5 秒钩子】前 5 秒可直接拍出来的具体画面动作与反差特写",
        "【四拍严密因果链】",
        "1. 第一拍名／0-20 秒：具体起手动作、谁用什么正常办法试探、物理结果",
        "2. 第二拍名／20-45 秒：另一角色按其真实性格介入或跨房间传话产生的信息差",
        "3. 第三拍名／45-68 秒：核心角色出场嘴硬或补救，却留下当场打脸的物理证据",
        "4. 第四拍名／68-85 秒：控场角色或终极物理反噬一锤定音",
        "【高潮反转与干脆定格】最后一秒定格在谁的什么表情/冷汗/环境音上干脆收尾",
    ]))


def build_stage2_prompt(cast_entry: dict[str, Any], blueprint_text: str, target_sec: int = 85) -> str:
    return "\n".join([
        cast_entry["authorityBlock"],
        f"\n## 【本集五段式喜剧演出蓝图】\n{blueprint_text}",
        "\n## 【演出与篇幅规格】",
        f"- 目标总时长：约 {target_sec} 秒（共 3–4 场，最多不超过 5 场；场号头标清连续起止秒数，如 **1　内　客厅　夜　（0–20 秒）**）",
        "- 目标总字数：1100–2100 字，把肢体微动作、道具位置错位与 1–2 秒静音反应停顿演足，在反转最高点干脆切黑定格，严禁拖泥带水总结陈词",
        "\n请直接从第一场场号头（**1　...**）开始输出完整分场剧本：",
    ])


def main() -> None:
    ap = argparse.ArgumentParser(description="Synthesize V7 Teacher Stage-2 distillation dataset on Cloud GPU")
    ap.add_argument("--bundle_dir", type=str, default="./bundle", help="Step 01 output directory")
    ap.add_argument("--out_dir", type=str, default="./distill_work", help="Output directory for teacher JSONL")
    ap.add_argument("--teacher_base_url", type=str, default=os.environ.get("DIRECTOR_V7_BASE_URL", "http://127.0.0.1:8000/v1"))
    ap.add_argument("--teacher_api_key", type=str, default=os.environ.get("DIRECTOR_V7_API_KEY", ""))
    ap.add_argument("--base_model_name", type=str, default="qwen4-director-v7-base")
    ap.add_argument("--lora_model_name", type=str, default="qwen4-director-v7-lora")
    ap.add_argument("--stage1_mode", choices=["base", "gemini"], default="base")
    ap.add_argument("--gemini_model", type=str, default=os.environ.get("GEMINI_STAGE1_MODEL", "gemini-2.5-pro"))
    ap.add_argument("--target_accepted", type=int, default=750, help="Target count of clean accepted Stage-2 scripts")
    ap.add_argument("--k_samples", type=int, default=2, help="Stage-2 candidates sampled per blueprint for rejection sampling & DPO")
    ap.add_argument("--concurrency", type=int, default=2, help="Worker threads (set 1-2 for serve_dual_brain, 6-12 for vLLM)")
    ap.add_argument("--seed", type=int, default=20261214)
    ap.add_argument("--resume", action="store_true", default=True)
    args = ap.parse_args()

    bundle_dir = Path(args.bundle_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    casts: list[dict[str, Any]] = json.loads((bundle_dir / "cast_catalog.json").read_text(encoding="utf-8"))
    situations: list[str] = json.loads((bundle_dir / "seed_situations.json").read_text(encoding="utf-8"))
    human_train_lines = (bundle_dir / "human_stage2_train.jsonl").read_text(encoding="utf-8").strip().splitlines()
    human_train_rows = [json.loads(ln) for ln in human_train_lines if ln.strip()]
    human_scripts = [r["messages"][2]["content"] for r in human_train_rows]
    ref_12grams = build_12gram_set(human_scripts)
    fp_json_path = bundle_dir / "corpus_dialogue_fingerprints.json"
    ref_dialogue_fingerprints: dict[str, str] = (
        json.loads(fp_json_path.read_text(encoding="utf-8"))
        if fp_json_path.exists()
        else build_dialogue_fingerprint_map(human_train_rows)
    )

    redlines_by_cast = {c["castId"]: extract_cast_redlines(c["characters"]) for c in casts}

    accepted_path = out_dir / "teacher_sft_accepted.jsonl"
    dpo_path = out_dir / "teacher_dpo_pairs.jsonl"
    rejected_log_path = out_dir / "teacher_rejected_audit.jsonl"

    existing_accepted = 0
    seen_titles: list[str] = []
    seen_title_keys: set[str] = set()

    if args.resume and accepted_path.exists():
        for ln in accepted_path.read_text(encoding="utf-8").splitlines():
            if not ln.strip():
                continue
            row = json.loads(ln)
            existing_accepted += 1
            t = str(row.get("title") or "")
            tk = re.sub(r"\W+", "", t.lower())
            if tk:
                seen_title_keys.add(tk)
                seen_titles.append(t)

    print(
        f"[Distill-Step02] casts={len(casts)} | situations={len(situations)} | "
        f"human_ref_scripts={len(human_scripts)} | resumed_accepted={existing_accepted}/{args.target_accepted}",
        flush=True,
    )
    if existing_accepted >= args.target_accepted:
        print("[Distill-Step02] 已达到目标过检条数，无需继续合成。", flush=True)
        return

    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if args.stage1_mode == "gemini" and not gemini_key:
        raise RuntimeError("--stage1_mode=gemini 需要设置环境变量 GEMINI_API_KEY")

    rng = random.Random(args.seed + existing_accepted)
    cast_weights = [float(c.get("weight", 1.0)) for c in casts]

    write_lock = threading.Lock()
    state = {
        "accepted": existing_accepted,
        "dpo_pairs": sum(1 for _ in dpo_path.open(encoding="utf-8")) if dpo_path.exists() else 0,
        "attempts": 0,
        "bp_failures": 0,
        "lint_failures": 0,
    }
    t_start = time.time()

    def run_one_job(job_idx: int) -> None:
        with write_lock:
            if state["accepted"] >= args.target_accepted:
                return
            cast_entry = rng.choices(casts, weights=cast_weights, k=1)[0]
            situation = situations[(job_idx + rng.randint(0, len(situations) - 1)) % len(situations)]
            recent_titles = list(seen_titles[-20:])
            target_sec = rng.choice([75, 80, 85, 90, 95])

        # 1) Stage-1 产五段式因果蓝图
        s1_prompt = build_stage1_prompt(cast_entry, situation, recent_titles)
        try:
            if args.stage1_mode == "gemini":
                raw_bp = gemini_blueprint_request(gemini_key, args.gemini_model, STAGE1_TOPICS_SYSTEM_PROMPT, s1_prompt)
            else:
                raw_bp = openai_chat_request(
                    args.teacher_base_url,
                    args.teacher_api_key,
                    {
                        "model": args.base_model_name,
                        "messages": [
                            {"role": "system", "content": STAGE1_TOPICS_SYSTEM_PROMPT},
                            {"role": "user", "content": s1_prompt},
                        ],
                        "max_tokens": 1400,
                        "temperature": 0.76,
                        "top_p": 0.88,
                        "chat_template_kwargs": {
                            "enable_thinking": True,
                            "reasoning_effort": "low",
                            "min_think": 140,
                            "max_think": 680,
                            "prefill_after_think": "【不剧透短标题】",
                        },
                    },
                )
        except Exception as exc:  # noqa: BLE001
            with write_lock:
                state["bp_failures"] += 1
            print(f"  [warn] Stage-1 调用异常: {exc}", flush=True)
            return

        bp = parse_five_section_blueprint(raw_bp)
        if not bp:
            with write_lock:
                state["bp_failures"] += 1
            return

        tk = re.sub(r"\W+", "", bp["title"].lower())
        with write_lock:
            if not tk or tk in seen_title_keys or state["accepted"] >= args.target_accepted:
                return
            seen_title_keys.add(tk)
            seen_titles.append(bp["title"])

        # 2) Stage-2 采样 K 份分场剧本（强制 Off-Mode 零思考漂移）并过硬质检
        s2_prompt = build_stage2_prompt(cast_entry, bp["blueprint"], target_sec=target_sec)
        redlines = redlines_by_cast[cast_entry["castId"]]

        passing: list[tuple[float, str, dict[str, Any]]] = []
        failing: list[tuple[list[str], str]] = []

        for k in range(args.k_samples):
            temp = 0.65 if k == 0 else 0.75
            try:
                raw_script = openai_chat_request(
                    args.teacher_base_url,
                    args.teacher_api_key,
                    {
                        "model": args.lora_model_name,
                        "messages": [
                            {"role": "system", "content": STAGE2_LORA_SYSTEM_PROMPT},
                            {"role": "user", "content": s2_prompt},
                        ],
                        "max_tokens": 3200,
                        "temperature": temp,
                        "top_p": 0.88,
                        "chat_template_kwargs": {
                            "enable_thinking": False,
                            "reasoning_effort": "off",
                        },
                    },
                )
            except Exception as exc:  # noqa: BLE001
                print(f"  [warn] Stage-2 调用异常: {exc}", flush=True)
                continue

            issues, norm_script, stats = parse_and_lint_stage2_script(
                raw_script,
                cast_entry,
                redlines,
                ref_12grams,
                blueprint_text=bp["blueprint"],
                ref_dialogue_fingerprints=ref_dialogue_fingerprints,
            )
            if not issues:
                passing.append((stats["qualityScore"], norm_script, stats))
            elif len(norm_script) >= 400:
                failing.append((issues, norm_script))

        with write_lock:
            state["attempts"] += 1
            if not passing:
                state["lint_failures"] += 1
                if failing:
                    audit_row = {
                        "castId": cast_entry["castId"],
                        "title": bp["title"],
                        "issues": failing[0][0],
                    }
                    with rejected_log_path.open("a", encoding="utf-8") as rf:
                        rf.write(json.dumps(audit_row, ensure_ascii=False) + "\n")
                return

            if state["accepted"] >= args.target_accepted:
                return

            passing.sort(key=lambda x: x[0], reverse=True)
            best_score, best_script, best_stats = passing[0]
            sample_id = f"v7_distill_{state['accepted'] + 1:04d}_{hashlib.sha1(bp['title'].encode('utf-8')).hexdigest()[:6]}"
            sft_row = {
                "id": sample_id,
                "source": "v7_epoch4_teacher_offmode",
                "split": "train",
                "castId": cast_entry["castId"],
                "series": cast_entry["series"],
                "title": bp["title"],
                "situationSeed": situation,
                "stats": best_stats,
                "messages": [
                    {"role": "system", "content": STAGE2_LORA_SYSTEM_PROMPT},
                    {"role": "user", "content": s2_prompt},
                    {"role": "assistant", "content": best_script},
                ],
            }
            with accepted_path.open("a", encoding="utf-8") as af:
                af.write(json.dumps(sft_row, ensure_ascii=False) + "\n")
            state["accepted"] += 1

            # 若同蓝图存在违规负例（如 OOC / 密度超标 / 编造路人），顺手沉淀同 prompt DPO 偏好对
            if failing:
                rej_issues, rej_script = failing[0]
                dpo_row = {
                    "id": f"dpo_{sample_id}",
                    "castId": cast_entry["castId"],
                    "title": bp["title"],
                    "rejectedIssues": rej_issues,
                    "system": STAGE2_LORA_SYSTEM_PROMPT,
                    "prompt": s2_prompt,
                    "chosen": best_script,
                    "rejected": rej_script,
                }
                with dpo_path.open("a", encoding="utf-8") as df:
                    df.write(json.dumps(dpo_row, ensure_ascii=False) + "\n")
                state["dpo_pairs"] += 1

            elapsed = max(1.0, time.time() - t_start)
            rate = (state["accepted"] - existing_accepted) / (elapsed / 60.0)
            print(
                f"[Distill-Step02] accepted={state['accepted']}/{args.target_accepted} "
                f"(dpo={state['dpo_pairs']}, lint_rej={state['lint_failures']}, bp_rej={state['bp_failures']}) | "
                f"cast={cast_entry['castId']} | score={best_score} | {rate:.1f} ep/min | 《{bp['title']}》",
                flush=True,
            )

    job_counter = 0
    max_total_jobs = args.target_accepted * 5
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        while state["accepted"] < args.target_accepted and job_counter < max_total_jobs:
            remaining = args.target_accepted - state["accepted"]
            batch_n = min(max(args.concurrency * 2, 4), remaining * 2)
            futures = [pool.submit(run_one_job, job_counter + i) for i in range(batch_n)]
            job_counter += batch_n
            concurrent.futures.wait(futures)

    print(
        f"\n[Distill-Step02] 完成！共沉淀严筛过检 SFT 样本 {state['accepted']} 条 -> {accepted_path} "
        f"| 同蓝图 DPO 正负对 {state['dpo_pairs']} 条 -> {dpo_path}",
        flush=True,
    )


if __name__ == "__main__":
    main()
