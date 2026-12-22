const { spawn, execFileSync } = require('child_process')
const fs = require('fs')
const http = require('http')
const https = require('https')
const path = require('path')

const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'
const IS_LINUX = process.platform === 'linux'

const UV_WIN_URL =
  'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip'
const FFMPEG_WIN_URL =
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'
const DENO_WIN_URL =
  'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip'

function getPlatformBinaries(arch = process.arch) {
  if (IS_WIN) {
    return {
      uvUrl: UV_WIN_URL,
      uvArchive: 'uv.zip',
      uvName: 'uv.exe',
      ffmpegBundleUrl: FFMPEG_WIN_URL,
      ffmpegBundleArchive: 'ffmpeg.zip',
      ffmpegUrls: null,
      ffprobeUrls: null,
      ffmpegName: 'ffmpeg.exe',
      ffprobeName: 'ffprobe.exe',
      denoUrl: DENO_WIN_URL,
      denoName: 'deno.exe',
    }
  }

  const isArm64 = arch === 'arm64'

  if (IS_LINUX) {
    return {
      // Static musl build works across any Linux distro/glibc version on virgin PCs
      uvUrl: isArm64
        ? 'https://github.com/astral-sh/uv/releases/latest/download/uv-aarch64-unknown-linux-musl.tar.gz'
        : 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-unknown-linux-musl.tar.gz',
      uvArchive: 'uv.tar.gz',
      uvName: 'uv',
      ffmpegBundleUrl: isArm64
        ? 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz'
        : 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz',
      ffmpegBundleArchive: 'ffmpeg.tar.xz',
      ffmpegUrls: null,
      ffprobeUrls: null,
      ffmpegName: 'ffmpeg',
      ffprobeName: 'ffprobe',
      denoUrl: isArm64
        ? 'https://github.com/denoland/deno/releases/latest/download/deno-aarch64-unknown-linux-gnu.zip'
        : 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip',
      denoName: 'deno',
    }
  }

  return {
    uvUrl: isArm64
      ? 'https://github.com/astral-sh/uv/releases/latest/download/uv-aarch64-apple-darwin.tar.gz'
      : 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-apple-darwin.tar.gz',
    uvArchive: 'uv.tar.gz',
    uvName: 'uv',
    ffmpegBundleUrl: null,
    ffmpegBundleArchive: null,
    ffmpegUrls: isArm64
      ? [
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/snapshot/ffmpeg.zip',
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip',
        ]
      : [
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffmpeg.zip',
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/snapshot/ffmpeg.zip',
        ],
    ffprobeUrls: isArm64
      ? [
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/snapshot/ffprobe.zip',
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffprobe.zip',
        ]
      : [
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffprobe.zip',
          'https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/snapshot/ffprobe.zip',
        ],
    ffmpegName: 'ffmpeg',
    ffprobeName: 'ffprobe',
    denoUrl: isArm64
      ? 'https://github.com/denoland/deno/releases/latest/download/deno-aarch64-apple-darwin.zip'
      : 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-apple-darwin.zip',
    denoName: 'deno',
  }
}

const CORE_PACKAGES = [
  'fastapi>=0.115.0',
  'uvicorn>=0.30.0',
  'python-multipart>=0.0.9',
  'requests>=2.32.0',
  'yt-dlp[default]>=2026.0.0',
  'demucs>=4.0.1',
  'faster-whisper>=1.1.0',
  'soundfile>=0.12.1',
]

function getRuntimeLayout(userDataDir, backendDir, isPackaged) {
  const runtimeDir = path.join(userDataDir, 'runtime')
  const binDir = path.join(runtimeDir, 'bin')
  const venvDir = path.join(runtimeDir, 'venv')
  const cacheDir = isPackaged
    ? path.join(userDataDir, 'cache')
    : path.resolve(backendDir, '..', 'cache')

  return {
    runtimeDir,
    binDir,
    venvDir,
    cacheDir,
    uvExe: path.join(binDir, IS_WIN ? 'uv.exe' : 'uv'),
    ffmpegExe: path.join(binDir, IS_WIN ? 'ffmpeg.exe' : 'ffmpeg'),
    ffprobeExe: path.join(binDir, IS_WIN ? 'ffprobe.exe' : 'ffprobe'),
    denoExe: path.join(binDir, IS_WIN ? 'deno.exe' : 'deno'),
    managedPythonExe: IS_WIN
      ? path.join(venvDir, 'Scripts', 'python.exe')
      : path.join(venvDir, 'bin', 'python3'),
    stateFile: path.join(runtimeDir, 'runtime-state.json'),
  }
}

