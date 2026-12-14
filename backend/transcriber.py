import json
import os
import threading
import torch
import whisper

from config import AUDIO_CACHE_DIR, LYRICS_CACHE_DIR as LYRICS_CACHE, ensure_ffmpeg_in_path
from separator import separate_vocals

_MODEL_LOCK = threading.Lock()
_MODEL_CACHE = {"name": None, "device": None, "model": None}


def _get_whisper_model(model_name: str, device: str):
    """Load Whisper model once and reuse across transcriptions."""
    with _MODEL_LOCK:
        if (
            _MODEL_CACHE["model"] is not None
            and _MODEL_CACHE["name"] == model_name
            and _MODEL_CACHE["device"] == device
        ):
            return _MODEL_CACHE["model"]

        print(f"[Whisper] Cargando modelo '{model_name}' en {device.upper()}...")
        model = whisper.load_model(model_name, device=device)
        _MODEL_CACHE["name"] = model_name
        _MODEL_CACHE["device"] = device
        _MODEL_CACHE["model"] = model
        return model


def _build_karaoke_lines(segments: list, max_words: int = 8, max_chars: int = 52, pause_gap_s: float = 0.55) -> list:
    """Split Whisper word-timestamped segments into singable karaoke lines."""
    lines = []

    def flush_words(word_buf: list):
        if not word_buf:
            return
        start_ms = word_buf[0]["start"]
        end_ms = word_buf[-1]["end"]
        text = " ".join(w["word"] for w in word_buf).strip()
        if not text:
            return
        lines.append({
            "time": start_ms,
            "end": end_ms,
            "time_str": format_time(start_ms / 1000.0),
            "text": text,
            "words": word_buf,
        })

    for segment in segments or []:
        raw_words = segment.get("words") or []
        if not raw_words:
            text = (segment.get("text") or "").strip()
            if text:
                start_ms = int(float(segment.get("start", 0)) * 1000)
                end_ms = int(float(segment.get("end", 0)) * 1000)
                lines.append({
                    "time": start_ms,
                    "end": max(end_ms, start_ms),
                    "time_str": format_time(start_ms / 1000.0),
                    "text": text,
                })
            continue

        buf = []
        buf_chars = 0
        for raw_w in raw_words:
            token = (raw_w.get("word") or "").strip()
            if not token:
                continue
            w_start = int(round(float(raw_w.get("start", segment.get("start", 0))) * 1000))
            w_end = int(round(float(raw_w.get("end", w_start / 1000.0)) * 1000))
            if w_end < w_start:
                w_end = w_start

            if buf:
                prev = buf[-1]
                gap_s = (w_start - prev["end"]) / 1000.0
                line_dur_s = (w_end - buf[0]["start"]) / 1000.0
                prev_sentence_end = prev["word"][-1:] in (".", "?", "!") and len(buf) >= 3
                if (
                    gap_s > pause_gap_s
                    or len(buf) >= max_words
                    or (buf_chars + len(token) + 1) > max_chars
                    or line_dur_s > 5.2
                    or prev_sentence_end
                ):
                    flush_words(buf)
                    buf = []
                    buf_chars = 0

            buf.append({"start": w_start, "end": w_end, "word": token})
            buf_chars += len(token) + 1

        flush_words(buf)

    return lines


def transcribe_audio(
    video_id: str,
    model_name: str = "medium",
    force: bool = False,
    auto_separate_on_cuda: bool = True,
) -> dict:
    """Transcribe audio using Whisper, preferring isolated vocals and returning word-synced lyrics."""
    ensure_ffmpeg_in_path()

    mix_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}.mp3")
    vocals_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}_vocals.mp3")
    cache_file = os.path.join(LYRICS_CACHE, f"whisper_{video_id}.json")

    if not force and os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            return json.load(f)

    if not os.path.exists(mix_file) and not os.path.exists(vocals_file):
        raise Exception(f"Audio not found: {mix_file}")

    device = "cuda" if torch.cuda.is_available() else "cpu"

    # Prefer isolated vocals stem for dramatically higher accuracy on music
    audio_source = "mix"
    target_audio = mix_file
    if os.path.exists(vocals_file):
        target_audio = vocals_file
        audio_source = "vocals"
    elif auto_separate_on_cuda and device == "cuda":
        try:
            print(f"[Whisper] Separando voces con Demucs (CUDA) antes de transcribir {video_id}...")
            separate_vocals(video_id)
            if os.path.exists(vocals_file):
                target_audio = vocals_file
                audio_source = "vocals"
        except Exception as e:
            print(f"[Whisper] No se pudo aislar voz previa ({e}), usando mezcla original")

    print(f"[Whisper] Usando {device.upper()} sobre pista '{audio_source}' ({video_id})...")
    model = _get_whisper_model(model_name, device)

    result = model.transcribe(
        target_audio,
        word_timestamps=True,
        condition_on_previous_text=False,
        no_speech_threshold=0.55,
        fp16=(device == "cuda"),
        verbose=False,
    )

    lines = _build_karaoke_lines(result.get("segments", []))

    output = {
        "found": True,
        "artist": "",
        "title": "",
        "synced": True,
        "word_synced": any("words" in line for line in lines),
        "source": "whisper",
        "audio_source": audio_source,
        "language": result.get("language", ""),
        "lines": lines,
        "plain_text": result.get("text", "").strip(),
    }

    os.makedirs(LYRICS_CACHE, exist_ok=True)
    with open(cache_file, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"[Whisper] Listo — {len(lines)} líneas ({audio_source})")
    return output


def format_time(seconds: float) -> str:
    m = int(seconds) // 60
    s = int(seconds) % 60
    return f"{m}:{s:02d}"
