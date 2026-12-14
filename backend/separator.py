import os
import sys
import torch
import subprocess
import shutil

from config import AUDIO_CACHE_DIR as CACHE_DIR, CREATE_NO_WINDOW, get_subprocess_env

def separate_vocals(video_id: str) -> dict:
    """Separate vocals from instrumental using Demucs"""
    
    input_file = os.path.join(CACHE_DIR, f"{video_id}.mp3")
    karaoke_file = os.path.join(CACHE_DIR, f"{video_id}_karaoke.mp3")
    vocals_file = os.path.join(CACHE_DIR, f"{video_id}_vocals.mp3")
    
    if os.path.exists(karaoke_file):
        return {
            "status": "cached",
            "karaoke": f"{video_id}_karaoke.mp3",
            "vocals": f"{video_id}_vocals.mp3" if os.path.exists(vocals_file) else None
        }
    
    if not os.path.exists(input_file):
        raise Exception(f"Audio not found: {input_file}")
    
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"[Demucs] Usando: {device.upper()}")
    
    output_dir = os.path.join(CACHE_DIR, "demucs_temp")
    os.makedirs(output_dir, exist_ok=True)
    
    python_exe = sys.executable
    
    # Usar --mp3 para evitar el problema con torchaudio y WAV
    cmd = [
        python_exe, "-m", "demucs",
        "--two-stems", "vocals",
        "-d", device,
        "-o", output_dir,
        "-n", "htdemucs",
        "--mp3",
        "--mp3-bitrate", "192",
        input_file
    ]
    
    print(f"[Demucs] Procesando {video_id}...")
    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        env=get_subprocess_env(),
        creationflags=CREATE_NO_WINDOW,
    )
    
    if result.returncode != 0:
        print(f"[Demucs] Error: {result.stderr}")
        raise Exception(f"Demucs failed: {result.stderr[-500:]}")
    
    base_name = os.path.splitext(os.path.basename(input_file))[0]
    demucs_out = os.path.join(output_dir, "htdemucs", base_name)
    
    # Ahora busca MP3 directamente
    no_vocals_mp3 = os.path.join(demucs_out, "no_vocals.mp3")
    vocals_mp3 = os.path.join(demucs_out, "vocals.mp3")
    
    if os.path.exists(no_vocals_mp3):
        shutil.copy2(no_vocals_mp3, karaoke_file)
    
    if os.path.exists(vocals_mp3):
        shutil.copy2(vocals_mp3, vocals_file)
    
    shutil.rmtree(demucs_out, ignore_errors=True)
    
    if not os.path.exists(karaoke_file):
        raise Exception("Demucs no generó el archivo de salida")
    
    print(f"[Demucs] Listo: {karaoke_file}")
    
    return {
        "status": "processed",
        "karaoke": f"{video_id}_karaoke.mp3",
        "vocals": f"{video_id}_vocals.mp3" if os.path.exists(vocals_file) else None
    }