function ffmpegHasRubberband(ffmpegCmd) {
  try {
    const out = execFileSync(ffmpegCmd, ['-hide_banner', '-filters'], {
      encoding: 'utf-8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    })
    return typeof out === 'string' && out.includes('rubberband')
  } catch {
    return false
  }
}

function getPythonCudaLibDirs(pythonExe) {
  if (!IS_LINUX || !pythonExe) return []
  const dirs = []
  try {
    // Expected layout: <venv>/bin/python3 -> <venv>/lib/python3.*/site-packages
    const venvRoot = path.resolve(path.dirname(pythonExe), '..')
    const libRoot = path.join(venvRoot, 'lib')
    if (!fs.existsSync(libRoot)) return []

    const pyDirs = fs
      .readdirSync(libRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('python'))
      .map((d) => path.join(libRoot, d.name, 'site-packages'))

    for (const sp of pyDirs) {
      if (!fs.existsSync(sp)) continue
      const torchLib = path.join(sp, 'torch', 'lib')
      if (fs.existsSync(torchLib)) dirs.push(torchLib)

      const ct2Libs = path.join(sp, 'ctranslate2.libs')
      if (fs.existsSync(ct2Libs)) dirs.push(ct2Libs)

      const nvidiaRoot = path.join(sp, 'nvidia')
      if (fs.existsSync(nvidiaRoot)) {
        for (const entry of fs.readdirSync(nvidiaRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue
          const nvLib = path.join(nvidiaRoot, entry.name, 'lib')
          if (fs.existsSync(nvLib)) dirs.push(nvLib)
        }
      }
    }
  } catch {
    // Non-fatal: CPU fallback still works
  }
  return [...new Set(dirs)]
}

function findAvailableFfmpeg(layout, backendDir) {
  if (fs.existsSync(layout.ffmpegExe) && fs.existsSync(layout.ffprobeExe)) {
    return layout.ffmpegExe
  }
  const localFf = path.join(backendDir, IS_WIN ? 'ffmpeg.exe' : 'ffmpeg')
  const localFp = path.join(backendDir, IS_WIN ? 'ffprobe.exe' : 'ffprobe')
  if (fs.existsSync(localFf) && fs.existsSync(localFp) && ffmpegHasRubberband(localFf)) {
    return localFf
  }
  const extraPaths = IS_MAC ? ['/opt/homebrew/bin', '/usr/local/bin'] : []
  for (const dir of extraPaths) {
    const ff = path.join(dir, 'ffmpeg')
    const fp = path.join(dir, 'ffprobe')
    if (fs.existsSync(ff) && fs.existsSync(fp) && ffmpegHasRubberband(ff)) return ff
  }
  try {
    execFileSync('ffprobe', ['-version'], { windowsHide: true, stdio: 'ignore', timeout: 3000 })
    if (ffmpegHasRubberband('ffmpeg')) return 'ffmpeg'
  } catch {
    return null
  }
  return null
}

function hasDenoRuntime(layout) {
  if (fs.existsSync(layout.denoExe)) return true
  if (IS_MAC) {
    for (const p of ['/opt/homebrew/bin/deno', '/usr/local/bin/deno']) {
      if (fs.existsSync(p)) return true
    }
  }
  try {
    execFileSync('deno', ['--version'], { windowsHide: true, stdio: 'ignore', timeout: 3000 })
    return true
  } catch {
    return false
  }
}

function readRuntimeState(stateFile) {
  try {
    if (!fs.existsSync(stateFile)) return null
    return JSON.parse(fs.readFileSync(stateFile, 'utf-8'))
  } catch {
    return null
  }
}

function resolveRuntime(layout, backendDir, isPackaged) {
  const forceSetup =
    process.env.KARAOKE_FORCE_SETUP === '1' || process.argv.includes('--setup')
  const state = readRuntimeState(layout.stateFile)

  if (!forceSetup && state?.verified && state?.pythonExe && fs.existsSync(state.pythonExe)) {
    return {
      ready: true,
      mode: 'managed',
      pythonExe: state.pythonExe,
      ffmpegPath: findAvailableFfmpeg(layout, backendDir) || state.ffmpegPath || 'ffmpeg',
      state,
    }
  }

  // Fallback for local dev or legacy bundled python-embed / venv312
  if (!forceSetup) {
    const embedPy = path.join(backendDir, 'python-embed', IS_WIN ? 'python.exe' : 'python3')
    const venvPy = IS_WIN
      ? path.join(backendDir, 'venv312', 'Scripts', 'python.exe')
      : path.join(backendDir, 'venv312', 'bin', 'python3')
    const localPy = fs.existsSync(embedPy)
      ? embedPy
      : !isPackaged && fs.existsSync(venvPy)
      ? venvPy
      : null

    if (localPy) {
      return {
        ready: true,
        mode: 'local',
        pythonExe: localPy,
        ffmpegPath: findAvailableFfmpeg(layout, backendDir) || 'ffmpeg',
        state: null,
      }
    }
  }

  return {
    ready: false,
    mode: 'needs-setup',
    pythonExe: null,
    ffmpegPath: findAvailableFfmpeg(layout, backendDir),
    state,
  }
}

function detectHardware() {
  if (IS_MAC) {
    let chipName = ''
    try {
      chipName = execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], {
        encoding: 'utf-8',
        timeout: 3000,
      }).trim()
    } catch {}

    if (process.arch === 'arm64') {
      return {
        hasNvidia: false,
        hasMps: true,
        platform: 'darwin',
        arch: 'arm64',
        gpuName: chipName || 'Apple Silicon',
        driver: '',
        torchVariant: 'mps',
        label: `${chipName || 'Apple Silicon'} (Apple Metal MPS)`,
      }
    }

    return {
      hasNvidia: false,
      hasMps: false,
      platform: 'darwin',
      arch: process.arch,
      gpuName: null,
      driver: '',
      torchVariant: 'mac-x64-cpu',
      label: `${chipName || 'Mac Intel'} (CPU)`,
    }
  }

  if (IS_LINUX && process.arch === 'arm64') {
    return {
      hasNvidia: false,
      hasMps: false,
      platform: 'linux',
      arch: 'arm64',
      gpuName: null,
      driver: '',
      torchVariant: 'linux-arm64-cpu',
      label: 'Linux ARM64 (CPU)',
    }
  }

  try {
    const out = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,driver_version', '--format=csv,noheader'],
      { windowsHide: true, encoding: 'utf-8', timeout: 4000 }
    ).trim()
    const firstLine = out.split(/\r?\n/)[0] || ''
    const [gpuName, driver] = firstLine.split(',').map((s) => s.trim())
    if (gpuName) {
      const driverMajor = parseInt(String(driver || '').split('.')[0], 10) || 0
      // CUDA 12.1 requires NVIDIA driver >= 525 (Linux) / >= 527 (Windows)
      if (driverMajor > 0 && driverMajor < 525) {
        return {
          hasNvidia: false,
          hasMps: false,
          platform: process.platform,
          arch: process.arch,
          gpuName,
          driver: driver || '',
          torchVariant: 'cpu',
          label: `${gpuName} (driver ${driver} antiguo — modo CPU)`,
        }
      }
      return {
        hasNvidia: true,
        hasMps: false,
        platform: process.platform,
        arch: process.arch,
        gpuName,
        driver: driver || '',
        torchVariant: 'cu121',
        label: `${gpuName} (CUDA)`,
      }
    }
  } catch {
    // No NVIDIA GPU or nvidia-smi unavailable
  }

  return {
    hasNvidia: false,
    hasMps: false,
    platform: process.platform,
    arch: process.arch,
    gpuName: null,
    driver: '',
    torchVariant: 'cpu',
    label: 'CPU (sin GPU NVIDIA detectada)',
  }
}

