from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import uvicorn
import os
import json
import uuid
import shutil
from datetime import datetime

from config import (
    AUDIO_CACHE_DIR,
    CACHE_BASE,
    HISTORY_FILE,
    LYRICS_CACHE_DIR,
    SETTINGS_FILE,
)
from downloader import (
    download_audio,
    get_album_tracks,
    get_artist_catalog,
    get_trending_songs,
    search_songs,
)
from lyrics import get_lyrics
from separator import separate_vocals
from transcriber import get_active_engine, transcribe_audio
from pitcher import shift_pitch

# ─── App setup ───────────────────────────────────────────
app = FastAPI(title="Kantora API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DEFAULT_SETTINGS = {
    "accentColor": "cyan",
    "fontSize": "normal",
    "windowMode": "windowed",
    "venueName": "",
    "countdownSeconds": 10,
    "whisperModel": "medium",
    "whisperLanguage": "auto",
    "discordRpc": True,
}

separation_status = {}
transcription_status = {}

# ─── Queue state ─────────────────────────────────────────
queue_list = []
current_song = {"song": None, "singer": None}


def _safe_audio_path(filename: str) -> str:
    """Resolve an audio filename strictly inside AUDIO_CACHE_DIR."""
    if not filename or os.path.basename(filename) != filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    base_real = os.path.realpath(AUDIO_CACHE_DIR)
    target_real = os.path.realpath(os.path.join(AUDIO_CACHE_DIR, filename))
    try:
        if os.path.commonpath([base_real, target_real]) != base_real:
            raise HTTPException(status_code=400, detail="Invalid filename")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid filename")
    return target_real


# ─── Health & System Info ────────────────────────────────
@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/system/info")
def system_info():
    import sys
    import torch
    import yt_dlp
    from config import get_ffmpeg_path

    cuda = bool(torch.cuda.is_available())
    mps = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
    gpu_name = (
        torch.cuda.get_device_name(0)
        if cuda
        else ("Apple Silicon (MPS)" if mps else None)
    )
    saved_settings = load_settings_data()
    return {
        "python": sys.version.split()[0],
        "torch": getattr(torch, "__version__", "unknown"),
        "cuda": cuda,
        "mps": mps,
        "gpu_name": gpu_name,
        "yt_dlp": getattr(getattr(yt_dlp, "version", None), "__version__", "unknown"),
        "whisper_engine": get_active_engine(),
        "whisper_model": saved_settings.get("whisperModel", "medium"),
        "ffmpeg": get_ffmpeg_path(),
        "cache_base": CACHE_BASE,
    }


# ─── Search & Download ───────────────────────────────────
@app.get("/search")
def search_song(q: str):
    try:
        return search_songs(q)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/artist/catalog")
def artist_catalog(channel_url: str, name: str = ""):
    try:
        return get_artist_catalog(channel_url, artist_name=name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/artist/album")
def artist_album(playlist_url: str, artist: str = ""):
    try:
        return get_album_tracks(playlist_url, artist_name=artist)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/trending")
def trending_songs(region: str = "cl", limit: int = 12, refresh: bool = False):
    try:
        return get_trending_songs(region=region, limit=limit, force=refresh)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/download")
def download_song(data: dict):
    try:
        video_id = data.get("video_id")
        if not video_id:
            raise HTTPException(status_code=400, detail="video_id required")
        return download_audio(video_id, data.get("title", "unknown"))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Lyrics ──────────────────────────────────────────────
@app.get("/lyrics")
def fetch_lyrics(artist: str, title: str, video_id: str = None, duration: float = None):
    try:
        return get_lyrics(artist, title, video_id, duration=duration)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Vocal Separation ────────────────────────────────────
@app.post("/separate")
def separate_song(data: dict, background_tasks: BackgroundTasks):
    video_id = data.get("video_id")
    if not video_id:
        raise HTTPException(status_code=400, detail="video_id required")

    karaoke_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}_karaoke.mp3")
    vocals_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}_vocals.mp3")
    if os.path.exists(karaoke_file):
        return {
            "status": "cached",
            "karaoke": f"{video_id}_karaoke.mp3",
            "vocals": f"{video_id}_vocals.mp3" if os.path.exists(vocals_file) else None,
        }

    existing = separation_status.get(video_id)
    if existing and existing.get("status") == "processing":
        return existing

    separation_status[video_id] = {"status": "processing"}
    background_tasks.add_task(run_separation, video_id)
    return {"status": "processing"}


