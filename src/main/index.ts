import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import icon from '../../resources/icon.png?asset'
import type { LudoApi } from '../shared/ipc'

/** Creates the main application window. */
function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 960,
    height: 760,
    minWidth: 720,
    minHeight: 600,
    title: 'Ludo',
    show: false,
    backgroundColor: '#1e1e2e',
    // Packaged macOS/Windows apps take their icon from the bundle; Linux
    // (and dev runs) need it on the window.
    ...(process.platform === 'linux' || !app.isPackaged ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Critical for a game: without this, Chromium throttles rAF/timers when
      // the window is backgrounded or occluded, stalling animations (and with
      // them, any flow driven by animation promises).
      backgroundThrottling: false
    }
  })

  win.once('ready-to-show', () => win.show())

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

ipcMain.handle('app:get-version', (): string => app.getVersion())

void app.whenReady().then(() => {
  // In dev the Dock would show Electron's icon; packaged builds use the bundle's.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(icon)
  createWindow()

  app.on('activate', () => {
    // On macOS re-create a window when the dock icon is clicked.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Sanity check that the preload contract stays in sync with main's IPC handlers.
const contract: Array<keyof LudoApi> = ['getVersion']
void contract
