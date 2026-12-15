const { spawn, execFileSync } = require('child_process')
const fs = require('fs')
const http = require('http')
const https = require('https')
const path = require('path')

const UV_WIN_URL =
  'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip'
const FFMPEG_WIN_URL =
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'
const DENO_WIN_URL =
  'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip'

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
    uvExe: path.join(binDir, 'uv.exe'),
    ffmpegExe: path.join(binDir, 'ffmpeg.exe'),
    ffprobeExe: path.join(binDir, 'ffprobe.exe'),
    denoExe: path.join(binDir, 'deno.exe'),
    managedPythonExe: path.join(venvDir, 'Scripts', 'python.exe'),
    stateFile: path.join(runtimeDir, 'runtime-state.json'),
  }
}

function findAvailableFfmpeg(layout, backendDir) {
  if (fs.existsSync(layout.ffmpegExe) && fs.existsSync(layout.ffprobeExe)) {
    return layout.ffmpegExe
  }
  const localFf = path.join(backendDir, 'ffmpeg.exe')
  if (fs.existsSync(localFf)) {
    return localFf
  }
  try {
    execFileSync('ffmpeg', ['-version'], { windowsHide: true, stdio: 'ignore', timeout: 3000 })
    execFileSync('ffprobe', ['-version'], { windowsHide: true, stdio: 'ignore', timeout: 3000 })
    return 'ffmpeg'
  } catch {
    return null
  }
}

