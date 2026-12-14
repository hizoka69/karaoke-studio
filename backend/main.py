from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import uvicorn
import os
import json
import uuid
from datetime import datetime

from downloader import download_audio, search_songs
from lyrics import get_lyrics
from separator import separate_vocals
from transcriber import transcribe_audio
from pitcher import shift_pitch

# ─── App setup ───────────────────────────────────────────
app = FastAPI(title="Karaoke App API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

CACHE_DIR = "../cache/audio"
HISTORY_FILE = "../cache/history.json"

separation_status = {}
transcription_status = {}

# ─── Queue state ─────────────────────────────────────────
queue_list = []
current_song = {"song": None, "singer": None}


# ─── Search & Download ───────────────────────────────────
@app.get("/search")
async def search_song(q: str):
    try:
        return {"results": search_songs(q)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/download")
async def download_song(data: dict):
    try:
        video_id = data.get("video_id")
        if not video_id:
            raise HTTPException(status_code=400, detail="video_id required")
        return download_audio(video_id, data.get("title", "unknown"))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Lyrics ──────────────────────────────────────────────
@app.get("/lyrics")
async def fetch_lyrics(artist: str, title: str, video_id: str = None):
    try:
        return get_lyrics(artist, title, video_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Vocal Separation ────────────────────────────────────
@app.post("/separate")
async def separate_song(data: dict, background_tasks: BackgroundTasks):
    video_id = data.get("video_id")
    if not video_id:
        raise HTTPException(status_code=400, detail="video_id required")

    karaoke_file = os.path.join(CACHE_DIR, f"{video_id}_karaoke.mp3")
    if os.path.exists(karaoke_file):
        return {"status": "cached", "karaoke": f"{video_id}_karaoke.mp3"}

    if video_id in separation_status:
        return separation_status[video_id]

    separation_status[video_id] = {"status": "processing"}
    background_tasks.add_task(run_separation, video_id)
    return {"status": "processing"}


@app.get("/separate/status/{video_id}")
async def separation_status_check(video_id: str):
    karaoke_file = os.path.join(CACHE_DIR, f"{video_id}_karaoke.mp3")
    if os.path.exists(karaoke_file):
        return {"status": "done", "karaoke": f"{video_id}_karaoke.mp3"}
    return separation_status.get(video_id, {"status": "not_started"})


async def run_separation(video_id: str):
    try:
        result = separate_vocals(video_id)
        separation_status[video_id] = {"status": "done", **result}
    except Exception as e:
        separation_status[video_id] = {"status": "error", "detail": str(e)}


# ─── Whisper Transcription ───────────────────────────────
@app.post("/transcribe")
async def transcribe_song(data: dict, background_tasks: BackgroundTasks):
    video_id = data.get("video_id")
    if not video_id:
        raise HTTPException(status_code=400, detail="video_id required")

    cache_file = f"../cache/lyrics/whisper_{video_id}.json"
    if os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            return json.load(f)

    if video_id in transcription_status:
        return transcription_status[video_id]

    transcription_status[video_id] = {"status": "processing"}
    background_tasks.add_task(run_transcription, video_id)
    return {"status": "processing"}


@app.get("/transcribe/status/{video_id}")
async def transcription_status_check(video_id: str):
    cache_file = f"../cache/lyrics/whisper_{video_id}.json"
    if os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            return {"status": "done", **json.load(f)}
    return transcription_status.get(video_id, {"status": "not_started"})


async def run_transcription(video_id: str):
    try:
        result = transcribe_audio(video_id)
        transcription_status[video_id] = {"status": "done", **result}
    except Exception as e:
        transcription_status[video_id] = {"status": "error", "detail": str(e)}


# ─── Pitch Shift ─────────────────────────────────────────
@app.post("/pitch")
async def pitch_audio(data: dict):
    try:
        video_id = data.get("video_id")
        semitones = int(data.get("semitones", 0))
        use_karaoke = bool(data.get("use_karaoke", False))
        if not video_id:
            raise HTTPException(status_code=400, detail="video_id required")
        if semitones < -6 or semitones > 6:
            raise HTTPException(status_code=400, detail="semitones must be between -6 and 6")
        return shift_pitch(video_id, semitones, use_karaoke)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Audio files ─────────────────────────────────────────
@app.get("/audio/{filename}")
async def serve_audio(filename: str):
    filepath = os.path.join(CACHE_DIR, filename)
    if not os.path.exists(filepath):
        raise HTTPException(status_code=404, detail="Audio not found")
    return FileResponse(filepath, media_type="audio/mpeg")


@app.get("/cached")
async def list_cached():
    if not os.path.exists(CACHE_DIR):
        return {"songs": []}
    return {"songs": [f for f in os.listdir(CACHE_DIR) if f.endswith(".mp3")]}


# ─── History ─────────────────────────────────────────────
def load_history():
    if not os.path.exists(HISTORY_FILE):
        return []
    try:
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except:
        return []


def save_history(history):
    os.makedirs("../cache", exist_ok=True)
    with open(HISTORY_FILE, "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False, indent=2)


@app.post("/history/add")
async def add_to_history(data: dict):
    history = load_history()
    entry = {
        "video_id": data.get("video_id"),
        "title": data.get("title"),
        "parsed_title": data.get("parsed_title"),
        "parsed_artist": data.get("parsed_artist"),
        "thumbnail": data.get("thumbnail"),
        "duration_str": data.get("duration_str"),
        "filename": data.get("filename"),
        "channel": data.get("channel"),
        "played_at": datetime.now().isoformat()
    }
    history = [h for h in history if h.get("video_id") != entry["video_id"]]
    history.insert(0, entry)
    history = history[:30]
    save_history(history)
    return {"status": "ok"}


@app.get("/history/get")
async def get_history():
    return {"history": load_history()}


# ─── Queue / Bar Mode ────────────────────────────────────
@app.get("/queue")
async def get_queue():
    return {"queue": queue_list, "current": current_song}


@app.post("/queue/add")
async def add_to_queue(data: dict):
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
        "added_at": datetime.now().isoformat()
    }
    queue_list.append(entry)
    return {"status": "ok", "id": entry["id"]}


@app.delete("/queue/{item_id}")
async def remove_from_queue(item_id: str):
    global queue_list
    queue_list = [q for q in queue_list if q["id"] != item_id]
    return {"status": "ok"}


@app.post("/queue/play/{item_id}")
async def play_from_queue(item_id: str):
    global queue_list, current_song
    item = next((q for q in queue_list if q["id"] == item_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    queue_list = [q for q in queue_list if q["id"] != item_id]
    current_song = {"song": item, "singer": item.get("singer", "")}
    return {"status": "ok", "item": item}


@app.post("/queue/current")
async def set_current(data: dict):
    global current_song
    current_song = {"song": data.get("song"), "singer": data.get("singer", "")}
    return {"status": "ok"}


@app.delete("/queue/current/clear")
async def clear_current():
    global current_song
    current_song = {"song": None, "singer": None}
    return {"status": "ok"}


# ─── Run ─────────────────────────────────────────────────
if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8765, reload=False)