function downloadFile(url, destPath, onProgress, redirectsLeft = 6) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    const tmpPath = `${destPath}.part`
    const client = url.startsWith('https:') ? https : http

    const req = client.get(
      url,
      { headers: { 'User-Agent': 'Kantora-Setup/1.0' } },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume()
          const nextUrl = new URL(res.headers.location, url).toString()
          downloadFile(nextUrl, destPath, onProgress, redirectsLeft - 1)
            .then(resolve)
            .catch(reject)
          return
        }

        if (res.statusCode !== 200) {
          res.resume()
          reject(new Error(`Error HTTP ${res.statusCode} al descargar ${url}`))
          return
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10) || 0
        let receivedBytes = 0
        let lastEmit = 0

        const file = fs.createWriteStream(tmpPath)
        res.on('data', (chunk) => {
          receivedBytes += chunk.length
          const now = Date.now()
          if (onProgress && now - lastEmit > 150) {
            lastEmit = now
            const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0
            onProgress({ receivedBytes, totalBytes, percent })
          }
        })

        res.pipe(file)

        file.on('finish', () => {
          file.close(() => {
            try {
              if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
              fs.renameSync(tmpPath, destPath)
              if (onProgress) onProgress({ receivedBytes, totalBytes, percent: 100 })
              resolve(destPath)
            } catch (err) {
              reject(err)
            }
          })
        })

        file.on('error', (err) => {
          try { fs.unlinkSync(tmpPath) } catch {}
          reject(err)
        })
      }
    )

    req.on('error', (err) => {
      try { fs.unlinkSync(tmpPath) } catch {}
      reject(err)
    })

    req.setTimeout(60000, () => {
      req.destroy(new Error(`Timeout descargando ${url}`))
    })
  })
}

function runCommandStreaming(exe, args, options = {}, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      windowsHide: true,
      ...options,
    })

    let stdoutBuf = ''
    let stderrBuf = ''

    const handleChunk = (chunk, isStderr) => {
      const text = chunk.toString('utf-8')
      if (isStderr) stderrBuf += text
      else stdoutBuf += text

      const lines = text.split(/\r?\n/)
      for (const raw of lines) {
        const line = raw.trim()
        if (line && onLine) onLine(line, isStderr)
      }
    }

    child.stdout?.on('data', (d) => handleChunk(d, false))
    child.stderr?.on('data', (d) => handleChunk(d, true))
    child.on('error', (err) => reject(err))
    child.on('close', (code) => {
      if (code === 0) resolve({ code, stdout: stdoutBuf, stderr: stderrBuf })
      else {
        const tail = (stderrBuf || stdoutBuf).trim().slice(-600)
        reject(new Error(`Comando falló (código ${code}): ${tail || exe}`))
      }
    })
  })
}

