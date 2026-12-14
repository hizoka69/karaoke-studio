"""Pre-download Demucs and Whisper models with structured progress output for the Setup Wizard."""
import json
import os
import sys

# Ensure backend directory is importable
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)


def emit(detail: str, percent: int):
    payload = json.dumps({"detail": detail, "percent": percent}, ensure_ascii=False)
    print(f"@@PROGRESS {payload}", flush=True)


def main():
    whisper_model = os.environ.get("KARAOKE_WHISPER_MODEL", "medium")
    demucs_model = os.environ.get("KARAOKE_DEMUCS_MODEL", "htdemucs")

    emit(f"Descargando modelo de separación de voces ({demucs_model})...", 15)
    from demucs.pretrained import get_model

    get_model(demucs_model)
    emit(f"Modelo Demucs ({demucs_model}) listo", 50)

    emit(f"Descargando modelo de transcripción Whisper ({whisper_model})...", 60)
    import whisper

    # Download weights on CPU to avoid unnecessary VRAM spike during first-run setup
    whisper.load_model(whisper_model, device="cpu")
    emit(f"Modelo Whisper ({whisper_model}) listo", 100)


if __name__ == "__main__":
    main()
