import yt_dlp
import os
import sys

def get_ffmpeg_path():
    """Get ffmpeg path - local first, then system"""
    # Check next to this script (for packaged app)
    local = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ffmpeg.exe')
    if os.path.exists(local):
        return local
    return 'ffmpeg'  # fallback to system

import os as _os
_SCRIPT_DIR = _os.path.dirname(_os.path.abspath(__file__)) if '__file__' in dir() else _os.getcwd()
_CACHE_BASE = _os.environ.get('KARAOKE_CACHE', _os.path.join(_SCRIPT_DIR, '..', 'cache'))
CACHE_DIR = _os.path.normpath(_os.path.join(_CACHE_BASE, 'audio'))

def search_songs(query: str, max_results: int = 15):
    """Search YouTube for songs and return results"""
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "default_search": "ytsearch",
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        search_query = f"ytsearch{max_results}:{query}"
        info = ydl.extract_info(search_query, download=False)
        
        results = []
        if info and "entries" in info:
            for entry in info["entries"]:
                if not entry:
                    continue

                duration = entry.get("duration", 0)

                # Filtrar videos muy cortos (<30s) o muy largos (>15min)
                if duration and (duration < 30 or duration > 900):
                    continue

                results.append({
                    "video_id": entry.get("id"),
                    "title": entry.get("title", ""),
                    "channel": entry.get("channel") or entry.get("uploader", ""),
                    "duration": duration,
                    "duration_str": format_duration(duration),
                    "thumbnail": entry.get("thumbnail") or f"https://img.youtube.com/vi/{entry.get('id')}/mqdefault.jpg",
                    "url": f"https://www.youtube.com/watch?v={entry.get('id')}"
                })

        return results


def download_audio(video_id: str, title: str = "audio") -> dict:
    """Download audio from YouTube and save to cache"""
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