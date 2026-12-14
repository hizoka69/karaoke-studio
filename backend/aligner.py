"""Forced alignment of plain (unsynced) official lyrics to Whisper word timestamps.

Uses Spanish/English phonetic normalization + dynamic programming sequence alignment
so official LRCLIB lyrics receive accurate line & word-level karaoke timestamps even
when ASR mishears slang, names, or vocal ad-libs.
"""
from difflib import SequenceMatcher
import re
import unicodedata

_SECTION_TAG_RE = re.compile(
    r"^\s*[\[\(]\s*(?:intro|outro|verso|verse|coro|chorus|pre-?coro|pre-?chorus|"
    r"puente|bridge|estribillo|interludio|instrumental|hook|refrain|part|parte|"
    r"solo|break|post-?coro|post-?chorus)[^\]\)]*[\]\)]\s*$",
    re.IGNORECASE,
)


def _strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def normalize_phonetic(word: str) -> str:
    """Normalize a word for robust lyrics-to-ASR phonetic comparison (ES/EN friendly)."""
    s = _strip_accents(word).lower()
    s = re.sub(r"[^a-z0-9]", "", s)
    if not s:
        return ""
    # Common Spanish phonetic equivalences & urban contractions
    s = s.replace("qu", "k").replace("ll", "y").replace("v", "b")
    s = s.replace("z", "s").replace("ce", "se").replace("ci", "si")
    s = s.replace("h", "")
    # Collapse repeated letters (e.g., "yeeeah" -> "yeah")
    s = re.sub(r"(.)\1+", r"\1", s)
    return s


def _word_similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    # Handle truncated endings common in singing (e.g. "mira" vs "mirada", "to" vs "todo")
    shorter, longer = (a, b) if len(a) <= len(b) else (b, a)
    if len(shorter) >= 2 and longer.startswith(shorter):
        return max(0.72, len(shorter) / len(longer))
    return SequenceMatcher(None, a, b).ratio()


def _parse_plain_lyrics_lines(plain_text: str) -> list:
    """Split official plain lyrics into clean display lines and word entries."""
    parsed_lines = []
    for raw_line in (plain_text or "").splitlines():
        text = raw_line.strip()
        if not text:
            continue
        if _SECTION_TAG_RE.match(text):
            continue
        raw_words = [tok for tok in text.split() if tok.strip()]
        if not raw_words:
            continue
        parsed_lines.append({"text": text, "raw_words": raw_words})
    return parsed_lines


def _dp_align(official_norms: list, asr_norms: list) -> dict:
    """Align official token indices to ASR token indices using banded Needleman-Wunsch DP."""
    n = len(official_norms)
    m = len(asr_norms)
    if n == 0 or m == 0:
        return {}

    # Banded search keeps runtime fast (<50ms) even for long 800-word rap tracks
    ratio = m / max(1, n)
    band = max(45, int(max(n, m) * 0.25))

    gap_official = -0.35  # official word skipped (ASR missed it)
    gap_asr = -0.25       # ASR word skipped (extra ad-lib / hallucination)

    NEG_INF = -1e9
    # Store sparse rows as dicts or compact arrays within band
    dp = [{} for _ in range(n + 1)]
    back = [{} for _ in range(n + 1)]

    dp[0][0] = 0.0
    for j in range(1, min(m, band) + 1):
        dp[0][j] = j * gap_asr
        back[0][j] = 2  # left (skip ASR)

    for i in range(1, n + 1):
        center = int(round(i * ratio))
        j_start = max(0, center - band)
        j_end = min(m, center + band)
        o_norm = official_norms[i - 1]
        prev_row = dp[i - 1]
        cur_row = dp[i]
        cur_back = back[i]

        if j_start == 0 and 0 in prev_row:
            cur_row[0] = prev_row[0] + gap_official
            cur_back[0] = 1  # up (skip official)

        for j in range(max(1, j_start), j_end + 1):
            best = NEG_INF
            move = 0

            # Diagonal match/mismatch
            if (j - 1) in prev_row:
                sim = _word_similarity(o_norm, asr_norms[j - 1])
                sub_score = (sim * 2.0 - 0.65) if sim >= 0.45 else -0.85
                cand = prev_row[j - 1] + sub_score
                if cand > best:
                    best = cand
                    move = 3  # diag

            # Skip official word
            if j in prev_row:
                cand = prev_row[j] + gap_official
                if cand > best:
                    best = cand
                    move = 1

            # Skip ASR word
            if (j - 1) in cur_row:
                cand = cur_row[j - 1] + gap_asr
                if cand > best:
                    best = cand
                    move = 2

            if move:
                cur_row[j] = best
                cur_back[j] = move

    # Backtrack from best ending column in final row (semi-global friendly)
    last_row = dp[n]
    if not last_row:
        return {}
    best_j = max(last_row.keys(), key=lambda col: last_row[col])

    matches = {}
    i, j = n, best_j
    while i > 0 and j > 0:
        move = back[i].get(j, 0)
        if move == 3:
            sim = _word_similarity(official_norms[i - 1], asr_norms[j - 1])
            if sim >= 0.52:
                matches[i - 1] = j - 1
            i -= 1
            j -= 1
        elif move == 1:
            i -= 1
        elif move == 2:
            j -= 1
        else:
            break

    return matches


