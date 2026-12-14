import requests
import json
import os
import re

from config import LYRICS_CACHE_DIR as CACHE_DIR

LRCLIB_BASE = "https://lrclib.net/api"
LRC_PARSER_VERSION = 2


def get_lyrics(artist: str, title: str, video_id: str = None) -> dict:
    """Fetch synced lyrics from LRCLIB. If only plain lyrics found and video_id provided, use Whisper."""
    os.makedirs(CACHE_DIR, exist_ok=True)

    safe_key = re.sub(r'[^\w]', '_', f"{artist}_{title}").lower()
    cache_file = os.path.join(CACHE_DIR, f"{safe_key}.json")

    cached = None
    if os.path.exists(cache_file):
        try:
            with open(cache_file, "r", encoding="utf-8") as f:
                cached = json.load(f)
            # Devolver directo solo si está cacheado con el parser corregido de centésimas
            if cached.get("synced") and cached.get("lrc_version") == LRC_PARSER_VERSION:
                return cached
        except Exception:
            cached = None

    result = _fetch_from_lrclib(artist, title)

    if result and result.get("synced"):
        # Tiene letra sincronizada - guardar y devolver
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        return result

    # Si no hubo conexión pero existía caché previo sincronizado, corregir fallback
    if not result and cached and cached.get("synced"):
        return cached

    if result and result.get("found") and not result.get("synced") and video_id:
        # Tiene letra plana - intentar con Whisper para obtener sync
        whisper_cache = os.path.join(CACHE_DIR, f"whisper_{video_id}.json")
        if os.path.exists(whisper_cache):
            with open(whisper_cache, "r", encoding="utf-8") as f:
                whisper_result = json.load(f)
            if whisper_result.get("lines"):
                return whisper_result
        # No hay caché de Whisper - devolver letra plana por ahora
        # El frontend puede triggear Whisper manualmente
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        return result

    if result:
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        return result

    return {
        "found": False,
        "artist": artist,
        "title": title,
        "synced": False,
        "lines": [],
        "plain_text": "No lyrics found."
    }


def _fetch_from_lrclib(artist: str, title: str) -> dict | None:
    try:
        params = {"artist_name": artist, "track_name": title}
        resp = requests.get(f"{LRCLIB_BASE}/get", params=params, timeout=10)
        if resp.status_code == 200:
            return _parse_lrclib_response(resp.json())

        search_params = {"q": f"{artist} {title}"}
        resp2 = requests.get(f"{LRCLIB_BASE}/search", params=search_params, timeout=10)
        if resp2.status_code == 200:
            results = resp2.json()
            if results and len(results) > 0:
                return _parse_lrclib_response(results[0])
    except Exception as e:
        print(f"LRCLIB error: {e}")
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
    timestamp_re = re.compile(r'\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]')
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
                "text": text
            })
    lines.sort(key=lambda item: item["time"])
    return lines