@app.get("/separate/status/{video_id}")
def separation_status_check(video_id: str):
    karaoke_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}_karaoke.mp3")
    vocals_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}_vocals.mp3")
    if os.path.exists(karaoke_file):
        return {
            "status": "done",
            "karaoke": f"{video_id}_karaoke.mp3",
            "vocals": f"{video_id}_vocals.mp3" if os.path.exists(vocals_file) else None,
        }
    return separation_status.get(video_id, {"status": "not_started"})


def run_separation(video_id: str):
    try:
        result = separate_vocals(video_id)
        separation_status[video_id] = {"status": "done", **result}
    except Exception as e:
        separation_status[video_id] = {"status": "error", "detail": str(e)}


# ─── Whisper Transcription & Forced Alignment ────────────
@app.post("/transcribe")
def transcribe_song(data: dict, background_tasks: BackgroundTasks):
    video_id = data.get("video_id")
    force = bool(data.get("force", False))
    plain_lyrics = data.get("plain_lyrics")
    if not video_id:
        raise HTTPException(status_code=400, detail="video_id required")

    saved_settings = load_settings_data()
    model_name = data.get("model") or saved_settings.get("whisperModel", "medium")
    language = data.get("language") or saved_settings.get("whisperLanguage", "auto")

    cache_file = os.path.join(LYRICS_CACHE_DIR, f"whisper_{video_id}.json")
    want_aligned = bool(plain_lyrics and str(plain_lyrics).strip())
    if not force and os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            cached = json.load(f)
        # Return cached result only if it matches requested mode (aligned vs pure whisper)
        if want_aligned and cached.get("source") == "aligned":
            return {"status": "done", **cached}
        if not want_aligned and cached.get("source") == "whisper":
            return {"status": "done", **cached}

    existing = transcription_status.get(video_id)
    if existing and existing.get("status") == "processing":
        return existing

    transcription_status[video_id] = {"status": "processing"}
    background_tasks.add_task(
        run_transcription,
        video_id,
        model_name,
        language,
        plain_lyrics if want_aligned else None,
        force or want_aligned or os.path.exists(cache_file),
    )
    return {"status": "processing"}


@app.get("/transcribe/status/{video_id}")
def transcription_status_check(video_id: str):
    existing = transcription_status.get(video_id)
    if existing and existing.get("status") in ("processing", "error"):
        return existing
    cache_file = os.path.join(LYRICS_CACHE_DIR, f"whisper_{video_id}.json")
    if os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            return {"status": "done", **json.load(f)}
    return existing or {"status": "not_started"}


def run_transcription(
    video_id: str,
    model_name: str = "medium",
    language: str = "auto",
    plain_lyrics: str = None,
    force: bool = False,
):
    try:
        result = transcribe_audio(
            video_id,
            model_name=model_name,
            language=language,
            plain_lyrics=plain_lyrics,
            force=force,
        )
        transcription_status[video_id] = {"status": "done", **result}
    except Exception as e:
        transcription_status[video_id] = {"status": "error", "detail": str(e)}


# ─── Pitch Shift ─────────────────────────────────────────
@app.post("/pitch")
def pitch_audio(data: dict):
    try:
        video_id = data.get("video_id")
        semitones = int(data.get("semitones", 0))
        use_karaoke = bool(data.get("use_karaoke", False))
        track = data.get("track")
        if not video_id:
            raise HTTPException(status_code=400, detail="video_id required")
        if semitones < -6 or semitones > 6:
            raise HTTPException(status_code=400, detail="semitones must be between -6 and 6")
        if track is not None and track not in ("original", "karaoke", "vocals"):
            raise HTTPException(status_code=400, detail="track must be original, karaoke, or vocals")
        return shift_pitch(video_id, semitones, use_karaoke=use_karaoke, track=track)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Audio files & Cache ─────────────────────────────────
@app.get("/audio/{filename}")
def serve_audio(filename: str):
    filepath = _safe_audio_path(filename)
    if not os.path.exists(filepath):
        raise HTTPException(status_code=404, detail="Audio not found")
    return FileResponse(filepath, media_type="audio/mpeg")


@app.get("/cached")
def list_cached():
    if not os.path.exists(AUDIO_CACHE_DIR):
        return {"songs": []}
    return {"songs": [f for f in os.listdir(AUDIO_CACHE_DIR) if f.endswith(".mp3")]}


