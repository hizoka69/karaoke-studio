from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import time
import unicodedata
from urllib.parse import urlparse
import yt_dlp

from config import (
    AUDIO_CACHE_DIR as CACHE_DIR,
    CACHE_BASE,
    ensure_ffmpeg_in_path,
    get_ffmpeg_path,
)

TRENDING_CHARTS = {
    "cl": {"label": "Chile", "playlist_id": "PL4fGSI1pDJn777t00zYu_BKjXHUdhkXH9"},
    "mx": {"label": "México", "playlist_id": "PL4fGSI1pDJn6fko1AmNa_pdGPZr5ROFvd"},
    "ar": {"label": "Argentina", "playlist_id": "PL4fGSI1pDJn4Kd7YEG9LbUqvt64PLs9Fo"},
    "us": {"label": "EE. UU.", "playlist_id": "PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI"},
    "global": {"label": "Global", "playlist_id": "PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i"},
}
_TRENDING_TTL_SECONDS = 6 * 3600
_TRENDING_MEM_CACHE = {}

_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
}
_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_CHANNEL_TAB_SUFFIX_RE = re.compile(
    r"/(videos|releases|featured|shorts|playlists|streams|live|community|about)/?$",
    re.IGNORECASE,
)


def _is_youtube_url(url: str) -> bool:
    if not url or not isinstance(url, str):
        return False
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False
    return parsed.scheme in ("https", "http") and (parsed.netloc or "").lower() in _YOUTUBE_HOSTS


def _normalize_thumb_url(url) -> str:
    if not url or not isinstance(url, str):
        return ""
    cleaned = url.strip()
    if cleaned.startswith("//"):
        return f"https:{cleaned}"
    return cleaned


def _pick_thumbnail(entry: dict, video_id: str | None = None) -> str:
    thumbs = entry.get("thumbnails")
    if isinstance(thumbs, list) and thumbs:
        for item in reversed(thumbs):
            if isinstance(item, dict) and item.get("url"):
                return _normalize_thumb_url(item["url"])
    direct = _normalize_thumb_url(entry.get("thumbnail"))
    if direct:
        return direct
    if video_id and _is_valid_video_id(video_id):
        return f"https://img.youtube.com/vi/{video_id}/mqdefault.jpg"
    return ""


def _is_valid_video_id(vid) -> bool:
    return isinstance(vid, str) and bool(_VIDEO_ID_RE.match(vid)) and not vid.startswith("UC")


def _is_channel_entry(entry: dict) -> bool:
    ie_key = (entry.get("ie_key") or "").lower()
    entry_id = str(entry.get("id") or "")
    url = str(entry.get("url") or entry.get("webpage_url") or "")
    if ie_key == "youtubetab":
        return True
    if entry.get("duration") is None:
        if entry_id.startswith("UC") and len(entry_id) >= 20:
            return True
        if "/channel/" in url or "/@" in url or "/c/" in url or "/user/" in url:
            return True
    return False


def _clean_artist_name(raw: str) -> str:
    if not raw:
        return ""
    cleaned = re.sub(r"\s*-\s*(Videos|Releases|Home|Featured|Shorts|Topic)$", "", raw.strip(), flags=re.IGNORECASE)
    return cleaned.strip()


def _normalize_match_text(text: str) -> str:
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFD", text.lower())
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    cleaned = re.sub(r"[^a-z0-9\s]", " ", stripped)
    return re.sub(r"\s+", " ", cleaned).strip()


