import json
import os
import re
import unicodedata
import requests

from config import LYRICS_CACHE_DIR as CACHE_DIR

LRCLIB_BASE = "https://lrclib.net/api"
LRC_PARSER_VERSION = 2

_NOISE_BRACKET_RE = re.compile(
    r"[\(\[\{]\s*(?:"
    r"official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?\s*video|visualizer)|"
    r"video\s*oficial|audio\s*oficial|clip\s*oficial|videoclip(?:\s*oficial)?|"
    r"letra(?:\s*/\s*lyrics)?|lyrics?(?:\s*video)?|con\s*letra|sub\s*español|"
    r"visualizer|visualiser|hd|4k|hq|explicit|clean|audio|video|mv|m/v|"
    r"prod\.?\s*[^)\]}]+|dir\.?\s*[^)\]}]+"
    r")\s*[\)\]\}]",
    re.IGNORECASE,
)
_FEAT_PAREN_RE = re.compile(r"[\(\[\{]\s*(?:ft\.?|feat\.?|featuring)\s+[^)\]}]+[\)\]\}]", re.IGNORECASE)
_FEAT_INLINE_RE = re.compile(r"\s+(?:ft\.?|feat\.?|featuring)\s+.+$", re.IGNORECASE)
_TOPIC_RE = re.compile(r"\s*-\s*topic\s*$", re.IGNORECASE)


def _strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def _clean_text(text: str) -> str:
    if not text:
        return ""
    s = _TOPIC_RE.sub("", text)
    s = _NOISE_BRACKET_RE.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    s = s.strip(" -–—|*•")
    return s