async function downloadFileWithFallback(urls, destPath, onProgress) {
  let lastErr = null
  for (const url of urls) {
    try {
      return await downloadFile(url, destPath, onProgress)
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr || new Error('No se pudo descargar el archivo desde ninguna fuente')
}

function makeExecutable(filePath) {
  if (IS_WIN) return
  try {
    fs.chmodSync(filePath, 0o755)
  } catch {}
  if (IS_MAC) {
    try {
      execFileSync('xattr', ['-d', 'com.apple.quarantine', filePath], {
        stdio: 'ignore',
        timeout: 3000,
      })
    } catch {}
  }
}

async function extractArchive(archivePath, destDir, onLine, pythonExe = null) {
  fs.mkdirSync(destDir, { recursive: true })
  if (IS_WIN) {
    const escapedZip = archivePath.replace(/'/g, "''")
    const escapedDest = destDir.replace(/'/g, "''")
    await runCommandStreaming(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$ProgressPreference = 'SilentlyContinue'; Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
      ],
      {},
      onLine
    )
    return
  }

  // On virgin Linux PCs, 'unzip' and 'xz-utils' may not be preinstalled.
  // Once our managed Python 3.12 is available, use its built-in zipfile/tarfile (includes lzma).
  if (pythonExe && fs.existsSync(pythonExe)) {
    const pyExtract = [
      'import sys, zipfile, tarfile',
      'src, dst = sys.argv[1], sys.argv[2]',
      'if src.endswith(".zip"):',
      '    with zipfile.ZipFile(src, "r") as zf: zf.extractall(dst)',
      'else:',
      '    with tarfile.open(src, "r:*") as tf: tf.extractall(dst)',
    ].join('\n')
    await runCommandStreaming(pythonExe, ['-c', pyExtract, archivePath, destDir], {}, onLine)
    return
  }

  if (archivePath.endsWith('.tar.gz') || archivePath.endsWith('.tgz')) {
    await runCommandStreaming('tar', ['-xzf', archivePath, '-C', destDir], {}, onLine)
  } else if (archivePath.endsWith('.tar.xz') || archivePath.endsWith('.txz')) {
    await runCommandStreaming('tar', ['-xJf', archivePath, '-C', destDir], {}, onLine)
  } else {
    await runCommandStreaming('unzip', ['-o', '-q', archivePath, '-d', destDir], {}, onLine)
  }
}

function findFileRecursive(dir, targetName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === '__MACOSX' || entry.name.startsWith('._')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName)
      if (found) return found
    } else if (entry.name.toLowerCase() === targetName.toLowerCase()) {
      return full
    }
  }
  return null
}

function createInitialSteps() {
  return [
    { id: 'python', label: 'Creando el entorno de Python...', status: 'queued' },
    { id: 'deps', label: 'Instalando dependencias...', status: 'queued' },
    { id: 'models', label: 'Descargando modelos...', status: 'queued' },
    { id: 'verify', label: 'Verificando la instalación...', status: 'queued' },
  ]
}

