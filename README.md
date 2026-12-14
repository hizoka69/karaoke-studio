# 🎤 Karaoke Studio by Hizoka

Aplicación de escritorio para karaoke con búsqueda en YouTube, letras sincronizadas (LRCLIB), transcripción IA palabra por palabra (Whisper sobre voz aislada), separación de voces con IA (Demucs), mezclador de Voz Guía, cambio de tono, cola para modo bar y proyección en segunda pantalla/TV.

---

## ✨ Funcionalidades principales

- **Búsqueda y descarga desde YouTube (`yt-dlp`)** con caché local instantánea.
- **Letras sincronizadas (`LRCLIB`)** con limpieza inteligente de títulos de YouTube, búsqueda invertida (`Título - Artista`) y puntaje por duración.
- **Transcripción IA (`Whisper`)** sobre la pista de voz aislada (`_vocals.mp3`), caché de modelo en memoria y resaltado **palabra por palabra a 60 FPS**.
- **Separación de voces (`Demucs htdemucs`)** + **slider de Voz Guía (0%–100%)** sincronizado con la instrumental.
- **Cambio de tono (`±6` semitonos)** con `FFmpeg + librubberband` sin alterar la velocidad ni la sincronización (también transpone la Voz Guía).
- **Ajuste de desfase de letra (`⏱️ Sync ±0.25s`)** guardado por canción.
- **Modo Cola / Bar + Pantalla TV** con detección automática de monitor externo, nombre del local y cuenta regresiva.
- **Configuración automatizada al primer inicio**: instalador liviano (~100 MB) que detecta GPU NVIDIA (CUDA) vs CPU, instala Python 3.12 (`uv`), dependencias, `ffmpeg` y modelos automáticamente.

---

## 🚀 Desarrollo local

### 1. Backend (Python 3.12)

```powershell
cd backend
pip install -r requirements.txt
# Para GPU NVIDIA CUDA 12.1:
# pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu121
python main.py
```

El servidor corre en **http://localhost:8765**.

### 2. Frontend + Electron

```powershell
cd frontend
npm install
npm run build
npm run electron:dev
```

### 3. Previsualizar la pantalla de configuración automática

```powershell
cd frontend
npm run electron:setup-preview
```

### 4. Generar instalador liviano de Windows

```powershell
cd frontend
npm run electron:installer
```

El instalador se genera en `frontend/dist-electron/` sin incluir `python-embed`, `ffmpeg.exe` ni caché personal; al abrirse por primera vez en otro PC, el asistente descarga y verifica todo automáticamente en `%APPDATA%\Karaoke Studio\runtime`.

---

## 📁 Estructura

```text
karaoke-app/
├── backend/
│   ├── config.py        ← Rutas centralizadas y detección de ffmpeg
│   ├── main.py          ← API FastAPI (no bloqueante)
│   ├── downloader.py    ← Búsqueda y descarga con yt-dlp
│   ├── lyrics.py        ← LRCLIB con scoring por duración y parser LRC
│   ├── separator.py     ← Separación de voces con Demucs (htdemucs)
│   ├── transcriber.py   ← Whisper sobre voz aislada + timestamps por palabra
│   ├── pitcher.py       ← Cambio de tono con FFmpeg rubberband
│   ├── setup_models.py  ← Pre-descarga de modelos IA para el asistente
│   ├── verify_env.py    ← Verificación de entorno, GPU y FFmpeg
│   └── requirements.txt
└── frontend/
    ├── electron.js      ← Proceso principal + healthcheck + TV IPC
    ├── setupManager.js  ← Instalador automático (uv, Python 3.12, CUDA/CPU, FFmpeg)
    ├── preload.js       ← Puente IPC seguro
    └── src/
        ├── App.jsx
        ├── SetupWizard.jsx
        ├── Search.jsx
        ├── Player.jsx
        ├── Queue.jsx
        ├── TVDisplay.jsx
        ├── Settings.jsx
        └── styles.css
```
