const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  openTV: (songData) => ipcRenderer.send('open-tv', songData),
  closeTV: () => ipcRenderer.send('close-tv'),
  syncTV: (state) => ipcRenderer.send('sync-tv', state),
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  onSongData: (callback) => ipcRenderer.on('song-data', (_, data) => callback(data)),
  onSyncState: (callback) => ipcRenderer.on('sync-state', (_, state) => callback(state)),
  isTV: () => new URLSearchParams(window.location.search).get('tv') === '1',
})