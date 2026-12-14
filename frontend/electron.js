const { app, BrowserWindow, shell, session, ipcMain, screen } = require('electron')
const { spawn, execSync } = require('child_process')
const path = require('path')
const fs = require('fs')

let mainWindow
let tvWindow
let backendProcess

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

function killOldBackend() {
  try {
    execSync('for /f "tokens=5" %a in (\'netstat -aon ^| find ":8765"\') do taskkill /F /PID %a', {
      shell: 'cmd.exe',
      windowsHide: true,
      stdio: 'ignore'
    })
  } catch (e) {
    // No hay proceso corriendo - está bien
  }
}

function startFrontendServer() {
  // Serve frontend dist on port 3000 accessible from network
  const http = require('http')
  const fs = require('fs')
  const path = require('path')
  const { indexHtml } = getPaths()
  const distDir = path.dirname(indexHtml)

  const mimeTypes = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  }

  const server = http.createServer((req, res) => {
    let filePath = path.join(distDir, req.url.split('?')[0])
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = indexHtml
    }
    const ext = path.extname(filePath)
    const mime = mimeTypes[ext] || 'text/plain'
    res.writeHead(200, { 'Content-Type': mime })
    fs.createReadStream(filePath).pipe(res)
  })

  server.listen(3000, '0.0.0.0', () => {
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
    console.error('No Python found!')
    return
  }

  const startScript = path.join(backendDir, 'start.py')
  const script = fs.existsSync(startScript) ? startScript : 'main.py'
  console.log('[Backend] Using script:', script)
  console.log('[Backend] Python:', pyExe)

  backendProcess = spawn(pyExe, [script], {
    cwd: backendDir,
    windowsHide: true,
    detached: false
  })
  backendProcess.on('error', (e) => console.error('[Backend] Error:', e))
  backendProcess.stdout?.on('data', (d) => console.log('[Backend]', d.toString().trim()))
  backendProcess.stderr?.on('data', (d) => console.error('[Backend]', d.toString().trim()))
  console.log('[Backend] PID:', backendProcess.pid)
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
    kiosk: app.isPackaged,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      allowRunningInsecureContent: true,
      preload: app.isPackaged
        ? path.join(path.dirname(app.getPath('exe')), 'preload.js')
        : path.join(__dirname, 'preload.js'),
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
    if (tvWindow) { tvWindow.close(); tvWindow = null }
  })
}

// ─── IPC: TV ─────────────────────────────────
ipcMain.on('open-tv', (event, songData) => {
  const displays = screen.getAllDisplays()
  const externalDisplay = displays.find(d => d.id !== screen.getPrimaryDisplay().id)
  const target = externalDisplay || screen.getPrimaryDisplay()

  if (tvWindow) {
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
      preload: app.isPackaged
        ? path.join(path.dirname(app.getPath('exe')), 'preload.js')
        : path.join(__dirname, 'preload.js'),
    },
    autoHideMenuBar: true,
    frame: false,
  })

  tvWindow.loadFile(indexHtml, { query: { tv: '1' } })
  tvWindow.webContents.once('did-finish-load', () => {
    tvWindow.webContents.send('song-data', songData)
  })
  tvWindow.on('closed', () => { tvWindow = null })
})

ipcMain.on('sync-tv', (event, state) => {
  if (tvWindow) tvWindow.webContents.send('sync-state', state)
})

ipcMain.on('close-tv', () => {
  if (tvWindow) { tvWindow.close(); tvWindow = null }
})

ipcMain.on('set-window-mode', (event, mode) => {
  if (!mainWindow) return;
  switch(mode) {
    case 'windowed':
      mainWindow.setKiosk(false);
      mainWindow.setFullScreen(false);
      mainWindow.restore();
      break;
    case 'maximized':
      mainWindow.setKiosk(false);
      mainWindow.setFullScreen(false);
      mainWindow.maximize();
      break;
    case 'fullscreen':
      mainWindow.setKiosk(false);
      mainWindow.setFullScreen(true);
      break;
    case 'kiosk':
      mainWindow.setKiosk(true);
      break;
  }
})

ipcMain.on('quit-app', () => {
  if (backendProcess) {
    try { require('child_process').execSync(`taskkill /F /T /PID ${backendProcess.pid}`, { stdio: 'ignore' }) } catch {}
    backendProcess.kill()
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
    isPrimary: d.id === primary.id
  }))
})

// ─── App lifecycle ────────────────────────────
app.whenReady().then(() => {
  setupSession()
  killOldBackend()
  startFrontendServer()
  setTimeout(() => {
    startBackend()
    setTimeout(createWindow, 5000)
  }, 1000)
})

app.on('window-all-closed', () => {
  if (backendProcess) {
    try {
      // Matar el proceso y todos sus hijos
      execSync(`taskkill /F /T /PID ${backendProcess.pid}`, {
        shell: 'cmd.exe',
        windowsHide: true,
        stdio: 'ignore'
      })
    } catch(e) {}
    backendProcess.kill()
  }
  killOldBackend()
  app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})