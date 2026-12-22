import ctypes
import gc
import json
import os
import subprocess
import sys
import threading
import numpy as np
import torch

from aligner import align_plain_lyrics_to_words
from config import (
    AUDIO_CACHE_DIR,
    CREATE_NO_WINDOW,
    LYRICS_CACHE_DIR as LYRICS_CACHE,
    ensure_ffmpeg_in_path,
    get_ffmpeg_path,
    get_subprocess_env,
)
from separator import separate_vocals

ALLOWED_MODELS = ("small", "medium", "large-v3-turbo")

_MODEL_LOCK = threading.Lock()
_MODEL_CACHE = {"engine": None, "name": None, "device": None, "model": None}
_DLL_HANDLES = []
_CUDA_DLLS_REGISTERED = False


def _register_cuda_dlls() -> None:
    """Expose PyTorch's bundled CUDA 12 / cuDNN 9 libs so CTranslate2/faster-whisper uses GPU on Windows & Linux."""
    global _CUDA_DLLS_REGISTERED
    if _CUDA_DLLS_REGISTERED:
        return
    _CUDA_DLLS_REGISTERED = True

    if os.name == "nt":
        candidates = []
        try:
            torch_lib = os.path.join(os.path.dirname(os.path.abspath(torch.__file__)), "lib")
            if os.path.isdir(torch_lib):
                candidates.append(torch_lib)
        except Exception:
            pass

        # Also check nvidia/*/bin folders if installed as separate wheels
        try:
            site_dir = os.path.dirname(os.path.dirname(os.path.abspath(torch.__file__)))
            nvidia_dir = os.path.join(site_dir, "nvidia")
            if os.path.isdir(nvidia_dir):
                for entry in os.listdir(nvidia_dir):
                    bin_dir = os.path.join(nvidia_dir, entry, "bin")
                    if os.path.isdir(bin_dir):
                        candidates.append(bin_dir)
        except Exception:
            pass

        current_path = os.environ.get("PATH", "")
        path_parts = current_path.split(os.pathsep)
        for directory in candidates:
            if directory not in path_parts:
                path_parts.insert(0, directory)
            if hasattr(os, "add_dll_directory"):
                try:
                    _DLL_HANDLES.append(os.add_dll_directory(directory))
                except OSError:
                    pass
        os.environ["PATH"] = os.pathsep.join(path_parts)
        return

    # On virgin Linux PCs with NVIDIA driver (and no system CUDA toolkit), preload bundled CUDA/cuDNN .so globally
    if sys.platform.startswith("linux"):
        lib_dirs = []
        try:
            torch_dir = os.path.dirname(os.path.abspath(torch.__file__))
            torch_lib = os.path.join(torch_dir, "lib")
            if os.path.isdir(torch_lib):
                lib_dirs.append(torch_lib)
            site_dir = os.path.dirname(torch_dir)
            nvidia_dir = os.path.join(site_dir, "nvidia")
            if os.path.isdir(nvidia_dir):
                for entry in os.listdir(nvidia_dir):
                    nv_lib = os.path.join(nvidia_dir, entry, "lib")
                    if os.path.isdir(nv_lib):
                        lib_dirs.append(nv_lib)
        except Exception:
            pass

        rtld_global = getattr(ctypes, "RTLD_GLOBAL", 0)
        target_prefixes = (
            "libcublasLt.so.12",
            "libcublas.so.12",
            "libcudnn_ops.so.9",
            "libcudnn_cnn.so.9",
            "libcudnn.so.9",
        )
        for prefix in target_prefixes:
            for d in lib_dirs:
                so_path = os.path.join(d, prefix)
                if os.path.isfile(so_path):
                    try:
                        _DLL_HANDLES.append(ctypes.CDLL(so_path, mode=rtld_global))
                        break
                    except OSError:
                        pass


def get_active_engine() -> str:
    """Return preferred installed Whisper backend: 'faster-whisper' or 'openai-whisper'."""
    _register_cuda_dlls()
    try:
        import faster_whisper  # noqa: F401
        return "faster-whisper"
    except ImportError:
        pass
    try:
        import whisper  # noqa: F401
        return "openai-whisper"
    except ImportError:
        return "none"


