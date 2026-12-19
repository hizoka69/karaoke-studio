import os
import subprocess

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
CACHE_BASE = os.path.normpath(
    os.environ.get("KARAOKE_CACHE", os.path.join(BACKEND_DIR, "..", "cache"))
)
AUDIO_CACHE_DIR = os.path.join(CACHE_BASE, "audio")
LYRICS_CACHE_DIR = os.path.join(CACHE_BASE, "lyrics")
HISTORY_FILE = os.path.join(CACHE_BASE, "history.json")
SETTINGS_FILE = os.path.join(CACHE_BASE, "settings.json")

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


def get_ffmpeg_path() -> str:
    """Return explicit KARAOKE_FFMPEG, local bundled ffmpeg, or fallback to system ffmpeg."""
    env_ffmpeg = os.environ.get("KARAOKE_FFMPEG")
    if env_ffmpeg and os.path.exists(env_ffmpeg):
        return env_ffmpeg
    local = os.path.join(BACKEND_DIR, "ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    if os.path.exists(local):
        return local
    return "ffmpeg"


def get_ffprobe_path() -> str:
    """Return ffprobe.exe alongside get_ffmpeg_path(), or fallback to system ffprobe."""
    ffmpeg_path = get_ffmpeg_path()
    if ffmpeg_path != "ffmpeg":
        candidate = os.path.join(
            os.path.dirname(ffmpeg_path),
            "ffprobe.exe" if os.name == "nt" else "ffprobe",
        )
        if os.path.exists(candidate):
            return candidate
    return "ffprobe"


def get_subprocess_env() -> dict:
    """Return process environment with local ffmpeg directory prepended to PATH."""
    env = os.environ.copy()
    ffmpeg_path = get_ffmpeg_path()
    if ffmpeg_path != "ffmpeg":
        ffmpeg_dir = os.path.dirname(ffmpeg_path)
        current_path = env.get("PATH", "")
        if ffmpeg_dir not in current_path.split(os.pathsep):
            env["PATH"] = ffmpeg_dir + os.pathsep + current_path
    return env


def ensure_ffmpeg_in_path() -> None:
    """Ensure local ffmpeg directory is on os.environ['PATH'] for in-process libs (e.g., Whisper)."""
    ffmpeg_path = get_ffmpeg_path()
    if ffmpeg_path != "ffmpeg":
        ffmpeg_dir = os.path.dirname(ffmpeg_path)
        current_path = os.environ.get("PATH", "")
        if ffmpeg_dir not in current_path.split(os.pathsep):
            os.environ["PATH"] = ffmpeg_dir + os.pathsep + current_path