async function runAutomatedSetup(layout, backendDir, emit, options = {}) {
  fs.mkdirSync(layout.runtimeDir, { recursive: true })
  fs.mkdirSync(layout.binDir, { recursive: true })
  fs.mkdirSync(layout.cacheDir, { recursive: true })

  const hardware = detectHardware()
  const bins = getPlatformBinaries(hardware.arch)
  const steps = createInitialSteps()
  let overallPercent = 0
  let currentStep = 1
  let detail = 'Iniciando configuración automática...'

  const log = (text, level = 'info') => {
    emit('log', { text, level, ts: new Date().toLocaleTimeString() })
  }

  const pushState = () => {
    emit('status', {
      currentStep,
      totalSteps: steps.length,
      overallPercent: Math.max(0, Math.min(100, Math.round(overallPercent))),
      detail,
      steps: steps.map((s) => ({ ...s })),
      hardware,
    })
  }

  const setStepStatus = (index, status) => {
    steps[index].status = status
    currentStep = index + 1
    pushState()
  }

  log(`Hardware detectado: ${hardware.label}`)
  log(`Directorio de runtime: ${layout.runtimeDir}`)
  pushState()

  // Allow reusing an already-working local dev Python if requested (preview/repair mode)
  let pythonExe = layout.managedPythonExe
  const reuseLocal = Boolean(options.reuseLocalPython && options.localPythonExe && fs.existsSync(options.localPythonExe))

  // ─── STEP 1: Python environment ────────────────────────
  try {
    setStepStatus(0, 'running')

    if (reuseLocal) {
      pythonExe = options.localPythonExe
      detail = 'Usando entorno Python local existente...'
      overallPercent = 22
      log(`Reutilizando Python local: ${pythonExe}`)
      pushState()
    } else {
      if (!fs.existsSync(layout.uvExe)) {
        detail = 'Descargando gestor rápido de Python (uv)...'
        log(`Descargando uv desde ${bins.uvUrl}`)
        pushState()

        const uvArchivePath = path.join(layout.runtimeDir, bins.uvArchive)
        const uvTmp = path.join(layout.runtimeDir, 'uv_extract')
        await downloadFile(bins.uvUrl, uvArchivePath, ({ percent }) => {
          overallPercent = Math.round(percent * 0.08)
          detail = `Descargando gestor de Python (uv)... ${percent}%`
          pushState()
        })

        detail = 'Extrayendo gestor de Python...'
        pushState()
        await extractArchive(uvArchivePath, uvTmp, (l) => log(l))
        const foundUv = findFileRecursive(uvTmp, bins.uvName)
        if (!foundUv) throw new Error(`No se encontró ${bins.uvName} dentro del archivo descargado`)
        fs.copyFileSync(foundUv, layout.uvExe)
        makeExecutable(layout.uvExe)
        fs.rmSync(uvTmp, { recursive: true, force: true })
        fs.rmSync(uvArchivePath, { force: true })
        log(`uv listo en ${layout.uvExe}`)
      }

      detail = 'Instalando Python 3.12 aislado...'
      overallPercent = 12
      pushState()
      await runCommandStreaming(
        layout.uvExe,
        ['python', 'install', '3.12'],
        { env: { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(layout.runtimeDir, 'python-bin') } },
        (l) => log(l)
      )

      if (!fs.existsSync(layout.managedPythonExe)) {
        detail = 'Creando entorno virtual de Python...'
        overallPercent = 20
        pushState()
        await runCommandStreaming(
          layout.uvExe,
          ['venv', layout.venvDir, '--python', '3.12', '--python-preference', 'only-managed', '--seed'],
          { env: { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(layout.runtimeDir, 'python-bin') } },
          (l) => log(l)
        )
      }
      pythonExe = layout.managedPythonExe
    }

    overallPercent = 25
    setStepStatus(0, 'done')
  } catch (err) {
    setStepStatus(0, 'error')
    log(`Error en paso 1: ${err.message}`, 'error')
    throw err
  }

  // ─── STEP 2: Dependencies (PyTorch CUDA/CPU + Core + FFmpeg) ───
  try {
    setStepStatus(1, 'running')

    if (!reuseLocal) {
      const constraintsPath = path.join(layout.runtimeDir, 'torch-constraints.txt')

      if (IS_MAC || hardware.torchVariant === 'linux-arm64-cpu') {
        const isMacIntel = hardware.torchVariant === 'mac-x64-cpu'
        const isLinuxArm64 = hardware.torchVariant === 'linux-arm64-cpu'
        const torchPkgs = isMacIntel
          ? ['torch==2.2.2', 'torchaudio==2.2.2', 'numpy<2']
          : ['torch==2.5.1', 'torchaudio==2.5.1']

        detail = hardware.hasMps
          ? `Instalando PyTorch con aceleración Apple Metal (${hardware.gpuName})...`
          : isLinuxArm64
          ? 'Instalando PyTorch para Linux ARM64 (modo CPU)...'
          : 'Instalando PyTorch para Mac Intel (modo CPU)...'
        overallPercent = 30
        pushState()
        log(`Instalando PyTorch (${hardware.torchVariant}) desde PyPI: ${torchPkgs.join(', ')}`)

        await runCommandStreaming(
          layout.uvExe,
          ['pip', 'install', '--python', pythonExe, ...torchPkgs],
          {},
          (l) => log(l)
        )

        detail = 'Instalando FastAPI, yt-dlp, Demucs y faster-whisper...'
        overallPercent = 48
        pushState()
        log('Instalando librerías base de Kantora (protegiendo versión de PyTorch)...')

        const constraintsContent = isMacIntel
          ? 'torch==2.2.2\ntorchaudio==2.2.2\nnumpy<2\n'
          : 'torch==2.5.1\ntorchaudio==2.5.1\n'
        fs.writeFileSync(constraintsPath, constraintsContent, 'utf-8')

        // Intel Mac and Linux ARM64 use demucs==4.0.1 (pure Python) to avoid missing Rust 'sphn' wheels
        const compatPackages =
          isMacIntel || isLinuxArm64
            ? CORE_PACKAGES.map((p) => (p.startsWith('demucs') ? 'demucs==4.0.1' : p))
            : CORE_PACKAGES

        await runCommandStreaming(
          layout.uvExe,
          ['pip', 'install', '--python', pythonExe, '-c', constraintsPath, ...compatPackages],
          {},
          (l) => log(l)
        )
      } else {
        const torchIndex =
          hardware.torchVariant === 'cu121'
            ? 'https://download.pytorch.org/whl/cu121'
            : 'https://download.pytorch.org/whl/cpu'

        detail = hardware.hasNvidia
          ? `Instalando PyTorch con aceleración CUDA (${hardware.gpuName})...`
          : 'Instalando PyTorch (modo CPU)...'
        overallPercent = 30
        pushState()
        log(`Instalando PyTorch (${hardware.torchVariant}) desde ${torchIndex}`)

        await runCommandStreaming(
          layout.uvExe,
          [
            'pip',
            'install',
            '--python',
            pythonExe,
            'torch==2.5.1',
            'torchaudio==2.5.1',
            '--index-url',
            torchIndex,
          ],
          {},
          (l) => log(l)
        )

        detail = 'Instalando FastAPI, yt-dlp, Demucs y faster-whisper...'
        overallPercent = 48
        pushState()
        log('Instalando librerías base de Kantora (protegiendo versión de PyTorch)...')

        // Pin exact PyTorch variant so demucs never overwrites CUDA wheels with CPU PyPI wheels
        const suffix = hardware.torchVariant === 'cu121' ? '+cu121' : '+cpu'
        fs.writeFileSync(
          constraintsPath,
          `torch==2.5.1${suffix}\ntorchaudio==2.5.1${suffix}\n`,
          'utf-8'
        )

        await runCommandStreaming(
          layout.uvExe,
          [
            'pip',
            'install',
            '--python',
            pythonExe,
            '-c',
            constraintsPath,
            '--extra-index-url',
            torchIndex,
            '--index-strategy',
            'unsafe-best-match',
            ...CORE_PACKAGES,
          ],
          {},
          (l) => log(l)
        )
      }
    } else {
      detail = 'Dependencias locales presentes, revisando FFmpeg...'
      overallPercent = 52
      pushState()
    }

    // Ensure FFmpeg & FFprobe are available
    let ffmpegPath = findAvailableFfmpeg(layout, backendDir)
    if (!ffmpegPath) {
      detail = 'Descargando FFmpeg con soporte de tono (librubberband)...'
      overallPercent = 54
      pushState()

      if (bins.ffmpegBundleUrl) {
        log(`Descargando FFmpeg desde ${bins.ffmpegBundleUrl}`)
        const ffArchive = path.join(layout.runtimeDir, bins.ffmpegBundleArchive || 'ffmpeg.zip')
        const ffTmp = path.join(layout.runtimeDir, 'ffmpeg_extract')
        await downloadFile(bins.ffmpegBundleUrl, ffArchive, ({ percent }) => {
          overallPercent = 54 + Math.round(percent * 0.08)
          detail = `Descargando FFmpeg... ${percent}%`
          pushState()
        })

        detail = `Extrayendo ${bins.ffmpegName} y ${bins.ffprobeName}...`
        pushState()
        await extractArchive(ffArchive, ffTmp, (l) => log(l), pythonExe)
        const foundFf = findFileRecursive(ffTmp, bins.ffmpegName)
        const foundProbe = findFileRecursive(ffTmp, bins.ffprobeName)
        if (!foundFf || !foundProbe) {
          throw new Error(`No se encontraron ${bins.ffmpegName} y ${bins.ffprobeName} en el paquete descargado`)
        }
        fs.copyFileSync(foundFf, layout.ffmpegExe)
        fs.copyFileSync(foundProbe, layout.ffprobeExe)
        makeExecutable(layout.ffmpegExe)
        makeExecutable(layout.ffprobeExe)
        fs.rmSync(ffTmp, { recursive: true, force: true })
        fs.rmSync(ffArchive, { force: true })
      } else {
        // macOS: separate notarized static archives for ffmpeg and ffprobe
        log(`Descargando FFmpeg para macOS (${hardware.arch})...`)
        const ffZip = path.join(layout.runtimeDir, 'ffmpeg.zip')
        const ffTmp = path.join(layout.runtimeDir, 'ffmpeg_extract')
        await downloadFileWithFallback(bins.ffmpegUrls, ffZip, ({ percent }) => {
          overallPercent = 54 + Math.round(percent * 0.04)
          detail = `Descargando FFmpeg... ${percent}%`
          pushState()
        })
        await extractArchive(ffZip, ffTmp, (l) => log(l))
        const foundFf = findFileRecursive(ffTmp, bins.ffmpegName)
        if (!foundFf) throw new Error('No se encontró ffmpeg en el archivo descargado')
        fs.copyFileSync(foundFf, layout.ffmpegExe)
        makeExecutable(layout.ffmpegExe)
        fs.rmSync(ffTmp, { recursive: true, force: true })
        fs.rmSync(ffZip, { force: true })

        log(`Descargando FFprobe para macOS (${hardware.arch})...`)
        const fpZip = path.join(layout.runtimeDir, 'ffprobe.zip')
        const fpTmp = path.join(layout.runtimeDir, 'ffprobe_extract')
        await downloadFileWithFallback(bins.ffprobeUrls, fpZip, ({ percent }) => {
          overallPercent = 58 + Math.round(percent * 0.04)
          detail = `Descargando FFprobe... ${percent}%`
          pushState()
        })
        await extractArchive(fpZip, fpTmp, (l) => log(l))
        const foundProbe = findFileRecursive(fpTmp, bins.ffprobeName)
        if (!foundProbe) throw new Error('No se encontró ffprobe en el archivo descargado')
        fs.copyFileSync(foundProbe, layout.ffprobeExe)
        makeExecutable(layout.ffprobeExe)
        fs.rmSync(fpTmp, { recursive: true, force: true })
        fs.rmSync(fpZip, { force: true })
      }

      ffmpegPath = layout.ffmpegExe
      log(`FFmpeg y FFprobe instalados en ${layout.binDir}`)
    } else {
      log(`FFmpeg detectado: ${ffmpegPath}`)
    }

    // Ensure Deno JS runtime is available for yt-dlp YouTube challenge solving on virgin PCs
    if (!hasDenoRuntime(layout)) {
      try {
        detail = 'Descargando motor JS para YouTube (Deno)...'
        overallPercent = 62
        pushState()
        log(`Descargando Deno desde ${bins.denoUrl}`)

        const denoZip = path.join(layout.runtimeDir, 'deno.zip')
        const denoTmp = path.join(layout.runtimeDir, 'deno_extract')
        await downloadFile(bins.denoUrl, denoZip, ({ percent }) => {
          overallPercent = 62 + Math.round(percent * 0.03)
          detail = `Descargando motor JS para YouTube (Deno)... ${percent}%`
          pushState()
        })

        await extractArchive(denoZip, denoTmp, (l) => log(l), pythonExe)
        const foundDeno = findFileRecursive(denoTmp, bins.denoName)
        if (foundDeno) {
          fs.copyFileSync(foundDeno, layout.denoExe)
          makeExecutable(layout.denoExe)
          log(`Deno instalado en ${layout.denoExe}`)
        }
        fs.rmSync(denoTmp, { recursive: true, force: true })
        fs.rmSync(denoZip, { force: true })
      } catch (denoErr) {
        log(`Aviso: no se pudo instalar Deno (${denoErr.message}). YouTube usará modo alternativo.`, 'error')
      }
    } else {
      log('Motor JS (Deno) detectado')
    }

    overallPercent = 65
    setStepStatus(1, 'done')
  } catch (err) {
    setStepStatus(1, 'error')
    log(`Error en paso 2: ${err.message}`, 'error')
    throw err
  }

  // ─── STEP 3: Download AI Models (Demucs + Whisper) ──────
  const ffmpegPath = findAvailableFfmpeg(layout, backendDir) || 'ffmpeg'
  const runtimeBinDirs = [layout.binDir]
  if (ffmpegPath !== 'ffmpeg') {
    const ffDir = path.dirname(ffmpegPath)
    if (!runtimeBinDirs.includes(ffDir)) runtimeBinDirs.unshift(ffDir)
  }
  const extraUnixPaths = IS_MAC ? ['/opt/homebrew/bin', '/usr/local/bin'] : []
  const mergedPath = [
    ...runtimeBinDirs.filter((d) => fs.existsSync(d)),
    process.env.PATH || '',
    ...extraUnixPaths.filter((d) => fs.existsSync(d)),
  ]
    .filter(Boolean)
    .join(path.delimiter)

  const cudaLibDirs = getPythonCudaLibDirs(pythonExe)
  const mergedLdLibraryPath = [
    ...cudaLibDirs,
    process.env.LD_LIBRARY_PATH || '',
  ]
    .filter(Boolean)
    .join(path.delimiter)

  const pyEnv = {
    ...process.env,
    PATH: mergedPath,
    ...(IS_LINUX && mergedLdLibraryPath ? { LD_LIBRARY_PATH: mergedLdLibraryPath } : {}),
    PYTHONUTF8: '1',
    HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
    ...(IS_MAC ? { PYTORCH_ENABLE_MPS_FALLBACK: '1' } : {}),
    KARAOKE_CACHE: layout.cacheDir,
    ...(ffmpegPath !== 'ffmpeg' ? { KARAOKE_FFMPEG: ffmpegPath } : {}),
  }

  try {
    setStepStatus(2, 'running')
    detail = 'Descargando modelos de IA (Demucs y Whisper)...'
    overallPercent = 68
    pushState()

    const modelsScript = path.join(backendDir, 'setup_models.py')
    await runCommandStreaming(pythonExe, [modelsScript], { cwd: backendDir, env: pyEnv }, (line) => {
      if (line.startsWith('@@PROGRESS ')) {
        try {
          const info = JSON.parse(line.slice('@@PROGRESS '.length))
          if (info.detail) detail = info.detail
          if (typeof info.percent === 'number') {
            overallPercent = 65 + Math.round(info.percent * 0.25)
          }
          pushState()
        } catch {}
      }
      log(line)
    })

    overallPercent = 90
    setStepStatus(2, 'done')
  } catch (err) {
    setStepStatus(2, 'error')
    log(`Error en paso 3: ${err.message}`, 'error')
    throw err
  }

  // ─── STEP 4: Verify Installation ────────────────────────
  try {
    setStepStatus(3, 'running')
    detail = 'Verificando librerías, GPU/CPU y FFmpeg...'
    overallPercent = 94
    pushState()

    let verifyReport = null
    const verifyScript = path.join(backendDir, 'verify_env.py')
    await runCommandStreaming(pythonExe, [verifyScript], { cwd: backendDir, env: pyEnv }, (line) => {
      if (line.startsWith('@@VERIFY ')) {
        try {
          verifyReport = JSON.parse(line.slice('@@VERIFY '.length))
        } catch {}
      }
      log(line)
    })

    const savedState = {
      version: 1,
      verified: true,
      pythonExe,
      ffmpegPath,
      cuda: Boolean(verifyReport?.cuda_available),
      mps: Boolean(verifyReport?.mps_available),
      gpuName: verifyReport?.gpu_name || hardware.gpuName || null,
      packages: verifyReport?.packages || {},
      verifiedAt: new Date().toISOString(),
    }
    fs.writeFileSync(layout.stateFile, JSON.stringify(savedState, null, 2), 'utf-8')

    detail = '¡Instalación verificada! Iniciando Kantora...'
    overallPercent = 100
    setStepStatus(3, 'done')
    log('Configuración completada correctamente.')
    return savedState
  } catch (err) {
    setStepStatus(3, 'error')
    log(`Error en paso 4: ${err.message}`, 'error')
    throw err
  }
}