function hasDenoRuntime(layout) {
  if (fs.existsSync(layout.denoExe)) return true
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
    const embedPy = path.join(backendDir, 'python-embed', 'python.exe')
    const venvPy = path.join(backendDir, 'venv312', 'Scripts', 'python.exe')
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
  try {
    const out = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,driver_version', '--format=csv,noheader'],
      { windowsHide: true, encoding: 'utf-8', timeout: 4000 }
    ).trim()
    const firstLine = out.split(/\r?\n/)[0] || ''
    const [gpuName, driver] = firstLine.split(',').map((s) => s.trim())
    if (gpuName) {
      return {
        hasNvidia: true,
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
      { headers: { 'User-Agent': 'KaraokeStudio-Setup/1.0' } },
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

async function extractZip(zipPath, destDir, onLine) {
  fs.mkdirSync(destDir, { recursive: true })
  const escapedZip = zipPath.replace(/'/g, "''")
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
}

function findFileRecursive(dir, targetName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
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
        log(`Descargando uv desde ${UV_WIN_URL}`)
        pushState()

        const uvZip = path.join(layout.runtimeDir, 'uv.zip')
        const uvTmp = path.join(layout.runtimeDir, 'uv_extract')
        await downloadFile(UV_WIN_URL, uvZip, ({ percent }) => {
          overallPercent = Math.round(percent * 0.08)
          detail = `Descargando gestor de Python (uv)... ${percent}%`
          pushState()
        })

        detail = 'Extrayendo gestor de Python...'
        pushState()
        await extractZip(uvZip, uvTmp, (l) => log(l))
        const foundUv = findFileRecursive(uvTmp, 'uv.exe')
        if (!foundUv) throw new Error('No se encontró uv.exe dentro del archivo descargado')
        fs.copyFileSync(foundUv, layout.uvExe)
        fs.rmSync(uvTmp, { recursive: true, force: true })
        fs.rmSync(uvZip, { force: true })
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
      log('Instalando librerías base de Karaoke Studio (protegiendo versión de PyTorch)...')

      // Pin exact PyTorch variant so demucs never overwrites CUDA wheels with CPU PyPI wheels
      const constraintsPath = path.join(layout.runtimeDir, 'torch-constraints.txt')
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
    } else {
      detail = 'Dependencias locales presentes, revisando FFmpeg...'
      overallPercent = 52
      pushState()
    }

    // Ensure FFmpeg is available
    let ffmpegPath = findAvailableFfmpeg(layout, backendDir)
    if (!ffmpegPath) {
      detail = 'Descargando FFmpeg con soporte de tono (librubberband)...'
      overallPercent = 54
      pushState()
      log(`Descargando FFmpeg desde ${FFMPEG_WIN_URL}`)

      const ffZip = path.join(layout.runtimeDir, 'ffmpeg.zip')
      const ffTmp = path.join(layout.runtimeDir, 'ffmpeg_extract')
      await downloadFile(FFMPEG_WIN_URL, ffZip, ({ percent }) => {
        overallPercent = 54 + Math.round(percent * 0.08)
        detail = `Descargando FFmpeg... ${percent}%`
        pushState()
      })

      detail = 'Extrayendo ffmpeg.exe y ffprobe.exe...'
      pushState()
      await extractZip(ffZip, ffTmp, (l) => log(l))
      const foundFf = findFileRecursive(ffTmp, 'ffmpeg.exe')
      const foundProbe = findFileRecursive(ffTmp, 'ffprobe.exe')
      if (!foundFf || !foundProbe) {
        throw new Error('No se encontraron ffmpeg.exe y ffprobe.exe en el paquete descargado')
      }
      fs.copyFileSync(foundFf, layout.ffmpegExe)
      fs.copyFileSync(foundProbe, layout.ffprobeExe)
      fs.rmSync(ffTmp, { recursive: true, force: true })
      fs.rmSync(ffZip, { force: true })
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
        log(`Descargando Deno desde ${DENO_WIN_URL}`)

        const denoZip = path.join(layout.runtimeDir, 'deno.zip')
        const denoTmp = path.join(layout.runtimeDir, 'deno_extract')
        await downloadFile(DENO_WIN_URL, denoZip, ({ percent }) => {
          overallPercent = 62 + Math.round(percent * 0.03)
          detail = `Descargando motor JS para YouTube (Deno)... ${percent}%`
          pushState()
        })

        await extractZip(denoZip, denoTmp, (l) => log(l))
        const foundDeno = findFileRecursive(denoTmp, 'deno.exe')
        if (foundDeno) {
          fs.copyFileSync(foundDeno, layout.denoExe)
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
  const mergedPath = [
    ...runtimeBinDirs.filter((d) => fs.existsSync(d)),
    process.env.PATH || '',
  ].join(path.delimiter)

  const pyEnv = {
    ...process.env,
    PATH: mergedPath,
    PYTHONUTF8: '1',
    HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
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
      gpuName: verifyReport?.gpu_name || hardware.gpuName || null,
      packages: verifyReport?.packages || {},
      verifiedAt: new Date().toISOString(),
    }
    fs.writeFileSync(layout.stateFile, JSON.stringify(savedState, null, 2), 'utf-8')

    detail = '¡Instalación verificada! Iniciando Karaoke Studio...'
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
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1
    if ((pa[i] || 0) < (pb[i] || 0)) return -1
  }
  return 0
}

function checkForUpdates(currentVersion, repo = 'hizoka69/karaoke-studio') {
  return new Promise((resolve) => {
    const url = `https://api.github.com/repos/${repo}/releases/latest`
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': `KaraokeStudio/${currentVersion}`,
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
            const release = JSON.parse(body)
            const latestTag = release.tag_name || release.name || currentVersion
            const latestVersion = String(latestTag).replace(/^v/i, '')
            const updateAvailable = compareSemver(latestVersion, currentVersion) > 0
            const exeAsset = (release.assets || []).find((a) =>
              String(a.name || '').toLowerCase().endsWith('.exe')
            )
            resolve({
              ok: true,
              currentVersion,
              latestVersion,
              updateAvailable,
              downloadUrl: exeAsset?.browser_download_url || release.html_url || '',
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
  resolveRuntime,
  detectHardware,
  runAutomatedSetup,
  updateYtDlp,
  createInitialSteps,
  compareSemver,
  checkForUpdates,
}
