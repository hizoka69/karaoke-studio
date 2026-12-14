# 🎤 Karaoke Studio — Fase 1

App de karaoke personal con búsqueda en tiempo real, descarga de audio y letras sincronizadas.

---

## ✅ Requisitos previos

- Python 3.10+
- Node.js 18+
- **ffmpeg** instalado en el sistema (necesario para yt-dlp)

### Instalar ffmpeg

**Windows:**
```
winget install ffmpeg
```
O descárgalo desde https://ffmpeg.org/download.html y agrégalo al PATH.

**Mac:**
```
brew install ffmpeg
```

**Linux:**
```
sudo apt install ffmpeg
```

---

## 🚀 Instalación y arranque

### 1. Backend (Python)

```bash
cd backend
pip install -r requirements.txt
python main.py
```

El servidor queda corriendo en: **http://localhost:8000**

### 2. Frontend (React)

Abre otra terminal:

```bash
cd frontend
npm install
npm run dev
```

La app queda en: **http://localhost:3000**

---

## 🎯 Cómo usar

1. Abre **http://localhost:3000** en el navegador
2. Escribe el nombre de una canción o artista
3. Haz clic en el resultado que quieras
4. Espera la descarga (primera vez ~10 segundos)
5. ¡Canta con la letra sincronizada en pantalla!

> 💡 La segunda vez que abras la misma canción carga **instantáneo** (caché local)

---

## 📁 Estructura

```
karaoke-app/
├── backend/
│   ├── main.py          ← Servidor FastAPI
│   ├── downloader.py    ← Descarga con yt-dlp
│   ├── lyrics.py        ← Letras de LRCLIB
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── App.jsx      ← App principal
│       ├── Search.jsx   ← Buscador
│       ├── Player.jsx   ← Reproductor + letras
│       └── styles.css   ← Diseño
└── cache/
    ├── audio/           ← MP3 descargados
    └── lyrics/          ← Letras guardadas
```

---

## 🛣️ Próximas fases

- **Fase 2:** Separación de voces con IA (Demucs) → pista sin voces
- **Fase 3:** Detección de tono de tu voz, puntuación karaoke

---

## 🔧 API del backend

| Endpoint | Descripción |
|----------|-------------|
| `GET /search?q=...` | Busca canciones en YouTube |
| `POST /download` | Descarga y cachea una canción |
| `GET /lyrics?artist=...&title=...` | Obtiene letra sincronizada |
| `GET /audio/{filename}` | Sirve el audio descargado |
| `GET /cached` | Lista canciones en caché |
