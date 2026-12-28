"""搜索：复刻 src/searchMatch.js 的打分口径 + 拼音首字母。

U-Time 的搜索认三种输入（AGENTS.md 铁律十）：

1. 原文 —— 归一（小写 + 压空白）后 includes
2. 拼音首字母 —— wct / ct
3. 跳字简写 —— 首字母串的子序列（长度 >= 2）

拼音表的事实源是 le-time-management/src/pinyinInitial.js 里 PY_INITIAL_DATA
标记区。这里在运行时解析它，不把整张表复制进 Python 源码：那张表是生成物
（tools/gen-pinyin-initial.js），复制过来必然两边漂移。
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Iterable

# 打分常量，与 src/searchMatch.js 逐字一致
TITLE_EXACT = 1000
TITLE_PREFIX = 800
TITLE_ABBR_EXACT = 780
TITLE_ABBR_PREFIX = 740
TITLE_FULL_ABBR_PREFIX = 700
KEYWORD_ABBR_EXACT = 640
TITLE_CONTAINS = 600
SUB_CONTAINS = 350
KEYWORD_CONTAINS = 250

# 词段分隔符：空白 + 中英文标点。用 re.escape 拼字符类，避免手写转义出错。
_SEPARATORS = (
    " \t\r\n"
    + "\u3000\u00b7\u30fb"
    + ",.\uff0c\u3002\u3001;\uff1b:\uff1a!\uff01?\uff1f"
    + "/|\\\\"
    + "()\uff08\uff09[]\u3010\u3011{}<>\u300a\u300b"
    + "\u201c\u201d\u2018\u2019'\""
    + "+~\uff5e^*#@$%"
    + "\u2014\u2013-"
    + "_&"
)
SEGMENT_SPLIT = re.compile("[" + re.escape(_SEPARATORS) + "]+")

PY_BEGIN = "PY_INITIAL_DATA BEGIN"
PY_END = "PY_INITIAL_DATA END"
_PY_INDEX: dict[str, str] | None = None


def normalize(text: Any) -> str:
    return re.sub(r"\s+", " ", str(text if text is not None else "").strip()).lower()


def segments(text: Any) -> list[str]:
    return [s for s in SEGMENT_SPLIT.split(str(text if text is not None else "")) if s]


def find_pinyin_source(start: Path | None = None) -> Path | None:
    """从本文件往上找仓库里的 le-time-management/src/pinyinInitial.js。"""
    here = Path(start or __file__).resolve()
    for parent in [here] + list(here.parents):
        candidate = parent / "le-time-management" / "src" / "pinyinInitial.js"
        if candidate.is_file():
            return candidate
    return None


def load_pinyin_index(source: Path | None = None) -> dict[str, str]:
    """解析 PY_INITIAL_DATA 标记区，建「汉字 -> 首字母」。结果按 source 缓存。"""
    global _PY_INDEX
    if source is None and _PY_INDEX is not None:
        return _PY_INDEX
    index: dict[str, str] = {}
    target = source or find_pinyin_source()
    if target is not None and Path(target).is_file():
        try:
            text = Path(target).read_text(encoding="utf-8")
        except OSError:
            text = ""
        begin = text.find(PY_BEGIN)
        end = text.find(PY_END)
        if begin >= 0 and end > begin:
            for letter, chars in re.findall(r'([a-z])\s*:\s*"([^"]*)"', text[begin:end]):
                for ch in chars:
                    index.setdefault(ch, letter)
    if source is None:
        _PY_INDEX = index
    return index


def pinyin_initial(ch: str) -> str:
    if "a" <= ch <= "z" or "A" <= ch <= "Z":
        return ch.lower()
    return load_pinyin_index().get(ch, "")


def pinyin_initials(text: Any) -> str:
    out: list[str] = []
    index = load_pinyin_index()
    for ch in str(text if text is not None else ""):
        if "a" <= ch <= "z" or "A" <= ch <= "Z":
            out.append(ch.lower())
        elif "0" <= ch <= "9":
            out.append(ch)
        else:
            initial = index.get(ch)
            if initial:
                out.append(initial)
    return "".join(out)


def abbreviation_segments(text: Any) -> list[str]:
    seen: list[str] = []
    for seg in segments(text):
        abbr = pinyin_initials(seg)
        if abbr and abbr not in seen:
            seen.append(abbr)
    return seen


def is_subsequence(needle: str, haystack: str) -> bool:
    if not needle:
        return True
    it = iter(haystack)
    return all(ch in it for ch in needle)


def score_entry(entry: dict[str, Any], query: str) -> int:
    """entry = {title, sub?, keywords?}。判定顺序与 src/searchMatch.js 一致。"""
    q = normalize(query)
    if not q:
        return 0
    title = normalize(entry.get("title"))
    sub = normalize(entry.get("sub"))
    raw_keywords = entry.get("keywords") or []
    keywords = [normalize(k) for k in raw_keywords if k]
    title_abbrs = abbreviation_segments(entry.get("title"))
    title_full_abbr = pinyin_initials(entry.get("title"))
    kw_abbrs: list[str] = []
    for keyword in raw_keywords:
        kw_abbrs.extend(abbreviation_segments(keyword))

    if title == q:
        return TITLE_EXACT
    if title.startswith(q):
        return TITLE_PREFIX
    if q in title_abbrs:
        return TITLE_ABBR_EXACT
    if any(a.startswith(q) for a in title_abbrs):
        return TITLE_ABBR_PREFIX
    if title_full_abbr and title_full_abbr.startswith(q):
        return TITLE_FULL_ABBR_PREFIX
    if q in kw_abbrs:
        return KEYWORD_ABBR_EXACT
    if q in title:
        return TITLE_CONTAINS
    if q in sub:
        return SUB_CONTAINS
    if any(q in k for k in keywords):
        return KEYWORD_CONTAINS
    # 跳字简写：单字母只认包含（否则一个 a 捞走整页），>= 2 才认子序列
    if len(q) >= 2:
        if any(is_subsequence(q, a) for a in title_abbrs) or is_subsequence(q, title_full_abbr):
            return TITLE_ABBR_PREFIX
    return -1


def search(items: Iterable[dict[str, Any]], query: str, limit: int = 0) -> list[dict[str, Any]]:
    """items 每项需有 title，可选 sub / keywords；返回带 _score 的命中，按分数倒序。"""
    scored: list[dict[str, Any]] = []
    for item in items:
        score = score_entry(item, query)
        if score >= 0:
            hit = dict(item)
            hit["_score"] = score
            scored.append(hit)
    scored.sort(key=lambda i: (-int(i["_score"]), normalize(i.get("title"))))
    return scored[:limit] if limit and limit > 0 else scored


def task_entries(tasks: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """把任务映射成可搜索条目：标题 + 备注 + 标签 + 项目。"""
    out = []
    for task in tasks:
        tags = task.get("tags") if isinstance(task.get("tags"), list) else []
        out.append(
            {
                "kind": "task",
                "id": task.get("id"),
                "title": task.get("title") or "",
                "sub": task.get("note") or "",
                "keywords": [str(t) for t in tags] + [str(task.get("project") or "")],
                "raw": task,
            }
        )
    return out


def block_entries(blocks: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for block in blocks:
        out.append(
            {
                "kind": "block",
                "id": block.get("id"),
                "title": block.get("title") or "",
                "sub": "%s %s" % (block.get("date") or "", block.get("start") or ""),
                "keywords": [str(block.get("cat") or "")],
                "raw": block,
            }
        )
    return out
