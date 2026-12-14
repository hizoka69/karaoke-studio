import os
import sys
import whisper
import torch
import json

_SCRIPT_DIR_T = os.path.dirname(os.path.abspath(__file__)) if "__file__" in dir() else os.getcwd()
_CACHE_BASE_T = os.environ.get("KARAOKE_CACHE", os.path.join(_SCRIPT_DIR_T, "..", "cache"))
CACHE_DIR = os.path.normpath(_CACHE_BASE_T)
LYRICS_CACHE = os.path.join(CACHE_DIR, "lyrics")

def transcribe_audio(video_id: str) -> dict:
    """Transcribe audio using Whisper and return synced lyrics"""
    
    audio_file = os.path.join(CACHE_DIR, "audio", f"{video_id}.mp3")
    cache_file = os.path.join(LYRICS_CACHE, f"whisper_{video_id}.json")
    
    # Check cache
    if os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            return json.load(f)
    
    if not os.path.exists(audio_file):
        raise Exception(f"Audio not found: {audio_file}")
    
    # Use GPU if available
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"[Whisper] Usando: {device.upper()}")
    print(f"[Whisper] Transcribiendo {video_id}...")
    
    # Load model — "medium" is good balance of speed/accuracy
    model = whisper.load_model("medium", device=device)
    
    result = model.transcribe(
        audio_file,
        word_timestamps=True,
        verbose=False
    )
    
    # Parse segments into lyric lines
    lines = []
    for segment in result.get("segments", []):
        time_ms = int(segment["start"] * 1000)
        text = segment["text"].strip()
        if text:
            lines.append({
                "time": time_ms,
                "time_str": format_time(segment["start"]),
                "text": text
            })
    
    output = {
        "found": True,
        "artist": "",
        "title": "",
        "synced": True,
        "source": "whisper",
        "lines": lines,
        "plain_text": result.get("text", "")
    }
    
    # Save to cache
    os.makedirs(LYRICS_CACHE, exist_ok=True)
    with open(cache_file, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)
    
    print(f"[Whisper] Listo — {len(lines)} líneas transcritas")
    return output


def format_time(seconds):
    m = int(seconds) // 60
    s = int(seconds) % 60
    return f"{m}:{s:02d}"