def _strip_feat(text: str) -> str:
    if not text:
        return ""
    s = _FEAT_PAREN_RE.sub(" ", text)
    s = _FEAT_INLINE_RE.sub("", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s.strip(" -–—|*•")


def _tokenize(text: str) -> set:
    normalized = _strip_accents(text).lower()
    return set(re.findall(r"[a-z0-9]+", normalized))


def _token_overlap(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    return inter / max(len(a), len(b))


def _score_candidate(item: dict, artist: str, title: str, duration: float = None) -> float:
    synced = bool(item.get("syncedLyrics"))
    plain = bool(item.get("plainLyrics"))
    if not synced and not plain:
        return -100.0

    cand_artist = _tokenize(item.get("artistName", ""))
    cand_title = _tokenize(item.get("trackName", ""))
    target_artist = _tokenize(_strip_feat(artist))
    target_title = _tokenize(_strip_feat(title))

    # Normal match + inverted match (common in YouTube "Title - Artist" uploads)
    normal_score = _token_overlap(cand_title, target_title) * 55.0 + _token_overlap(cand_artist, target_artist) * 40.0
    swapped_score = _token_overlap(cand_title, target_artist) * 50.0 + _token_overlap(cand_artist, target_title) * 35.0
    combined_target = target_artist | target_title
    combined_cand = cand_artist | cand_title
    combined_score = _token_overlap(combined_cand, combined_target) * 30.0

    relevance = max(normal_score, swapped_score) + combined_score
    if relevance < 20.0:
        return -50.0

    score = relevance + (100.0 if synced else 20.0)

    cand_duration = item.get("duration")
    if duration and cand_duration:
        try:
            diff = abs(float(duration) - float(cand_duration))
            if diff <= 3:
                score += 35.0
            elif diff <= 8:
                score += 22.0
            elif diff <= 15:
                score += 10.0
            elif diff > 45:
                score -= 25.0
        except (TypeError, ValueError):
            pass

    return score


def get_lyrics(artist: str, title: str, video_id: str = None, duration: float = None) -> dict:
    """Fetch synced lyrics from LRCLIB with smart YouTube cleanup and duration scoring."""
    os.makedirs(CACHE_DIR, exist_ok=True)

    clean_artist = _clean_text(artist)
    clean_title = _clean_text(title)

    safe_key = re.sub(r"[^\w]", "_", f"{clean_artist or artist}_{clean_title or title}").lower()
    cache_file = os.path.join(CACHE_DIR, f"{safe_key}.json")

    cached = None
    if os.path.exists(cache_file):
        try:
            with open(cache_file, "r", encoding="utf-8") as f:
                cached = json.load(f)
            if cached.get("synced") and cached.get("lrc_version") == LRC_PARSER_VERSION:
                return cached
        except Exception:
            cached = None

    result = _fetch_from_lrclib(clean_artist or artist, clean_title or title, duration=duration)

    if result and result.get("synced"):
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        return result

    if not result and cached and cached.get("synced"):
        return cached

    # If Whisper cache already exists for this video_id, prefer synced Whisper over plain/missing
    if video_id:
        whisper_cache = os.path.join(CACHE_DIR, f"whisper_{video_id}.json")
        if os.path.exists(whisper_cache):
            try:
                with open(whisper_cache, "r", encoding="utf-8") as f:
                    whisper_result = json.load(f)
                if whisper_result.get("lines"):
                    return whisper_result
            except Exception:
                pass

    if result:
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        return result

    return {
        "found": False,
        "artist": clean_artist or artist,
        "title": clean_title or title,
        "synced": False,
        "lines": [],
        "plain_text": "No lyrics found.",
    }


def _fetch_from_lrclib(artist: str, title: str, duration: float = None) -> dict | None:
    candidates = {}

    def add_candidate(item: dict):
        if not isinstance(item, dict):
            return
        if not item.get("syncedLyrics") and not item.get("plainLyrics"):
            return
        cid = item.get("id") or f"{item.get('artistName')}|{item.get('trackName')}|{item.get('duration')}"
        candidates[cid] = item

    def query_get(a: str, t: str) -> dict | None:
        if not a or not t:
            return None
        try:
            resp = requests.get(
                f"{LRCLIB_BASE}/get",
                params={"artist_name": a, "track_name": t},
                timeout=8,
            )
            if resp.status_code == 200:
                data = resp.json()
                add_candidate(data)
                return data
        except Exception as e:
            print(f"[LRCLIB] /get error: {e}")
        return None

    def query_search(q: str):
        q = (q or "").strip()
        if len(q) < 2:
            return
        try:
            resp = requests.get(
                f"{LRCLIB_BASE}/search",
                params={"q": q},
                timeout=8,
            )
            if resp.status_code == 200:
                for item in resp.json() or []:
                    add_candidate(item)
        except Exception as e:
            print(f"[LRCLIB] /search error: {e}")

    core_artist = _strip_feat(artist)
    core_title = _strip_feat(title)

    # 1. Direct exact lookup (normal order)
    direct = query_get(core_artist, core_title)
    if direct and direct.get("syncedLyrics"):
        if not duration or not direct.get("duration") or abs(float(duration) - float(direct["duration"])) <= 12:
            return _parse_lrclib_response(direct)

    # 2. Direct exact lookup (swapped order for "Song - Artist" YouTube titles)
    if core_artist and core_title and core_artist.lower() != core_title.lower():
        swapped = query_get(core_title, core_artist)
        if swapped and swapped.get("syncedLyrics"):
            if not duration or not swapped.get("duration") or abs(float(duration) - float(swapped["duration"])) <= 12:
                return _parse_lrclib_response(swapped)

    # 3. Search combined query
    query_search(f"{core_artist} {core_title}")

    # 4. Fallback search with core title only if no synced match yet
    has_synced = any(item.get("syncedLyrics") for item in candidates.values())
    if not has_synced and core_title and len(core_title) >= 3 and core_artist:
        query_search(core_title)

    if not candidates:
        return None

    best_item = None
    best_score = -1e9
    for item in candidates.values():
        score = _score_candidate(item, artist, title, duration=duration)
        if score > best_score:
            best_score = score
            best_item = item

    if best_item and best_score > 0:
        return _parse_lrclib_response(best_item)

    return None


def _parse_lrclib_response(data: dict) -> dict:
    synced_lyrics = data.get("syncedLyrics") or ""
    plain_lyrics = data.get("plainLyrics") or ""

    lines = []
    synced = False

    if synced_lyrics:
        synced = True
        lines = _parse_lrc(synced_lyrics)
    elif plain_lyrics:
        for line in plain_lyrics.split("\n"):
            lines.append({"time": None, "text": line})

    return {
        "found": True,
        "artist": data.get("artistName", ""),
        "title": data.get("trackName", ""),
        "album": data.get("albumName", ""),
        "duration": data.get("duration", 0),
        "synced": synced,
        "lrc_version": LRC_PARSER_VERSION,
        "lines": lines,
        "plain_text": plain_lyrics,
    }


def _parse_lrc(lrc_text: str) -> list:
    lines = []
    timestamp_re = re.compile(r"\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]")
    for raw_line in lrc_text.split("\n"):
        stripped = raw_line.strip()
        if not stripped:
            continue
        matches = list(timestamp_re.finditer(stripped))
        if not matches:
            continue
        text = timestamp_re.sub("", stripped).strip()
        for match in matches:
            mins = int(match.group(1))
            secs = int(match.group(2))
            frac = match.group(3) or "0"
            if len(frac) == 1:
                ms = int(frac) * 100
            elif len(frac) == 2:
                ms = int(frac) * 10
            else:
                ms = int(frac[:3])
            time_ms = (mins * 60 + secs) * 1000 + ms
            lines.append({
                "time": time_ms,
                "time_str": f"{mins}:{secs:02d}",
                "text": text,
            })
    lines.sort(key=lambda item: item["time"])
    return lines
