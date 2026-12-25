const { app, BrowserWindow, shell, session, ipcMain, screen, powerSaveBlocker } = require('electron')
const { spawn, execSync } = require('child_process')
const http = require('http')
const path = require('path')
const fs = require('fs')

// Prevent Chromium from throttling unfocused/secondary windows (critical for Control <-> TV HDMI sync)
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')

const {
  getRuntimeLayout,
  getPythonCudaLibDirs,
  resolveRuntime,
  detectHardware,
  runAutomatedSetup,
  updateYtDlp,
  createInitialSteps,
  checkForUpdates,
} = require('./setupManager')

const { KantoraDiscordRPC } = require('./discordRpc')

let mainWindow
let tvWindow
let backendProcess
let frontendServer
let setupInProgress = false
let powerBlockerId = null
let rendererKeepAwake = false
let latestTVMeta = null
let latestTVTick = null
const discordRpc = new KantoraDiscordRPC()

function updatePowerSaveBlocker() {
  const tvOpen = Boolean(tvWindow && !tvWindow.isDestroyed())
  const shouldKeepAwake = tvOpen || rendererKeepAwake

  if (shouldKeepAwake) {
    if (powerBlockerId === null || !powerSaveBlocker.isStarted(powerBlockerId)) {
      powerBlockerId = powerSaveBlocker.start('prevent-display-sleep')
      console.log('[Power] Display sleep prevented (id:', powerBlockerId, ')')
    }
  } else if (powerBlockerId !== null) {
    if (powerSaveBlocker.isStarted(powerBlockerId)) {
      powerSaveBlocker.stop(powerBlockerId)
      console.log('[Power] Display sleep blocker released')
    }
    powerBlockerId = null
  }
}

function stopPowerSaveBlocker() {
  rendererKeepAwake = false
  if (powerBlockerId !== null) {
    try {
      if (powerSaveBlocker.isStarted(powerBlockerId)) {
        powerSaveBlocker.stop(powerBlockerId)
      }
    } catch {}
    powerBlockerId = null
  }
}

// Preserve existing Karaoke Studio runtime/cache on upgrades so users don't re-download models
try {
  const currentUserData = app.getPath('userData')
  const hasCurrentRuntime = fs.existsSync(path.join(currentUserData, 'runtime', 'runtime-state.json'))
  if (!hasCurrentRuntime) {
    const appDataRoot = app.getPath('appData')
    const legacyCandidates = ['karaoke-studio', 'Karaoke Studio']
    for (const dirName of legacyCandidates) {
      const candidate = path.join(appDataRoot, dirName)
      if (
        candidate !== currentUserData &&
        fs.existsSync(path.join(candidate, 'runtime', 'runtime-state.json'))
      ) {
        app.setPath('userData', candidate)
        break
      }
    }
  }
} catch {}

// Single-instance lock: prevents opening duplicate windows & colliding on port 8765
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

function getPaths() {
  if (app.isPackaged) {
    return {
      backendDir: path.join(process.resourcesPath, 'backend'),
      indexHtml: path.join(__dirname, 'dist', 'index.html'),
    }
  } else {
    const base = path.join(__dirname, '..')
    return {
      backendDir: path.join(base, 'backend'),
      indexHtml: path.join(__dirname, 'dist', 'index.html'),
    }
  }
}

function getLayout() {
  const { backendDir } = getPaths()
  return getRuntimeLayout(app.getPath('userData'), backendDir, app.isPackaged)
}

function getPreloadPath() {
  if (app.isPackaged) {
    const besideExe = path.join(path.dirname(app.getPath('exe')), 'preload.js')
    if (fs.existsSync(besideExe)) return besideExe
    const inResources = path.join(process.resourcesPath, 'preload.js')
    if (fs.existsSync(inResources)) return inResources
  }
  return path.join(__dirname, 'preload.js')
}

function killOldBackend() {
  try {
    if (process.platform === 'win32') {
      execSync('for /f "tokens=5" %a in (\'netstat -aon ^| findstr ":8765" ^| findstr /I "LISTENING ESCUCHANDO"\') do taskkill /F /PID %a', {
        shell: 'cmd.exe',
        windowsHide: true,
        stdio: 'ignore',
      })
    } else if (process.platform === 'linux') {
      execSync(
        'fuser -k 8765/tcp 2>/dev/null || (command -v lsof >/dev/null 2>&1 && lsof -ti :8765 2>/dev/null | xargs -r kill -9 2>/dev/null) || true',
        {
          shell: '/bin/sh',
          stdio: 'ignore',
        }
      )
    } else {
      execSync('lsof -ti :8765 | xargs kill -9 2>/dev/null || true', {
        shell: '/bin/sh',
        stdio: 'ignore',
      })
    }
  } catch (e) {
    // No hay proceso corriendo - está bien
  }
}

