import { contextBridge, ipcRenderer } from 'electron'
import type { LudoApi } from '../shared/ipc'

/**
 * Typed, minimal IPC surface exposed to the renderer.
 * Gameplay runs entirely in the renderer — IPC is only for app-level concerns.
 */
const api: LudoApi = {
  getVersion: () => ipcRenderer.invoke('app:get-version')
}

contextBridge.exposeInMainWorld('ludo', api)