def _format_time(seconds: float) -> str:
    s_total = max(0, int(seconds))
    return f"{s_total // 60}:{s_total % 60:02d}"


def align_plain_lyrics_to_words(plain_text: str, asr_words: list) -> dict | None:
    """Align plain official lyrics onto Whisper word timestamps.

    Returns dict with `lines`, `matched_ratio`, `anchored_words`, `total_words`
    or None if alignment confidence is too low.
    """
    parsed_lines = _parse_plain_lyrics_lines(plain_text)
    if not parsed_lines or not asr_words:
        return None

    clean_asr = []
    for w in asr_words:
        norm = normalize_phonetic(w.get("word", ""))
        if not norm:
            continue
        start = int(w.get("start", 0))
        end = max(start + 40, int(w.get("end", start + 150)))
        clean_asr.append({"start": start, "end": end, "norm": norm, "word": w.get("word", "")})

    if not clean_asr:
        return None

    flat_official = []
    for line_idx, line in enumerate(parsed_lines):
        for word_idx, raw_word in enumerate(line["raw_words"]):
            flat_official.append({
                "line_idx": line_idx,
                "word_idx": word_idx,
                "raw": raw_word,
                "norm": normalize_phonetic(raw_word),
            })

    total_words = len(flat_official)
    if total_words == 0:
        return None

    official_norms = [w["norm"] for w in flat_official]
    asr_norms = [w["norm"] for w in clean_asr]

    matches = _dp_align(official_norms, asr_norms)
    anchored_indices = sorted(matches.keys())
    matched_ratio = len(anchored_indices) / total_words

    # Require reasonable confidence so mismatched lyrics fall back safely to Whisper
    if len(anchored_indices) < 3 or matched_ratio < 0.18:
        return None

    # Estimate typical word duration (ms) from ASR for safe edge extrapolation
    asr_durs = [max(80, min(900, w["end"] - w["start"])) for w in clean_asr]
    asr_durs.sort()
    median_word_ms = asr_durs[len(asr_durs) // 2] if asr_durs else 280

    # Assign timestamps to every official word via anchors + char-weighted interpolation
    word_times = [None] * total_words
    for o_idx in anchored_indices:
        a = clean_asr[matches[o_idx]]
        word_times[o_idx] = (a["start"], a["end"])

    # Fill gaps between consecutive anchors
    for k in range(len(anchored_indices) - 1):
        left_i = anchored_indices[k]
        right_i = anchored_indices[k + 1]
        if right_i - left_i <= 1:
            continue
        t_start = word_times[left_i][1]
        t_end = max(t_start, word_times[right_i][0])
        span = max(0, t_end - t_start)

        gap_indices = list(range(left_i + 1, right_i))
        weights = [max(2, len(flat_official[idx]["norm"]) or len(flat_official[idx]["raw"])) for idx in gap_indices]
        total_w = sum(weights) or len(gap_indices)

        cursor = float(t_start)
        for idx, weight in zip(gap_indices, weights):
            dur = (span * weight) / total_w
            w_start = int(round(cursor))
            w_end = int(round(cursor + max(dur, 40)))
            word_times[idx] = (w_start, min(w_end, max(t_end, w_start + 40)))
            cursor += dur

    # Fill leading words before first anchor
    first_i = anchored_indices[0]
    if first_i > 0:
        first_start = word_times[first_i][0]
        step = min(median_word_ms, max(120, first_start // max(1, first_i))) if first_start > 0 else 180
        for idx in range(first_i - 1, -1, -1):
            w_end = max(0, word_times[idx + 1][0])
            w_start = max(0, w_end - step)
            word_times[idx] = (w_start, max(w_start + 40, w_end))

    # Fill trailing words after last anchor
    last_i = anchored_indices[-1]
    if last_i < total_words - 1:
        max_audio_end = clean_asr[-1]["end"]
        remaining = (total_words - 1) - last_i
        avail = max(0, max_audio_end - word_times[last_i][1])
        step = min(median_word_ms, avail // remaining) if avail > remaining * 80 else median_word_ms
        step = max(140, min(420, int(step)))
        for idx in range(last_i + 1, total_words):
            w_start = word_times[idx - 1][1]
            w_end = w_start + step
            word_times[idx] = (w_start, w_end)

    # Enforce strict monotonic non-decreasing starts and rebuild lines
    last_start = 0
    lines_words = [[] for _ in parsed_lines]
    for idx, item in enumerate(flat_official):
        st, en = word_times[idx]
        if st < last_start:
            st = last_start
        if en < st + 30:
            en = st + 30
        last_start = st
        lines_words[item["line_idx"]].append({
            "start": st,
            "end": en,
            "word": item["raw"],
        })

    aligned_lines = []
    for line, words in zip(parsed_lines, lines_words):
        if not words:
            continue
        start_ms = words[0]["start"]
        end_ms = words[-1]["end"]
        aligned_lines.append({
            "time": start_ms,
            "end": end_ms,
            "time_str": _format_time(start_ms / 1000.0),
            "text": line["text"],
            "words": words,
        })

    return {
        "lines": aligned_lines,
        "matched_ratio": round(matched_ratio, 3),
        "anchored_words": len(anchored_indices),
        "total_words": total_words,
    }