def _infer_artist_from_results(query: str, results: list[dict]) -> list[dict]:
    """When YouTube omits a channel card in ytsearch, infer the primary artist channel from matching songs."""
    q_norm = _normalize_match_text(query)
    if len(q_norm) < 2 or not results:
        return []

    buckets = {}
    for song in results:
        ch_url = song.get("channel_url") or ""
        ch_name = _clean_artist_name(song.get("channel") or "")
        ch_id = song.get("channel_id") or ""
        if not ch_url or not ch_name or not _is_youtube_url(ch_url):
            continue
        key = ch_id or ch_url
        if key not in buckets:
            buckets[key] = {
                "channel_id": ch_id,
                "name": ch_name,
                "channel_url": ch_url,
                "count": 0,
            }
        buckets[key]["count"] += 1

    best = None
    best_score = 0
    for cand in buckets.values():
        ch_norm = _normalize_match_text(cand["name"])
        ch_core = re.sub(r"\b(official|oficial|vevo|music|tv)\b", "", ch_norm).strip()
        ch_core = re.sub(r"\s+", " ", ch_core)
        if len(ch_core) < 2:
            continue

        score = 0
        if ch_core == q_norm or ch_norm == q_norm:
            score = 100 + cand["count"] * 3
        elif (
            len(ch_core) >= 3
            and (
                re.search(rf"\b{re.escape(ch_core)}\b", q_norm)
                or (len(q_norm) >= 3 and re.search(rf"\b{re.escape(q_norm)}\b", ch_core))
            )
            and cand["count"] >= 2
        ):
            score = 60 + cand["count"] * 2

        if score > best_score:
            best_score = score
            best = cand

    if not best:
        return []

    return [{
        "channel_id": best["channel_id"],
        "name": best["name"],
        "handle": "",
        "channel_url": best["channel_url"],
        "thumbnail": "",
        "subscribers": None,
        "subscribers_str": "",
    }]


def format_followers(count) -> str:
    if not count or not isinstance(count, (int, float)) or count <= 0:
        return ""
    if count >= 1_000_000:
        val = f"{count / 1_000_000:.1f}".rstrip("0").rstrip(".")
        return f"{val}M"
    if count >= 100_000:
        return f"{int(round(count / 1_000))}K"
    if count >= 1_000:
        val = f"{count / 1_000:.1f}".rstrip("0").rstrip(".")
        return f"{val}K"
    return str(int(count))


def _build_song_item(entry: dict, fallback_channel: str = "", fallback_channel_url: str = "") -> dict | None:
    vid = entry.get("id") or ""
    if not _is_valid_video_id(vid):
        return None
    if (entry.get("ie_key") or "").lower() == "youtubeplaylist":
        return None

    duration = entry.get("duration") or 0
    if not duration or duration < 20 or duration > 900:
        return None

    raw_channel = entry.get("channel") or entry.get("uploader") or fallback_channel or ""
    channel = re.sub(r"\s*-\s*Topic$", "", raw_channel.strip(), flags=re.IGNORECASE)
    channel_id = entry.get("channel_id") or ""
    channel_url = (
        entry.get("channel_url")
        or (f"https://www.youtube.com/channel/{channel_id}" if channel_id else "")
        or fallback_channel_url
    )

    return {
        "video_id": vid,
        "title": (entry.get("title") or "").strip(),
        "channel": channel,
        "channel_id": channel_id,
        "channel_url": channel_url,
        "duration": duration,
        "duration_str": format_duration(duration),
        "view_count": entry.get("view_count") or 0,
        "thumbnail": _pick_thumbnail(entry, vid),
        "url": f"https://www.youtube.com/watch?v={vid}",
    }


def search_songs(query: str, max_results: int = 16) -> dict:
    """Search YouTube for artists and songs, separating channel profiles from playable tracks."""
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "default_search": "ytsearch",
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        search_query = f"ytsearch{max_results}:{query}"
        info = ydl.extract_info(search_query, download=False)

        artists = []
        seen_artists = set()
        results = []
        seen_videos = set()

        if info and "entries" in info:
            for entry in info["entries"]:
                if not entry:
                    continue

                if _is_channel_entry(entry):
                    channel_id = str(entry.get("channel_id") or entry.get("id") or "")
                    channel_url = str(
                        entry.get("channel_url")
                        or entry.get("url")
                        or (f"https://www.youtube.com/channel/{channel_id}" if channel_id else "")
                    )
                    dedup_key = channel_id or channel_url
                    if dedup_key and dedup_key not in seen_artists and len(artists) < 3 and _is_youtube_url(channel_url):
                        seen_artists.add(dedup_key)
                        subs = entry.get("channel_follower_count")
                        artists.append({
                            "channel_id": channel_id,
                            "name": _clean_artist_name(entry.get("title") or entry.get("channel") or entry.get("uploader") or ""),
                            "handle": entry.get("uploader_id") or "",
                            "channel_url": channel_url,
                            "thumbnail": _pick_thumbnail(entry, video_id=None),
                            "subscribers": subs,
                            "subscribers_str": format_followers(subs),
                        })
                    continue

                song = _build_song_item(entry)
                if not song:
                    continue
                if song["duration"] < 30:
                    continue
                if song["video_id"] in seen_videos:
                    continue
                seen_videos.add(song["video_id"])
                results.append(song)

        if not artists:
            artists = _infer_artist_from_results(query, results)

        return {"artists": artists, "results": results}


