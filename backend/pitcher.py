import os
import subprocess
import soundfile as sf
import numpy as np

import os as _os
_SCRIPT_DIR = _os.path.dirname(_os.path.abspath(__file__)) if '__file__' in dir() else _os.getcwd()
_CACHE_BASE = _os.environ.get('KARAOKE_CACHE', _os.path.join(_SCRIPT_DIR, '..', 'cache'))
CACHE_DIR = _os.path.normpath(_os.path.join(_CACHE_BASE, 'audio'))

def shift_pitch(video_id: str, semitones: int, use_karaoke: bool = False) -> dict:
    """Shift pitch of audio by N semitones using ffmpeg rubberband"""
    
    if semitones == 0:
        base = f"{video_id}_karaoke.mp3" if use_karaoke else f"{video_id}.mp3"
        return {"status": "ok", "filename": base}

    suffix = "karaoke" if use_karaoke else "original"
    output_filename = f"{video_id}_{suffix}_pitch{semitones:+d}.mp3"
    output_path = os.path.join(CACHE_DIR, output_filename)

    if os.path.exists(output_path):
        return {"status": "cached", "filename": output_filename}

    input_filename = f"{video_id}_karaoke.mp3" if use_karaoke else f"{video_id}.mp3"
    input_path = os.path.join(CACHE_DIR, input_filename)

    if not os.path.exists(input_path):
        raise Exception(f"Audio not found: {input_path}")

    # Calcular factor de pitch: 2^(semitones/12)
    pitch_factor = 2 ** (semitones / 12)

    print(f"[Pitcher] Shifting {semitones} semitones (factor: {pitch_factor:.4f})...")

    # Usar ffmpeg con filtro rubberband para pitch shifting de calidad
    cmd = [
        "ffmpeg", "-i", input_path,
        "-af", f"rubberband=pitch={pitch_factor}",
        "-b:a", "192k",
        "-y", output_path
    ]

    result = subprocess.run(cmd, capture_output=True, text=True)

    # Fallback: usar asetrate si rubberband no está disponible
    if result.returncode != 0:
        print("[Pitcher] rubberband no disponible, usando asetrate...")
        # asetrate cambia velocidad también, pero es el fallback
        sample_rate = 44100
        new_rate = int(sample_rate * pitch_factor)
        cmd_fallback = [
            "ffmpeg", "-i", input_path,
            "-af", f"asetrate={new_rate},aresample={sample_rate}",
            "-b:a", "192k",
            "-y", output_path
        ]
        result2 = subprocess.run(cmd_fallback, capture_output=True, text=True)
        if result2.returncode != 0:
            raise Exception(f"Pitch shift failed: {result2.stderr[-300:]}")

    print(f"[Pitcher] Listo: {output_filename}")
    return {"status": "processed", "filename": output_filename}