async function updateYtDlp(layout, backendDir, isPackaged) {
  const resolved = resolveRuntime(layout, backendDir, isPackaged)
  if (!resolved.pythonExe) {
    throw new Error('No se encontró entorno Python configurado')
  }

  const logs = []
  const onLine = (l) => logs.push(l)

  if (fs.existsSync(layout.uvExe) && resolved.mode === 'managed') {
    await runCommandStreaming(
      layout.uvExe,
      ['pip', 'install', '--python', resolved.pythonExe, '-U', 'yt-dlp[default]'],
      {},
      onLine
    )
  } else {
    await runCommandStreaming(
      resolved.pythonExe,
      ['-m', 'pip', 'install', '-U', 'yt-dlp[default]'],
      {},
      onLine
    )
  }

  const versionOut = execFileSync(
    resolved.pythonExe,
    ['-c', 'import yt_dlp; print(yt_dlp.version.__version__)'],
    { windowsHide: true, encoding: 'utf-8', timeout: 8000 }
  ).trim()

  return { ok: true, version: versionOut, logs: logs.slice(-20) }
}

function compareSemver(a, b) {
  const clean = (v) =>
    String(v || '0.0.0')
      .replace(/^(mac|linux)-v/i, '')
      .replace(/^v/i, '')
      .split('.')
      .map((n) => parseInt(n, 10) || 0)
  const pa = clean(a)
  const pb = clean(b)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1
    if ((pa[i] || 0) < (pb[i] || 0)) return -1
  }
  return 0
}

