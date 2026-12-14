const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  openTV: (songData) => ipcRenderer.send('open-tv', songData),
  closeTV: () => ipcRenderer.send('close-tv'),
  syncTV: (state) => ipcRenderer.send('sync-tv', state),
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  setWindowMode: (mode) => ipcRenderer.send('set-window-mode', mode),
  quit: () => ipcRenderer.send('quit-app'),
  onSongData: (callback) => {
    const handler = (_, data) => callback(data)
    ipcRenderer.on('song-data', handler)
    return () => ipcRenderer.removeListener('song-data', handler)
  },
  onSyncState: (callback) => {
    const handler = (_, state) => callback(state)
    ipcRenderer.on('sync-state', handler)
    return () => ipcRenderer.removeListener('sync-state', handler)
  },
  isTV: () => new URLSearchParams(window.location.search).get('tv') === '1',
})
