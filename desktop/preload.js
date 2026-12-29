// Exposes the small desktop bridge the web app uses when it runs inside the macOS app.
const { contextBridge, ipcRenderer } = require('electron')

// Menu commands that arrive before the harness page is listening wait here.
const pending = []
let handler = null
ipcRenderer.on('command', (_event, command) => (handler ? handler(command) : pending.push(command)))

// The orchestrator reads the key from session storage, so fill it from the Keychain on a fresh start.
ipcRenderer.invoke('key:get').then((key) => {
  try {
    if (key && sessionStorage.getItem('omniforge-openrouter-key') === null) sessionStorage.setItem('omniforge-openrouter-key', key)
  } catch { /* the splash page has no storage */ }
})

contextBridge.exposeInMainWorld('omniforgeDesktop', {
  platform: process.platform,
  getKey: () => ipcRenderer.invoke('key:get'),
  setKey: (key) => ipcRenderer.invoke('key:set', key),
  onCommand: (callback) => {
    handler = callback
    pending.splice(0).forEach(callback)
    return () => { if (handler === callback) handler = null }
  },
})