def _clear_cached_model() -> None:
    if _MODEL_CACHE["model"] is not None:
        _MODEL_CACHE["model"] = None
        _MODEL_CACHE["engine"] = None
        _MODEL_CACHE["name"] = None
        _MODEL_CACHE["device"] = None
        gc.collect()
        if torch.cuda.is_available():
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass


def _load_whisper_model_resilient(WhisperModel, model_name: str, device: str, compute_type: str):
    """Prefer local HuggingFace cache first to avoid HTTP 429 / offline failures."""
    try:
        return WhisperModel(model_name, device=device, compute_type=compute_type, local_files_only=True)
    except Exception:
        return WhisperModel(model_name, device=device, compute_type=compute_type, local_files_only=False)


def _get_faster_whisper_model(model_name: str, device: str):
    _register_cuda_dlls()
    from faster_whisper import WhisperModel

    with _MODEL_LOCK:
        if (
            _MODEL_CACHE["model"] is not None
            and _MODEL_CACHE["engine"] == "faster-whisper"
            and _MODEL_CACHE["name"] == model_name
            and _MODEL_CACHE["device"] == device
        ):
            return _MODEL_CACHE["model"], device

        _clear_cached_model()

        if device == "cuda":
            if torch.cuda.is_available():
                try:
                    torch.cuda.empty_cache()
                except Exception:
                    pass
            for compute_type in ("int8_float16", "float16"):
                try:
                    print(f"[faster-whisper] Cargando '{model_name}' en CUDA ({compute_type})...")
                    model = _load_whisper_model_resilient(WhisperModel, model_name, "cuda", compute_type)
                    _MODEL_CACHE.update({"engine": "faster-whisper", "name": model_name, "device": "cuda", "model": model})
                    return model, "cuda"
                except Exception as e:
                    print(f"[faster-whisper] CUDA ({compute_type}) falló: {e}")

        last_err = None
        for compute_type in ("int8", "float32"):
            try:
                print(f"[faster-whisper] Cargando '{model_name}' en CPU ({compute_type})...")
                model = _load_whisper_model_resilient(WhisperModel, model_name, "cpu", compute_type)
                _MODEL_CACHE.update({"engine": "faster-whisper", "name": model_name, "device": "cpu", "model": model})
                return model, "cpu"
            except Exception as e:
                last_err = e
                print(f"[faster-whisper] CPU ({compute_type}) falló: {e}")
        raise last_err or RuntimeError(f"No se pudo cargar el modelo Whisper '{model_name}'")


def _get_openai_whisper_model(model_name: str, device: str):
    import whisper

    # openai-whisper uses "turbo" alias for large-v3-turbo
    compat_name = "turbo" if model_name == "large-v3-turbo" else model_name
    with _MODEL_LOCK:
        if (
            _MODEL_CACHE["model"] is not None
            and _MODEL_CACHE["engine"] == "openai-whisper"
            and _MODEL_CACHE["name"] == compat_name
            and _MODEL_CACHE["device"] == device
        ):
            return _MODEL_CACHE["model"]

        _clear_cached_model()
        print(f"[openai-whisper] Cargando '{compat_name}' en {device.upper()}...")
        model = whisper.load_model(compat_name, device=device)
        _MODEL_CACHE.update({"engine": "openai-whisper", "name": compat_name, "device": device, "model": model})
        return model


def _build_karaoke_lines(segments: list, max_words: int = 8, max_chars: int = 52, pause_gap_s: float = 0.55) -> list:
    """Split word-timestamped segments into singable karaoke lines."""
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


def _extract_flat_words(segments: list) -> list:
    words = []
    for seg in segments or []:
        for raw_w in seg.get("words") or []:
            token = (raw_w.get("word") or "").strip()
            if not token:
                continue
            w_start = int(round(float(raw_w.get("start", seg.get("start", 0))) * 1000))
            w_end = int(round(float(raw_w.get("end", w_start / 1000.0)) * 1000))
            words.append({"start": w_start, "end": max(w_start, w_end), "word": token})
    return words