def _extract_flat_playlist(url: str, max_items: int) -> dict | None:
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": "in_playlist",
        "playlistend": max_items,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        return ydl.extract_info(url, download=False)


def get_artist_catalog(channel_url: str, artist_name: str = "", max_videos: int = 48, max_releases: int = 24) -> dict:
    """Fetch an artist's YouTube videos and official releases (albums/singles)."""
    if not _is_youtube_url(channel_url):
        raise ValueError("URL de canal de YouTube invalida")

    base_url = _CHANNEL_TAB_SUFFIX_RE.sub("", channel_url.strip().rstrip("/"))
    videos_url = f"{base_url}/videos"
    releases_url = f"{base_url}/releases"

    def _fetch_videos():
        try:
            data = _extract_flat_playlist(videos_url, max_videos)
            if data and data.get("entries"):
                return data
        except Exception:
            pass
        try:
            return _extract_flat_playlist(base_url, max_videos)
        except Exception:
            return None

    def _fetch_releases():
        try:
            return _extract_flat_playlist(releases_url, max_releases)
        except Exception:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_videos = pool.submit(_fetch_videos)
        fut_releases = pool.submit(_fetch_releases)
        videos_info = fut_videos.result()
        releases_info = fut_releases.result()

    meta_source = videos_info or releases_info or {}
    resolved_name = _clean_artist_name(
        meta_source.get("channel")
        or meta_source.get("uploader")
        or meta_source.get("title")
        or artist_name
    ) or artist_name
    avatar = _pick_thumbnail(meta_source, video_id=None)
    handle = meta_source.get("uploader_id") or ""
    subs = meta_source.get("channel_follower_count")

    songs = []
    seen_videos = set()
    if videos_info and videos_info.get("entries"):
        for entry in videos_info["entries"]:
            if not entry:
                continue
            song = _build_song_item(entry, fallback_channel=resolved_name, fallback_channel_url=base_url)
            if not song or song["duration"] < 30:
                continue
            if song["video_id"] in seen_videos:
                continue
            seen_videos.add(song["video_id"])
            songs.append(song)

    releases = []
    seen_releases = set()
    if releases_info and releases_info.get("entries"):
        for entry in releases_info["entries"]:
            if not entry:
                continue
            pl_id = str(entry.get("id") or "")
            pl_url = str(
                entry.get("url")
                or (f"https://www.youtube.com/playlist?list={pl_id}" if pl_id else "")
            )
            title = (entry.get("title") or "").strip()
            if not pl_url or not title or not _is_youtube_url(pl_url):
                continue
            dedup_key = pl_id or pl_url
            if dedup_key in seen_releases:
                continue
            seen_releases.add(dedup_key)
            releases.append({
                "playlist_id": pl_id,
                "title": title,
                "url": pl_url,
                "thumbnail": _pick_thumbnail(entry, video_id=None),
            })

    return {
        "artist": {
            "name": resolved_name,
            "handle": handle,
            "channel_url": base_url,
            "thumbnail": avatar,
            "subscribers": subs,
            "subscribers_str": format_followers(subs),
        },
        "songs": songs,
        "releases": releases,
    }


def get_album_tracks(playlist_url: str, artist_name: str = "", max_tracks: int = 60) -> dict:
    """Fetch playable tracks inside an artist's album or single playlist."""
    if not _is_youtube_url(playlist_url):
        raise ValueError("URL de album de YouTube invalida")

    info = _extract_flat_playlist(playlist_url.strip(), max_tracks)
    if not info:
        return {"title": "", "thumbnail": "", "songs": []}

    raw_title = (info.get("title") or "").strip()
    album_title = re.sub(r"^Album\s*-\s*", "", raw_title, flags=re.IGNORECASE).strip()

    songs = []
    seen_videos = set()
    for entry in info.get("entries") or []:
        if not entry:
            continue
        song = _build_song_item(entry, fallback_channel=artist_name)
        if not song:
            continue
        if song["video_id"] in seen_videos:
            continue
        seen_videos.add(song["video_id"])
        songs.append(song)

    cover = _pick_thumbnail(info, video_id=None) or (songs[0]["thumbnail"] if songs else "")
    return {
        "title": album_title,
        "thumbnail": cover,
        "songs": songs,
    }