function pickPlatformRelease(releases) {
  const valid = (Array.isArray(releases) ? releases : []).filter(
    (r) => r && !r.draft && !r.prerelease
  )

  if (IS_MAC) {
    const macRelease = valid.find(
      (r) =>
        /^mac-v/i.test(String(r.tag_name || '')) ||
        (r.assets || []).some((a) => /\.dmg$/i.test(String(a.name || '')))
    )
    if (!macRelease) return null

    const assets = macRelease.assets || []
    const archRegex =
      process.arch === 'arm64' ? /(arm64|applesilicon).*\.dmg$/i : /(x64|intel).*\.dmg$/i
    const asset =
      assets.find((a) => archRegex.test(String(a.name || ''))) ||
      assets.find((a) => /\.dmg$/i.test(String(a.name || ''))) ||
      null
    return { release: macRelease, asset }
  }

  if (IS_LINUX) {
    const linuxRelease = valid.find(
      (r) =>
        /^linux-v/i.test(String(r.tag_name || '')) ||
        (r.assets || []).some((a) => /\.(AppImage|deb)$/i.test(String(a.name || '')))
    )
    if (!linuxRelease) return null

    const assets = linuxRelease.assets || []
    const runningAppImage = Boolean(process.env.APPIMAGE)
    const preferredRegex = runningAppImage ? /\.AppImage$/i : /\.deb$/i
    const fallbackRegex = runningAppImage ? /\.deb$/i : /\.AppImage$/i
    const asset =
      assets.find((a) => preferredRegex.test(String(a.name || ''))) ||
      assets.find((a) => fallbackRegex.test(String(a.name || ''))) ||
      null
    return { release: linuxRelease, asset }
  }

  // Windows: strictly match Windows v* releases with .exe installer (never mac-v* or linux-v*)
  const winRelease = valid.find(
    (r) =>
      !/^(mac|linux)-v/i.test(String(r.tag_name || '')) &&
      (r.assets || []).some((a) => /\.exe$/i.test(String(a.name || '')))
  )
  if (!winRelease) return null
  const asset =
    (winRelease.assets || []).find((a) => /\.exe$/i.test(String(a.name || ''))) || null
  return { release: winRelease, asset }
}