def _load_audio_16k_mono(audio_path: str) -> np.ndarray:
    """Decode any audio file to 16kHz mono float32 via our managed FFmpeg.

    Bypasses faster_whisper.decode_audio / PyAV (av.open), which breaks on PyAV >=17
    with `TypeError: open() got an unexpected keyword argument 'metadata_errors'`.
    """
    ffmpeg = get_ffmpeg_path()
    cmd = [
        ffmpeg,
        "-nostdin",
        "-threads", "0",
        "-i", audio_path,
        "-f", "f32le",
        "-ac", "1",
        "-acodec", "pcm_f32le",
        "-ar", "16000",
        "pipe:1",
    ]
    res = subprocess.run(
        cmd,
        capture_output=True,
        env=get_subprocess_env(),
        creationflags=CREATE_NO_WINDOW,
    )
    if res.returncode != 0 or not res.stdout:
        err_tail = (res.stderr or b"").decode("utf-8", errors="ignore")[-300:]
        raise RuntimeError(f"FFmpeg no pudo decodificar el audio para Whisper: {err_tail}")
    return np.frombuffer(res.stdout, dtype=np.float32).copy()


def _transcribe_faster_whisper(model, audio_input, language: str = None):
    kwargs = {
        "word_timestamps": True,
        "condition_on_previous_text": False,
        "no_speech_threshold": 0.55,
        "beam_size": 5,
        "vad_filter": True,
        "vad_parameters": {"min_silence_duration_ms": 500},
    }
    if language:
        kwargs["language"] = language

    try:
        seg_gen, info = model.transcribe(audio_input, **kwargs)
        return list(seg_gen), info
    except Exception as e:
        err_lower = str(e).lower()
        # Do not retry VAD if the failure is a CUDA / cuDNN / OOM hardware error
        if any(tok in err_lower for tok in ("cuda", "cudnn", "cublas", "out of memory", "dll", "library")):
            raise
        print(f"[faster-whisper] Reintentando sin VAD ({e})...")
        kwargs.pop("vad_filter", None)
        kwargs.pop("vad_parameters", None)
        seg_gen, info = model.transcribe(audio_input, **kwargs)
        return list(seg_gen), info


def _run_asr(target_audio: str, model_name: str, device: str, language: str = None):
    """Run ASR via faster-whisper (preferred) or openai-whisper (fallback)."""
    engine = get_active_engine()
    if engine == "faster-whisper":
        audio_waveform = _load_audio_16k_mono(target_audio)
        model, used_device = _get_faster_whisper_model(model_name, device)
        try:
            seg_list, info = _transcribe_faster_whisper(model, audio_waveform, language=language)
        except Exception as cuda_err:
            if used_device == "cuda":
                print(
                    f"[faster-whisper] Fallo en CUDA durante transcripción ({cuda_err}). "
                    "Cambiando automáticamente a CPU (int8)..."
                )
                cpu_model, used_device = _get_faster_whisper_model(model_name, "cpu")
                seg_list, info = _transcribe_faster_whisper(cpu_model, audio_waveform, language=language)
            else:
                raise

        segments = []
        full_text_parts = []
        for seg in seg_list:
            text = (seg.text or "").strip()
            if text:
                full_text_parts.append(text)
            seg_words = []
            if seg.words:
                for w in seg.words:
                    seg_words.append({
                        "start": float(w.start),
                        "end": float(w.end),
                        "word": w.word,
                    })
            segments.append({
                "start": float(seg.start),
                "end": float(seg.end),
                "text": text,
                "words": seg_words,
            })

        return {
            "engine": "faster-whisper",
            "device": used_device,
            "language": getattr(info, "language", "") or (language or ""),
            "segments": segments,
            "text": " ".join(full_text_parts),
        }

    if engine == "openai-whisper":
        model = _get_openai_whisper_model(model_name, device)
        kwargs = {
            "word_timestamps": True,
            "condition_on_previous_text": False,
            "no_speech_threshold": 0.55,
            "fp16": (device == "cuda"),
            "verbose": False,
        }
        if language:
            kwargs["language"] = language

        result = model.transcribe(target_audio, **kwargs)
        return {
            "engine": "openai-whisper",
            "device": device,
            "language": result.get("language", "") or (language or ""),
            "segments": result.get("segments", []),
            "text": (result.get("text") or "").strip(),
        }

    raise Exception("No hay motor Whisper instalado (instala faster-whisper u openai-whisper)")


