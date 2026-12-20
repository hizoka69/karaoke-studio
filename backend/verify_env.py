"""Verify Karaoke Studio Python runtime, AI libraries, GPU/CUDA, and FFmpeg support."""
import json
import os
import subprocess
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from config import (
    CREATE_NO_WINDOW,
    ensure_ffmpeg_in_path,
    get_ffmpeg_path,
    get_ffprobe_path,
    get_subprocess_env,
)


def check_ffmpeg():
    ensure_ffmpeg_in_path()
    ffmpeg = get_ffmpeg_path()
    ffprobe = get_ffprobe_path()
    env = get_subprocess_env()
    try:
        res = subprocess.run(
            [ffmpeg, "-filters"],
            capture_output=True,
            text=True,
            timeout=10,
            env=env,
            creationflags=CREATE_NO_WINDOW,
        )
        out = (res.stdout or "") + (res.stderr or "")
        ffprobe_ok = False
        try:
            probe_res = subprocess.run(
                [ffprobe, "-version"],
                capture_output=True,
                text=True,
                timeout=10,
                env=env,
                creationflags=CREATE_NO_WINDOW,
            )
            ffprobe_ok = probe_res.returncode == 0
        except Exception:
            ffprobe_ok = False
        return {
            "available": res.returncode == 0,
            "ffprobe_available": ffprobe_ok,
            "path": ffmpeg,
            "ffprobe_path": ffprobe,
            "rubberband": "rubberband" in out.lower(),
        }
    except Exception as e:
        return {
            "available": False,
            "ffprobe_available": False,
            "path": ffmpeg,
            "rubberband": False,
            "error": str(e),
        }


def main():
    report = {
        "ok": True,
        "python_version": sys.version.split()[0],
        "python_executable": sys.executable,
        "packages": {},
        "whisper_engine": "none",
        "cuda_available": False,
        "mps_available": False,
        "gpu_name": None,
        "ffmpeg": None,
        "errors": [],
    }

    required = [
        ("fastapi", "fastapi"),
        ("uvicorn", "uvicorn"),
        ("requests", "requests"),
        ("yt_dlp", "yt_dlp"),
        ("torch", "torch"),
        ("torchaudio", "torchaudio"),
        ("demucs", "demucs"),
    ]

    for label, mod_name in required:
        try:
            mod = __import__(mod_name)
            version = getattr(mod, "__version__", None)
            if mod_name == "yt_dlp" and hasattr(mod, "version"):
                version = getattr(mod.version, "__version__", version)
            report["packages"][label] = version or "installed"
        except Exception as e:
            report["ok"] = False
            report["errors"].append(f"{label}: {e}")

    # Accept faster-whisper (preferred) or openai-whisper (legacy fallback)
    whisper_ok = False
    try:
        import faster_whisper

        report["packages"]["faster_whisper"] = getattr(faster_whisper, "__version__", "installed")
        report["whisper_engine"] = "faster-whisper"
        whisper_ok = True
    except Exception:
        pass

    try:
        import whisper

        report["packages"]["openai_whisper"] = getattr(whisper, "__version__", "installed")
        if not whisper_ok:
            report["whisper_engine"] = "openai-whisper"
            whisper_ok = True
    except Exception:
        pass

    if not whisper_ok:
        report["ok"] = False
        report["errors"].append("whisper: neither faster_whisper nor openai-whisper is installed")

    try:
        import torch

        report["cuda_available"] = bool(torch.cuda.is_available())
        report["mps_available"] = bool(
            getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()
        )
        if report["cuda_available"]:
            report["gpu_name"] = torch.cuda.get_device_name(0)
        elif report["mps_available"]:
            report["gpu_name"] = "Apple Silicon (MPS)"
    except Exception:
        pass

    ff = check_ffmpeg()
    report["ffmpeg"] = ff
    if not ff.get("available"):
        report["ok"] = False
        report["errors"].append(f"ffmpeg not available ({ff.get('error', 'missing')})")
    elif not ff.get("ffprobe_available"):
        report["ok"] = False
        report["errors"].append("ffprobe not available alongside ffmpeg")

    print(f"@@VERIFY {json.dumps(report, ensure_ascii=False)}", flush=True)
    if not report["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
