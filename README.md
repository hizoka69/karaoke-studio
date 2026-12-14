<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-white.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/logo-black.svg">
  <img src="docs/logo-white.svg" width="128" alt="Karaoke Studio logo">
</picture>

# Karaoke Studio

**Cualquier canción de YouTube, convertida en karaoke profesional con IA local.**

*Sin suscripciones, sin catálogos limitados y sin depender de servidores externos.
Busca un tema, separa la voz con Demucs, sincroniza o transcribe la letra palabra por palabra y canta a 60 FPS en tu PC o TV.*

[![Descargar para Windows](https://img.shields.io/badge/Descargar-KaraokeStudio_Setup.exe-0891b2?style=for-the-badge)](https://github.com/hizoka69/karaoke-studio/releases/latest)

![Última versión](https://img.shields.io/github/v/release/hizoka69/karaoke-studio?color=06b6d4&label=versi%C3%B3n)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-31-47848F?logo=electron&logoColor=white)
![IA Local](https://img.shields.io/badge/IA_Local-CUDA_%7C_CPU-76B900?logo=nvidia&logoColor=white)
![Licencia](https://img.shields.io/badge/licencia-MIT-blue)

</div>

---

<p align="center">
  <img src="docs/screenshot.jpg" alt="Karaoke Studio reproduciendo una canción con letra sincronizada" width="900">
  <br><sub>Reproductor con separación de voces, Voz Guía, cambio de tono y letras sincronizadas a 60 FPS.</sub>
</p>

## El problema

Montar un karaoke decente en casa o en una junta suele terminar siempre igual:

```text
YouTube "Karaoke" genérico      <- pistas MIDI antiguas, tonos incómodos o falta tu canción
Apps de karaoke de pago         <- suscripciones mensuales y catálogos incompletos
Canciones nuevas o indie        <- sin archivo LRC sincronizado ni versión instrumental
Proyectos de IA en GitHub       <- instaladores de 4 GB, Python roto, CUDA manual y FFmpeg aparte
```

**Karaoke Studio** junta todo en una sola aplicación de escritorio para Windows, con un instalador liviano (~70 MB) que configura el motor de IA automáticamente la primera vez que lo abres.

## Qué hace

| Función | Detalle |
|---|---|
| **Búsqueda directa en YouTube** | Busca y descarga audio en tiempo real con `yt-dlp[default]` + `Deno`, con caché local instantánea para la segunda reproducción. |
| **Quita voces IA (Demucs)** | Separa instrumental y pista vocal usando `htdemucs` con aceleración NVIDIA CUDA o modo CPU automático. |
| **Mezclador de Voz Guía** | Slider de **0% a 100%** en tiempo real sobre la pista vocal aislada, ideal si necesitas apoyo en un verso difícil. |
| **Letras oficiales (LRCLIB)** | Limpia títulos ruidosos de YouTube, intenta búsqueda invertida y empareja la letra correcta por duración exacta. |
| **faster-whisper + Alineación IA** | Si no hay tiempos sincronizados, transcribe sobre la voz aislada (`CTranslate2`, 3-4x más rápido) o alinea la letra oficial de LRCLIB palabra por palabra. |
| **Sincronización a 60 FPS** | Resaltado fluido palabra por palabra y ajuste manual de desfase (`±0.25s`) guardado por canción. |
| **Cambio de tono sin desfase** | Transpone hasta **±6 semitonos** con `FFmpeg librubberband` manteniendo velocidad, sincronización y afinando también la Voz Guía. |
| **Modo Bar / Cola + Pantalla TV** | Proyecta las letras en pantalla completa en tu monitor externo o TV con nombre del cantante, nombre del local y cuenta regresiva automática. |
| **Instalación automatizada** | Al abrirlo por primera vez, detecta tu GPU/CPU e instala Python 3.12 (`uv`), PyTorch, FFmpeg, Deno y modelos sin tocar la terminal. |

## Cómo funciona por dentro

Karaoke Studio corre 100% en tu máquina con una arquitectura separada en **Electron + React** (interfaz) y **FastAPI** (motor de audio e IA local en `127.0.0.1:8765`):

```mermaid
flowchart LR
    A["YouTube (yt-dlp + Deno)"] --> B["Audio local en caché (.mp3)"]
    B --> C["Demucs htdemucs (CUDA / CPU)"]
    C --> D["Instrumental (_karaoke.mp3)"]
    C --> E["Voz aislada (_vocals.mp3)"]
    B --> F["LRCLIB (búsqueda por duración)"]
    F -- "Con tiempos LRC" --> I["Reproductor 60 FPS + Pantalla TV"]
    F -- "Solo texto plano" --> G["Alineación forzada (aligner.py)"]
    F -- "Sin letra" --> H["faster-whisper sobre voz aislada"]
    E --> H
    H --> G
    G --> I
    H --> I
    D --> J["FFmpeg librubberband (±6 semitonos)"]
    E --> J
    J --> I
```

## Configuración automatizada (sin saber programar)

> [!IMPORTANT]
> El instalador `KaraokeStudio-Setup.exe` pesa alrededor de **70 MB** porque no empaqueta gigabytes innecesarios. En el **primer inicio**, el asistente automático prepara todo de forma aislada dentro de `%APPDATA%\Karaoke Studio\runtime` sin tocar el Python ni el sistema del usuario.

| Paso | Qué instala automáticamente | Detalle |
|---|---|---|
| **1. Entorno Python** | `uv` + Python 3.12 aislado | Usa `--python-preference only-managed` para evitar conflictos con otros Python del sistema. |
| **2. Motor IA y binarios** | PyTorch (`cu121` o `cpu`), Demucs, `faster-whisper`, `yt-dlp[default]`, `ffmpeg`, `ffprobe` y `deno` | Detecta automáticamente GPU NVIDIA mediante `nvidia-smi`; si no hay GPU NVIDIA, instala la versión CPU. |
| **3. Modelos de IA** | `htdemucs` + `faster-whisper` (`medium`) | Se descargan una sola vez en caché local para uso inmediato y offline. |
| **4. Verificación** | `verify_env.py` | Comprueba GPU/CUDA, librerías de IA, `ffmpeg` con filtro `rubberband` y `ffprobe` antes de abrir la app. |

## Cómo empezar

### Opción A: instalador para Windows (recomendado)

1. Descarga el último **`KaraokeStudio-Setup-*.exe`** desde la página de [Releases](https://github.com/hizoka69/karaoke-studio/releases/latest).
2. Ejecuta el instalador y abre **Karaoke Studio**.
3. Espera a que el asistente automático complete los 4 pasos en el primer inicio (solo ocurre una vez).

> [!NOTE]
> Como el ejecutable es independiente y no tiene firma digital comercial, Windows SmartScreen puede mostrar *"Windows protegió su PC"* o *"Editor desconocido"*. Haz clic en **Más información > Ejecutar de todas formas**. Si prefieres auditar o correr el código directamente, usa la opción B.

### Opción B: desde código fuente (desarrollo)

Requiere **Python 3.12** y **Node.js 20+**.

```powershell
git clone https://github.com/hizoka69/karaoke-studio.git
cd karaoke-studio
```

**1. Backend (FastAPI + IA):**

```powershell
cd backend
pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu121
# Si no tienes GPU NVIDIA, cambia /cu121 por /cpu
pip install -r requirements.txt
python start.py
```

El servidor local corre en `http://127.0.0.1:8765`.

**2. Frontend + Electron:**

```powershell
cd frontend
npm install
npm run build
npm run electron:dev
```

### Compilar tu propio instalador `.exe`

```powershell
cd frontend
npm run electron:installer
```

Genera `frontend/dist-electron/KaraokeStudio-Setup-<versión>.exe` listo para distribuir. Cada push de un tag `v*` también compila y publica el Release automáticamente mediante [.github/workflows/release.yml](.github/workflows/release.yml).

> [!TIP]
> Para previsualizar o probar el asistente de primera instalación sin borrar tu entorno local, ejecuta `npm run electron:setup-preview` dentro de `frontend/`.

## Atajos de teclado

| Tecla | Acción |
|---|---|
| `Espacio` | Reproducir / Pausar |
| `Izquierda` / `Derecha` | Retroceder / Adelantar 5 segundos |
| `Arriba` / `Abajo` | Subir / Bajar volumen |
| `F` | Activar o salir de pantalla completa |
| `Esc` | Salir de pantalla completa o cerrar paneles |

## Estructura del proyecto

```text
karaoke-studio/
├── .github/workflows/
│   └── release.yml          Compilación y publicación automática del .exe por tags v*
├── backend/
│   ├── config.py            Rutas de caché, FFmpeg/FFprobe y entorno de subprocesos
│   ├── start.py             Arranque UTF-8 de Uvicorn
│   ├── main.py              API FastAPI (búsqueda, audio, cola, ajustes, historial)
│   ├── downloader.py        Búsqueda y descarga de audio desde YouTube (yt-dlp)
│   ├── lyrics.py            Cliente LRCLIB con limpieza de títulos, scoring y parser LRC
│   ├── separator.py         Separación de voces e instrumental con Demucs (htdemucs)
│   ├── transcriber.py       Motor faster-whisper (CTranslate2 CUDA/CPU) + carga de DLLs
│   ├── aligner.py           Alineación forzada fonética para letras oficiales sin tiempos
│   ├── pitcher.py           Cambio de tono (±6 semitonos) con FFmpeg librubberband
│   ├── setup_models.py      Pre-descarga de modelos con progreso estructurado
│   ├── verify_env.py        Verificación de runtime, GPU, librerías, FFmpeg y FFprobe
│   └── requirements.txt
├── frontend/
│   ├── electron.js          Proceso principal, instancia única, backend lifecycle y TV IPC
│   ├── setupManager.js      Instalador automático (uv, Python 3.12, PyTorch, FFmpeg, Deno)
│   ├── preload.js           Puente IPC seguro
│   ├── public/              logo.svg e icon.ico
│   └── src/
│       ├── App.jsx          Estado global, sincronización 60 FPS, atajos y updater
│       ├── SetupWizard.jsx  Pantalla de configuración automática de 4 pasos
│       ├── Search.jsx       Buscador YouTube, historial y selector de cola
│       ├── Player.jsx       Reproductor karaoke, Voz Guía, tono, sync y alineación IA
│       ├── Queue.jsx        Panel de cola / Modo Bar
│       ├── TVDisplay.jsx    Proyección en segunda pantalla / TV
│       ├── Settings.jsx     Temas, modelos Whisper, caché, mantenimiento y créditos
│       ├── Icons.jsx        Colección de íconos vectoriales SVG
│       └── styles.css
└── docs/
    ├── logo-white.svg       Logo HZZ blanco (modo oscuro)
    ├── logo-black.svg       Logo HZZ negro (modo claro)
    └── screenshot.jpg       Captura del reproductor
```

## Preguntas frecuentes

<details>
<summary><b>¿Necesito tarjeta gráfica NVIDIA para usarlo?</b></summary>

No es obligatoria. Si tienes GPU NVIDIA, el instalador configura automáticamente PyTorch con CUDA y la separación/transcripción toma pocos segundos. Si no tienes GPU NVIDIA, instala el modo CPU y funciona igual, solo que procesar cada canción nueva tomará un poco más de tiempo (luego queda guardada en caché para abrir al instante).
</details>

<details>
<summary><b>¿Cuánto pesa realmente en disco después de la primera configuración?</b></summary>

El instalador inicial pesa ~70 MB. Al abrirlo por primera vez, el entorno de IA local ocupa entre ~2.5 GB (modo CPU) y ~4.5 GB (modo NVIDIA CUDA) dentro de `%APPDATA%\Karaoke Studio\runtime`, incluyendo Python 3.12, PyTorch, FFmpeg, Deno y los modelos de Demucs y faster-whisper.
</details>

<details>
<summary><b>¿Qué hago si YouTube deja de descargar canciones algún día?</b></summary>

YouTube cambia sus reglas con frecuencia. En **Ajustes > Mantenimiento** hay un botón de **Actualizar yt-dlp** con un solo clic que actualiza el motor de descargas y reinicia el servidor interno automáticamente.
</details>

<details>
<summary><b>¿Se envían mis canciones o datos a algún servidor?</b></summary>

No. Todo el procesamiento de audio, separación de voces, cambio de tono y transcripción ocurre 100% de forma local en tu PC. La app solo se conecta a internet para buscar/descargar desde YouTube, consultar letras públicas en LRCLIB y revisar si hay una nueva versión en GitHub Releases.
</details>

## Licencia

[MIT](LICENSE) — Libre para usar, estudiar, modificar y compartir manteniendo el aviso de autoría.

---

<div align="center">
<br>
<sub>Diseñado y desarrollado por <b>Joaquín Alonso Hernández Castro (Hizoka)</b>.</sub>
</div>