function stopBackend() {
  if (backendProcess) {
    const pid = backendProcess.pid
    const proc = backendProcess
    backendProcess = null
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /F /T /PID ${pid}`, {
          shell: 'cmd.exe',
          windowsHide: true,
          stdio: 'ignore',
        })
      } else {
        try { proc.kill('SIGTERM') } catch {}
        try { execSync(`pkill -9 -P ${pid} 2>/dev/null || true`, { shell: '/bin/sh', stdio: 'ignore' }) } catch {}
        try { process.kill(pid, 'SIGKILL') } catch {}
      }
    } catch (e) {}
  }
  killOldBackend()
}

function startFrontendServer() {
  const { indexHtml } = getPaths()
  const distDir = path.resolve(path.dirname(indexHtml))

  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.json': 'application/json',
  }

  frontendServer = http.createServer((req, res) => {
    let reqPath = '/'
    try {
      reqPath = decodeURIComponent((req.url || '/').split('?')[0])
    } catch {
      res.writeHead(400)
      res.end('Bad Request')
      return
    }

    const relativePath = reqPath.replace(/^[/\\]+/, '')
    let filePath = path.resolve(distDir, relativePath)

    if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = indexHtml
    }
    const ext = path.extname(filePath).toLowerCase()
    const mime = mimeTypes[ext] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': mime })
    fs.createReadStream(filePath).pipe(res)
  })

  frontendServer.on('error', (err) => {
    console.warn('[Frontend] HTTP server not started:', err.message)
  })

  frontendServer.listen(3000, '0.0.0.0', () => {
    console.log('[Frontend] Serving on http://0.0.0.0:3000')
  })
}

function startBackend(runtime) {
  const { backendDir } = getPaths()
  const layout = getLayout()
  const resolved = runtime || resolveRuntime(layout, backendDir, app.isPackaged)

  if (!resolved?.pythonExe || !fs.existsSync(resolved.pythonExe)) {
    console.error('[Backend] No Python executable found!')
    return false
  }

  fs.mkdirSync(layout.cacheDir, { recursive: true })

  const startScript = path.join(backendDir, 'start.py')
  const script = fs.existsSync(startScript) ? startScript : 'main.py'
  console.log('[Backend] Using script:', script)
  console.log('[Backend] Python:', resolved.pythonExe)
  console.log('[Backend] Cache:', layout.cacheDir)

  const runtimeBinDirs = [layout.binDir]
  if (resolved.ffmpegPath && resolved.ffmpegPath !== 'ffmpeg') {
    const ffDir = path.dirname(resolved.ffmpegPath)
    if (!runtimeBinDirs.includes(ffDir)) runtimeBinDirs.unshift(ffDir)
  }
  const extraUnixPaths = process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []
  const existingPath = process.env.PATH || ''
  const mergedPath = [
    ...runtimeBinDirs.filter((d) => fs.existsSync(d)),
    existingPath,
    ...extraUnixPaths.filter((d) => fs.existsSync(d)),
  ]
    .filter(Boolean)
    .join(path.delimiter)

  const cudaLibDirs =
    process.platform === 'linux' ? getPythonCudaLibDirs(resolved.pythonExe) : []
  const mergedLdLibraryPath = [
    ...cudaLibDirs,
    process.env.LD_LIBRARY_PATH || '',
  ]
    .filter(Boolean)
    .join(path.delimiter)

  const childEnv = {
    ...process.env,
    PATH: mergedPath,
    ...(process.platform === 'linux' && mergedLdLibraryPath
      ? { LD_LIBRARY_PATH: mergedLdLibraryPath }
      : {}),
    PYTHONUTF8: '1',
    HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
    ...(process.platform === 'darwin' ? { PYTORCH_ENABLE_MPS_FALLBACK: '1' } : {}),
    KARAOKE_CACHE: layout.cacheDir,
    ...(resolved.ffmpegPath && resolved.ffmpegPath !== 'ffmpeg'
      ? { KARAOKE_FFMPEG: resolved.ffmpegPath }
      : {}),
  }

  backendProcess = spawn(resolved.pythonExe, [script], {
    cwd: backendDir,
    windowsHide: true,
    detached: false,
    env: childEnv,
  })
  backendProcess.on('error', (e) => console.error('[Backend] Error:', e))
  backendProcess.stdout?.on('data', (d) => console.log('[Backend]', d.toString().trim()))
  backendProcess.stderr?.on('data', (d) => console.error('[Backend]', d.toString().trim()))
  console.log('[Backend] PID:', backendProcess.pid)
  return true
}

function waitForBackend(timeoutMs = 30000, intervalMs = 250) {
  return new Promise((resolve) => {
    const start = Date.now()

    const check = () => {
      const req = http.get('http://127.0.0.1:8765/health', (res) => {
        res.resume()
        if (res.statusCode === 200) {
          console.log(`[Backend] Ready in ${Date.now() - start}ms`)
          resolve(true)
          return
        }
        retry()
      })

      req.on('error', retry)
      req.setTimeout(1000, () => {
        req.destroy()
        retry()
      })
    }

    const retry = () => {
      if (Date.now() - start >= timeoutMs) {
        console.warn('[Backend] Healthcheck timeout, continuing anyway')
        resolve(false)
        return
      }
      setTimeout(check, intervalMs)
    }

    check()
  })
}

function setupSession() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(true)
  })
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders }
    delete headers['content-security-policy']
    delete headers['Content-Security-Policy']
    callback({ responseHeaders: headers })
  })
}

function getWindowIcon() {
  const preferred = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const candidates = [
    path.join(__dirname, 'dist', preferred),
    path.join(__dirname, 'public', preferred),
    path.join(__dirname, 'dist', 'icon.png'),
    path.join(__dirname, 'public', 'icon.png'),
    path.join(__dirname, 'dist', 'icon.ico'),
    path.join(__dirname, 'public', 'icon.ico'),
  ]
  return candidates.find((p) => fs.existsSync(p))
}

function createWindow(showSetup = false) {
  const { indexHtml } = getPaths()

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Kantora by Hizoka',
    icon: getWindowIcon(),
    backgroundColor: '#080a0f',
    kiosk: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      allowRunningInsecureContent: true,
      backgroundThrottling: false,
      preload: getPreloadPath(),
    },
    autoHideMenuBar: true,
  })

  if (showSetup) {
    mainWindow.loadFile(indexHtml, { query: { setup: '1' } })
  } else {
    mainWindow.loadFile(indexHtml)
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    if (tvWindow && !tvWindow.isDestroyed()) {
      tvWindow.close()
      tvWindow = null
    }
  })
}

function sendToMain(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

// ─── IPC: App Version & Updates ──────────────
ipcMain.handle('get-app-version', () => app.getVersion())

ipcMain.handle('check-for-updates', async () => {
  return await checkForUpdates(app.getVersion())
})

ipcMain.on('open-external', (_, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    shell.openExternal(url)
  }
})

// ─── IPC: Automated Setup & Maintenance ──────
ipcMain.handle('setup-bootstrap', () => {
  const { backendDir } = getPaths()
  const layout = getLayout()
  const hardware = detectHardware()
  const existing = resolveRuntime(layout, backendDir, app.isPackaged)
  return {
    hardware,
    steps: createInitialSteps(),
    running: setupInProgress,
    existingMode: existing.mode,
    hasLocalPython: existing.mode === 'local',
    localPythonExe: existing.mode === 'local' ? existing.pythonExe : null,
  }
})

ipcMain.handle('setup-start', async (event, options = {}) => {
  if (setupInProgress) return { ok: false, error: 'Setup already running' }
  setupInProgress = true

  const { backendDir } = getPaths()
  const layout = getLayout()
  const emit = (type, payload) => {
    if (type === 'status') sendToMain('setup-status', payload)
    else if (type === 'log') sendToMain('setup-log', payload)
  }

  try {
    const savedState = await runAutomatedSetup(layout, backendDir, emit, options)
    stopBackend()
    startBackend({
      pythonExe: savedState.pythonExe,
      ffmpegPath: savedState.ffmpegPath,
    })
    await waitForBackend(45000)
    sendToMain('setup-complete', savedState)
    return { ok: true, state: savedState }
  } catch (err) {
    const message = err?.message || 'Error inesperado durante la configuración'
    sendToMain('setup-error', { message })
    return { ok: false, error: message }
  } finally {
    setupInProgress = false
  }
})

ipcMain.handle('setup-launch-app', async () => {
  const { indexHtml } = getPaths()
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadFile(indexHtml)
  }
  return { ok: true }
})

ipcMain.on('open-setup-wizard', () => {
  const { indexHtml } = getPaths()
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadFile(indexHtml, { query: { setup: '1', repair: '1' } })
  }
})

ipcMain.handle('update-yt-dlp', async () => {
  const { backendDir } = getPaths()
  const layout = getLayout()
  try {
    const result = await updateYtDlp(layout, backendDir, app.isPackaged)
    // Restart backend so updated yt-dlp module is active immediately
    stopBackend()
    startBackend()
    await waitForBackend(20000)
    return result
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo actualizar yt-dlp' }
  }
})

// ─── IPC: Power / Keep Awake ────────────────
ipcMain.on('set-keep-awake', (_, active) => {
  rendererKeepAwake = Boolean(active)
  updatePowerSaveBlocker()
})

// ─── IPC: TV ─────────────────────────────────
function cacheTVSnapshot(songData) {
  if (!songData) return
  latestTVMeta = {
    song: songData.song ?? null,
    lines: songData.lines || [],
    singerName: songData.singerName || '',
    nextSong: songData.nextSong || null,
    venueName: songData.venueName || '',
  }
  latestTVTick = {
    activeLine: typeof songData.activeLine === 'number' ? songData.activeLine : -1,
    activeWord: typeof songData.activeWord === 'number' ? songData.activeWord : -1,
    playing: Boolean(songData.playing),
  }
}

function pushCachedStateToTV() {
  if (!tvWindow || tvWindow.isDestroyed()) return
  if (latestTVMeta) {
    tvWindow.webContents.send('tv-meta', latestTVMeta)
  }
  if (latestTVTick) {
    tvWindow.webContents.send('tv-tick', latestTVTick)
  }
}

ipcMain.on('open-tv', (event, songData) => {
  const displays = screen.getAllDisplays()
  const externalDisplay = displays.find((d) => d.id !== screen.getPrimaryDisplay().id)
  const target = externalDisplay || screen.getPrimaryDisplay()

  cacheTVSnapshot(songData)

  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.show()
    pushCachedStateToTV()
    updatePowerSaveBlocker()
    return
  }

  const { indexHtml } = getPaths()

  tvWindow = new BrowserWindow({
    x: target.bounds.x,
    y: target.bounds.y,
    width: target.bounds.width,
    height: target.bounds.height,
    fullscreen: !!externalDisplay,
    title: 'Kantora - TV',
    backgroundColor: '#000',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      backgroundThrottling: false,
      preload: getPreloadPath(),
    },
    autoHideMenuBar: true,
    frame: false,
  })

  updatePowerSaveBlocker()

  tvWindow.loadFile(indexHtml, { query: { tv: '1' } })
  tvWindow.webContents.once('did-finish-load', () => {
    pushCachedStateToTV()
  })
  tvWindow.on('closed', () => {
    tvWindow = null
    updatePowerSaveBlocker()
  })
})

ipcMain.on('tv-ready', () => {
  pushCachedStateToTV()
})

ipcMain.on('sync-tv-meta', (event, meta) => {
  latestTVMeta = meta
  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.webContents.send('tv-meta', meta)
  }
})

ipcMain.on('sync-tv-tick', (event, tick) => {
  latestTVTick = tick
  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.webContents.send('tv-tick', tick)
  }
})

ipcMain.on('sync-tv', (event, state) => {
  cacheTVSnapshot(state)
  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.webContents.send('sync-state', state)
  }
})

ipcMain.on('close-tv', () => {
  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.close()
    tvWindow = null
  }
  updatePowerSaveBlocker()
})

ipcMain.on('set-window-mode', (event, mode) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  switch (mode) {
    case 'windowed':
      mainWindow.setKiosk(false)
      mainWindow.setFullScreen(false)
      if (mainWindow.isMaximized()) mainWindow.unmaximize()
      break
    case 'maximized':
      mainWindow.setKiosk(false)
      mainWindow.setFullScreen(false)
      mainWindow.maximize()
      break
    case 'fullscreen':
      mainWindow.setKiosk(false)
      mainWindow.setFullScreen(true)
      break
    case 'kiosk':
      mainWindow.setKiosk(true)
      break
  }
})

ipcMain.on('discord-update-presence', (event, payload) => {
  discordRpc.updatePresence(payload)
})

ipcMain.on('discord-set-enabled', (event, enabled) => {
  discordRpc.setEnabled(Boolean(enabled))
})

ipcMain.on('quit-app', () => {
  stopPowerSaveBlocker()
  discordRpc.destroy()
  stopBackend()
  if (frontendServer) {
    try { frontendServer.close() } catch {}
  }
  app.quit()
})

ipcMain.handle('get-displays', () => {
  const displays = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay()
  return displays.map((d) => ({
    id: d.id,
    label: d.id === primary.id ? 'Pantalla principal' : 'Monitor/TV externo',
    bounds: d.bounds,
    isPrimary: d.id === primary.id,
  }))
})

// ─── App lifecycle ────────────────────────────
if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    setupSession()
    killOldBackend()
    startFrontendServer()
    discordRpc.start()

    const { backendDir } = getPaths()
    const layout = getLayout()
    const runtime = resolveRuntime(layout, backendDir, app.isPackaged)

    if (runtime.ready) {
      startBackend(runtime)
      await waitForBackend(45000)
      createWindow(false)
    } else {
      console.log('[Setup] Runtime not configured yet — opening Setup Wizard')
      createWindow(true)
    }
  })
}

app.on('before-quit', () => {
  stopPowerSaveBlocker()
  discordRpc.destroy()
  stopBackend()
  if (frontendServer) {
    try { frontendServer.close() } catch {}
  }
})

app.on('window-all-closed', () => {
  stopBackend()
  app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow(false)
})
