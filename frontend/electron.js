const { app, BrowserWindow, shell, session, ipcMain, screen } = require('electron')
const { spawn, execSync } = require('child_process')
const http = require('http')
const path = require('path')
const fs = require('fs')

let mainWindow
let tvWindow
let backendProcess
let frontendServer

function getPaths() {
  if (app.isPackaged) {
    return {
      backendDir: path.join(process.resourcesPath, 'backend'),
      pythonExe: path.join(process.resourcesPath, 'backend', 'venv312', 'Scripts', 'python.exe'),
      indexHtml: path.join(__dirname, 'dist', 'index.html'),
    }
  } else {
    const base = path.join(__dirname, '..')
    return {
      backendDir: path.join(base, 'backend'),
      pythonExe: path.join(base, 'backend', 'venv312', 'Scripts', 'python.exe'),
      indexHtml: path.join(__dirname, 'dist', 'index.html'),
    }
  }
}

function getPreloadPath() {
  return app.isPackaged
    ? path.join(path.dirname(app.getPath('exe')), 'preload.js')
    : path.join(__dirname, 'preload.js')
}

function killOldBackend() {
  try {
    execSync('for /f "tokens=5" %a in (\'netstat -aon ^| find ":8765"\') do taskkill /F /PID %a', {
      shell: 'cmd.exe',
      windowsHide: true,
      stdio: 'ignore',
    })
  } catch (e) {
    // No hay proceso corriendo - está bien
  }
}

function stopBackend() {
  if (backendProcess) {
    const pid = backendProcess.pid
    backendProcess = null
    try {
      execSync(`taskkill /F /T /PID ${pid}`, {
        shell: 'cmd.exe',
        windowsHide: true,
        stdio: 'ignore',
      })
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

    // Evitar path traversal fuera de distDir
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

function startBackend() {
  const { backendDir, pythonExe } = getPaths()

  const embedPython = path.join(backendDir, 'python-embed', 'python.exe')
  const venvPython = pythonExe

  let pyExe = null
  if (fs.existsSync(embedPython)) {
    pyExe = embedPython
  } else if (fs.existsSync(venvPython)) {
    pyExe = venvPython
  } else {
    console.error('[Backend] No Python found!')
    return
  }

  const startScript = path.join(backendDir, 'start.py')
  const script = fs.existsSync(startScript) ? startScript : 'main.py'
  console.log('[Backend] Using script:', script)
  console.log('[Backend] Python:', pyExe)

  backendProcess = spawn(pyExe, [script], {
    cwd: backendDir,
    windowsHide: true,
    detached: false,
    env: { ...process.env, PYTHONUTF8: '1' },
  })
  backendProcess.on('error', (e) => console.error('[Backend] Error:', e))
  backendProcess.stdout?.on('data', (d) => console.log('[Backend]', d.toString().trim()))
  backendProcess.stderr?.on('data', (d) => console.error('[Backend]', d.toString().trim()))
  console.log('[Backend] PID:', backendProcess.pid)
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
        console.warn('[Backend] Healthcheck timeout, opening window anyway')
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

function createWindow() {
  const { indexHtml } = getPaths()

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Karaoke Studio by Hizoka',
    backgroundColor: '#080a0f',
    kiosk: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      allowRunningInsecureContent: true,
      preload: getPreloadPath(),
    },
    autoHideMenuBar: true,
  })

  mainWindow.loadFile(indexHtml)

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

// ─── IPC: TV ─────────────────────────────────
ipcMain.on('open-tv', (event, songData) => {
  const displays = screen.getAllDisplays()
  const externalDisplay = displays.find(d => d.id !== screen.getPrimaryDisplay().id)
  const target = externalDisplay || screen.getPrimaryDisplay()

  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.focus()
    tvWindow.webContents.send('song-data', songData)
    return
  }

  const { indexHtml } = getPaths()

  tvWindow = new BrowserWindow({
    x: target.bounds.x,
    y: target.bounds.y,
    width: target.bounds.width,
    height: target.bounds.height,
    fullscreen: !!externalDisplay,
    title: 'Karaoke Studio - TV',
    backgroundColor: '#000',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      preload: getPreloadPath(),
    },
    autoHideMenuBar: true,
    frame: false,
  })

  tvWindow.loadFile(indexHtml, { query: { tv: '1' } })
  tvWindow.webContents.once('did-finish-load', () => {
    if (tvWindow && !tvWindow.isDestroyed()) {
      tvWindow.webContents.send('song-data', songData)
    }
  })
  tvWindow.on('closed', () => { tvWindow = null })
})

ipcMain.on('sync-tv', (event, state) => {
  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.webContents.send('sync-state', state)
  }
})

ipcMain.on('close-tv', () => {
  if (tvWindow && !tvWindow.isDestroyed()) {
    tvWindow.close()
    tvWindow = null
  }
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

ipcMain.on('quit-app', () => {
  stopBackend()
  if (frontendServer) {
    try { frontendServer.close() } catch {}
  }
  app.quit()
})

ipcMain.handle('get-displays', () => {
  const displays = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay()
  return displays.map(d => ({
    id: d.id,
    label: d.id === primary.id ? 'Pantalla principal' : 'Monitor/TV externo',
    bounds: d.bounds,
    isPrimary: d.id === primary.id,
  }))
})

// ─── App lifecycle ────────────────────────────
app.whenReady().then(async () => {
  setupSession()
  killOldBackend()
  startFrontendServer()
  startBackend()
  await waitForBackend()
  createWindow()
})

app.on('before-quit', () => {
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
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})