def get_trending_songs(region: str = "cl", limit: int = 16, force: bool = False) -> dict:
    """Fetch current charting songs from official YouTube Music Charts with 6h local cache."""
    region_key = (region or "cl").strip().lower()
    if region_key not in TRENDING_CHARTS:
        region_key = "cl"
    limit = max(4, min(int(limit or 16), 30))

    now = time.time()
    mem_hit = _TRENDING_MEM_CACHE.get(region_key)
    if not force and mem_hit and (now - mem_hit["fetched_at"]) < _TRENDING_TTL_SECONDS:
        return {**mem_hit["data"], "songs": mem_hit["data"]["songs"][:limit], "cached": True}

    cache_file = os.path.join(CACHE_BASE, f"trending_{region_key}.json")
    stale_disk = None
    if os.path.exists(cache_file):
        try:
            with open(cache_file, "r", encoding="utf-8") as fh:
                disk_payload = json.load(fh)
            fetched_at = float(disk_payload.get("fetched_at", 0))
            if disk_payload.get("songs"):
                stale_disk = disk_payload
                if not force and (now - fetched_at) < _TRENDING_TTL_SECONDS:
                    _TRENDING_MEM_CACHE[region_key] = {"fetched_at": fetched_at, "data": disk_payload}
                    return {**disk_payload, "songs": disk_payload["songs"][:limit], "cached": True}
        except Exception:
            pass

    chart = TRENDING_CHARTS[region_key]
    playlist_url = f"https://www.youtube.com/playlist?list={chart['playlist_id']}"

    try:
        info = _extract_flat_playlist(playlist_url, max_items=max(limit + 10, 28))
        songs = []
        seen_videos = set()
        for entry in (info or {}).get("entries") or []:
            if not entry:
                continue
            song = _build_song_item(entry)
            if not song or song["duration"] < 30 or song["duration"] > 600:
                continue
            if song["video_id"] in seen_videos:
                continue
            seen_videos.add(song["video_id"])
            song["rank"] = len(songs) + 1
            songs.append(song)
            if len(songs) >= 24:
                break

        payload = {
            "region": region_key,
            "label": chart["label"],
            "chart_title": (info or {}).get("title") or f"Top Songs {chart['label']}",
            "fetched_at": now,
            "songs": songs,
        }
        _TRENDING_MEM_CACHE[region_key] = {"fetched_at": now, "data": payload}
        try:
            os.makedirs(CACHE_BASE, exist_ok=True)
            with open(cache_file, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, ensure_ascii=False)
        except Exception:
            pass
        return {**payload, "songs": songs[:limit], "cached": False}
    except Exception:
        if stale_disk:
            return {**stale_disk, "songs": stale_disk["songs"][:limit], "cached": True}
        raise


def download_audio(video_id: str, title: str = "audio") -> dict:
    """Download audio from YouTube and save to cache"""
    ensure_ffmpeg_in_path()
    os.makedirs(CACHE_DIR, exist_ok=True)
    print(f"[Downloader] CACHE_DIR: {os.path.abspath(CACHE_DIR)}")
    print(f"[Downloader] ffmpeg: {get_ffmpeg_path()}")
    
    filename = f"{video_id}.mp3"
    filepath = os.path.join(CACHE_DIR, filename)
    
    if os.path.exists(filepath):
        return {
            "status": "cached",
            "filename": filename,
            "filepath": filepath,
            "title": title
        }
    
    url = f"https://www.youtube.com/watch?v={video_id}"
    
    ffmpeg_path = get_ffmpeg_path()
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": os.path.join(CACHE_DIR, f"{video_id}.%(ext)s"),
        "postprocessors": [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3",
            "preferredquality": "192",
        }],
        "ffmpeg_location": os.path.dirname(ffmpeg_path) if ffmpeg_path != "ffmpeg" else None,
        "quiet": True,
        "no_warnings": True,
    }
    
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        ydl.download([url])
    
    if os.path.exists(filepath):
        return {
            "status": "downloaded",
            "filename": filename,
            "filepath": filepath,
            "title": title
        }
    else:
        raise Exception(f"Download failed for video_id: {video_id}")


def format_duration(seconds):
    if not seconds:
        return "??:??"
    mins = int(seconds) // 60
    secs = int(seconds) % 60
    return f"{mins}:{secs:02d}"