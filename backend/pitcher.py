import os
import subprocess

from config import AUDIO_CACHE_DIR as CACHE_DIR, CREATE_NO_WINDOW, get_ffmpeg_path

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

    ffmpeg = get_ffmpeg_path()

    # Usar ffmpeg con filtro rubberband para pitch shifting sin alterar tempo
    cmd = [
        ffmpeg, "-i", input_path,
        "-af", f"rubberband=pitch={pitch_factor}",
        "-b:a", "192k",
        "-y", output_path
    ]

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        creationflags=CREATE_NO_WINDOW,
    )

    # Fallback: asetrate + atempo inverso para mantener duración y sincronización de letras
    if result.returncode != 0:
        print("[Pitcher] rubberband no disponible, usando asetrate + atempo...")
        sample_rate = 44100
        new_rate = int(sample_rate * pitch_factor)
        tempo_comp = 1.0 / pitch_factor
        cmd_fallback = [
            ffmpeg, "-i", input_path,
            "-af", f"asetrate={new_rate},aresample={sample_rate},atempo={tempo_comp:.6f}",
            "-b:a", "192k",
            "-y", output_path
        ]
        result2 = subprocess.run(
            cmd_fallback,
            capture_output=True,
            text=True,
            creationflags=CREATE_NO_WINDOW,
        )
        if result2.returncode != 0:
            raise Exception(f"Pitch shift failed: {result2.stderr[-300:]}")

    print(f"[Pitcher] Listo: {output_filename}")
    return {"status": "processed", "filename": output_filename}