function checkForUpdates(currentVersion, repo = 'hizoka69/karaoke-studio') {
  return new Promise((resolve) => {
    const url = `https://api.github.com/repos/${repo}/releases?per_page=20`
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': `Kantora/${currentVersion}`,
          Accept: 'application/vnd.github+json',
        },
      },
      (res) => {
        let body = ''
        res.on('data', (chunk) => { body += chunk.toString('utf-8') })
        res.on('end', () => {
          if (res.statusCode === 404) {
            resolve({ ok: true, currentVersion, updateAvailable: false, noReleaseYet: true })
            return
          }
          if (res.statusCode !== 200) {
            resolve({ ok: false, currentVersion, updateAvailable: false, error: `HTTP ${res.statusCode}` })
            return
          }
          try {
            const releases = JSON.parse(body)
            const picked = pickPlatformRelease(releases)
            if (!picked) {
              resolve({ ok: true, currentVersion, updateAvailable: false, noReleaseYet: true })
              return
            }
            const { release, asset } = picked
            const latestTag = release.tag_name || release.name || currentVersion
            const latestVersion = String(latestTag).replace(/^(mac|linux)-v/i, '').replace(/^v/i, '')
            const updateAvailable = compareSemver(latestVersion, currentVersion) > 0
            resolve({
              ok: true,
              currentVersion,
              latestVersion,
              latestTag,
              platform: process.platform,
              updateAvailable,
              downloadUrl: asset?.browser_download_url || release.html_url || '',
              releaseUrl: release.html_url || `https://github.com/${repo}/releases`,
              releaseNotes: release.body || '',
              publishedAt: release.published_at || '',
            })
          } catch (err) {
            resolve({ ok: false, currentVersion, updateAvailable: false, error: err.message })
          }
        })
      }
    )

    req.on('error', (err) => {
      resolve({ ok: false, currentVersion, updateAvailable: false, error: err.message })
    })
    req.setTimeout(8000, () => {
      req.destroy()
      resolve({ ok: false, currentVersion, updateAvailable: false, error: 'Timeout' })
    })
  })
}

module.exports = {
  getRuntimeLayout,
  getPythonCudaLibDirs,
  getPlatformBinaries,
  resolveRuntime,
  detectHardware,
  runAutomatedSetup,
  updateYtDlp,
  createInitialSteps,
  compareSemver,
  pickPlatformRelease,
  checkForUpdates,
}