@app.delete("/cache/clear")
def clear_audio_cache():
    deleted = 0
    skipped = 0
    if os.path.exists(AUDIO_CACHE_DIR):
        for entry in os.listdir(AUDIO_CACHE_DIR):
            full_path = os.path.join(AUDIO_CACHE_DIR, entry)
            if os.path.isfile(full_path) and entry.endswith(".mp3"):
                try:
                    os.remove(full_path)
                    deleted += 1
                except OSError:
                    skipped += 1
        demucs_temp = os.path.join(AUDIO_CACHE_DIR, "demucs_temp")
        if os.path.isdir(demucs_temp) and not any(
            s.get("status") == "processing" for s in separation_status.values()
        ):
            shutil.rmtree(demucs_temp, ignore_errors=True)

    for vid in list(separation_status.keys()):
        if separation_status[vid].get("status") != "processing":
            del separation_status[vid]

    return {"status": "ok", "deleted": deleted, "skipped": skipped}


# ─── Settings ────────────────────────────────────────────
def load_settings_data() -> dict:
    if not os.path.exists(SETTINGS_FILE):
        return dict(DEFAULT_SETTINGS)
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        if isinstance(saved, dict):
            return {**DEFAULT_SETTINGS, **saved}
    except Exception:
        pass
    return dict(DEFAULT_SETTINGS)


def save_settings_data(data: dict) -> dict:
    merged = {**load_settings_data(), **data}
    os.makedirs(CACHE_BASE, exist_ok=True)
    with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)
    return merged


@app.get("/settings")
def get_settings():
    return load_settings_data()


@app.post("/settings")
def update_settings(data: dict):
    try:
        saved = save_settings_data(data)
        return {"status": "ok", **saved}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── History ─────────────────────────────────────────────
def load_history():
    if not os.path.exists(HISTORY_FILE):
        return []
    try:
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return []


def save_history(history):
    os.makedirs(CACHE_BASE, exist_ok=True)
    with open(HISTORY_FILE, "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False, indent=2)


@app.post("/history/add")
def add_to_history(data: dict):
    video_id = data.get("video_id")
    filename = data.get("filename")
    if not video_id or not filename:
        raise HTTPException(status_code=400, detail="video_id and filename required")

    history = load_history()
    entry = {
        "video_id": video_id,
        "title": data.get("title"),
        "parsed_title": data.get("parsed_title"),
        "parsed_artist": data.get("parsed_artist"),
        "thumbnail": data.get("thumbnail"),
        "duration_str": data.get("duration_str"),
        "filename": filename,
        "channel": data.get("channel"),
        "played_at": datetime.now().isoformat(),
    }
    history = [h for h in history if h.get("video_id") != entry["video_id"]]
    history.insert(0, entry)
    history = history[:30]
    save_history(history)
    return {"status": "ok"}


@app.get("/history/get")
def get_history():
    return {"history": load_history()}


# ─── Queue / Bar Mode ────────────────────────────────────
@app.get("/queue")
def get_queue():
    return {"queue": queue_list, "current": current_song}


@app.post("/queue/add")
def add_to_queue(data: dict):
    entry = {
        "id": str(uuid.uuid4()),
        "video_id": data.get("video_id"),
        "title": data.get("title"),
        "parsed_title": data.get("parsed_title"),
        "parsed_artist": data.get("parsed_artist"),
        "thumbnail": data.get("thumbnail"),
        "duration_str": data.get("duration_str"),
        "filename": data.get("filename"),
        "channel": data.get("channel"),
        "singer": data.get("singer", ""),
        "withKaraoke": bool(data.get("withKaraoke", False)),
        "added_at": datetime.now().isoformat(),
    }
    queue_list.append(entry)
    return {"status": "ok", "id": entry["id"]}


@app.delete("/queue/{item_id}")
def remove_from_queue(item_id: str):
    global queue_list
    queue_list = [q for q in queue_list if q["id"] != item_id]
    return {"status": "ok"}


@app.post("/queue/play/{item_id}")
def play_from_queue(item_id: str):
    global queue_list, current_song
    item = next((q for q in queue_list if q["id"] == item_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    queue_list = [q for q in queue_list if q["id"] != item_id]
    current_song = {"song": item, "singer": item.get("singer", "")}
    return {"status": "ok", "item": item}


@app.post("/queue/current")
def set_current(data: dict):
    global current_song
    current_song = {"song": data.get("song"), "singer": data.get("singer", "")}
    return {"status": "ok"}


@app.delete("/queue/current/clear")
def clear_current():
    global current_song
    current_song = {"song": None, "singer": None}
    return {"status": "ok"}


# ─── Run ─────────────────────────────────────────────────
if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8765, reload=False)
