const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback) {
  const handler = (_, payload) => callback(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('electronAPI', {
  // TV & Window controls
  openTV: (songData) => ipcRenderer.send('open-tv', songData),
  closeTV: () => ipcRenderer.send('close-tv'),
  syncTV: (state) => ipcRenderer.send('sync-tv', state),
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  setWindowMode: (mode) => ipcRenderer.send('set-window-mode', mode),
  quit: () => ipcRenderer.send('quit-app'),
  onSongData: (callback) => subscribe('song-data', callback),
  onSyncState: (callback) => subscribe('sync-state', callback),
  isTV: () => new URLSearchParams(window.location.search).get('tv') === '1',

  // Discord Rich Presence
  updateDiscordPresence: (payload) => ipcRenderer.send('discord-update-presence', payload),
  setDiscordEnabled: (enabled) => ipcRenderer.send('discord-set-enabled', enabled),

  // App metadata & GitHub Releases updater
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  openExternal: (url) => ipcRenderer.send('open-external', url),

  // Automated First-Run Setup & Maintenance
  isSetup: () => new URLSearchParams(window.location.search).get('setup') === '1',
  getSetupBootstrap: () => ipcRenderer.invoke('setup-bootstrap'),
  startSetup: (options) => ipcRenderer.invoke('setup-start', options || {}),
  finishSetupAndLaunch: () => ipcRenderer.invoke('setup-launch-app'),
  openSetupWizard: () => ipcRenderer.send('open-setup-wizard'),
  updateYtDlp: () => ipcRenderer.invoke('update-yt-dlp'),
  onSetupStatus: (callback) => subscribe('setup-status', callback),
  onSetupLog: (callback) => subscribe('setup-log', callback),
  onSetupComplete: (callback) => subscribe('setup-complete', callback),
  onSetupError: (callback) => subscribe('setup-error', callback),
})