def transcribe_audio(
    video_id: str,
    model_name: str = "medium",
    language: str = None,
    plain_lyrics: str = None,
    force: bool = False,
    auto_separate_on_cuda: bool = True,
) -> dict:
    """Transcribe audio (or force-align official plain lyrics) using faster-whisper on isolated vocals."""
    ensure_ffmpeg_in_path()

    if model_name not in ALLOWED_MODELS:
        model_name = "medium"
    clean_lang = None if not language or language == "auto" else language.strip().lower()

    mix_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}.mp3")
    vocals_file = os.path.join(AUDIO_CACHE_DIR, f"{video_id}_vocals.mp3")
    cache_file = os.path.join(LYRICS_CACHE, f"whisper_{video_id}.json")

    if not force and not plain_lyrics and os.path.exists(cache_file):
        with open(cache_file, "r", encoding="utf-8") as f:
            return json.load(f)

    if not os.path.exists(mix_file) and not os.path.exists(vocals_file):
        raise Exception(f"Audio not found: {mix_file}")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    has_fast_demucs = device == "cuda" or bool(
        getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()
    )

    audio_source = "mix"
    target_audio = mix_file
    if os.path.exists(vocals_file):
        target_audio = vocals_file
        audio_source = "vocals"
    elif auto_separate_on_cuda and has_fast_demucs:
        try:
            accel = "CUDA" if device == "cuda" else "Apple MPS"
            print(f"[Whisper] Separando voces con Demucs ({accel}) antes de transcribir {video_id}...")
            separate_vocals(video_id)
            gc.collect()
            if torch.cuda.is_available():
                try:
                    torch.cuda.empty_cache()
                except Exception:
                    pass
            if os.path.exists(vocals_file):
                target_audio = vocals_file
                audio_source = "vocals"
        except Exception as e:
            print(f"[Whisper] No se pudo aislar voz previa ({e}), usando mezcla original")

    print(
        f"[Whisper] Motor={get_active_engine()} | Modelo={model_name} | "
        f"Pista={audio_source} | Idioma={clean_lang or 'auto'} | {video_id}"
    )
    asr = _run_asr(target_audio, model_name=model_name, device=device, language=clean_lang)

    # Attempt forced alignment when official plain lyrics from LRCLIB are supplied
    aligned = None
    if plain_lyrics and plain_lyrics.strip():
        flat_words = _extract_flat_words(asr["segments"])
        aligned = align_plain_lyrics_to_words(plain_lyrics, flat_words)
        if aligned:
            print(
                f"[Aligner] Letra oficial alineada ({aligned['anchored_words']}/{aligned['total_words']} "
                f"palabras ancladas, confianza {aligned['matched_ratio']:.0%})"
            )
        else:
            print("[Aligner] Confianza insuficiente para alinear letra oficial; usando transcripción directa")

    if aligned:
        lines = aligned["lines"]
        source = "aligned"
        plain_out = plain_lyrics.strip()
    else:
        lines = _build_karaoke_lines(asr["segments"])
        source = "whisper"
        plain_out = asr["text"]

    output = {
        "found": True,
        "artist": "",
        "title": "",
        "synced": True,
        "word_synced": any("words" in line for line in lines),
        "source": source,
        "engine": asr["engine"],
        "model": model_name,
        "audio_source": audio_source,
        "language": asr["language"],
        "lines": lines,
        "plain_text": plain_out,
    }
    if aligned:
        output["alignment_confidence"] = aligned["matched_ratio"]

    os.makedirs(LYRICS_CACHE, exist_ok=True)
    with open(cache_file, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"[Whisper] Listo — {len(lines)} líneas ({source}, {asr['engine']})")
    return output


def format_time(seconds: float) -> str:
    m = int(seconds) // 60
    s = int(seconds) % 60
    return f"{m}:{s:02d}"
