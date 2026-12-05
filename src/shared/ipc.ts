/**
 * Shared IPC contract between main process and renderer.
 * This file must only contain types + serializable data — no runtime Electron imports.
 */
export interface LudoApi {
  /** Returns the application version (from package.json). */
  getVersion(): Promise<string>
}

declare global {
  interface Window {
    /** Typed bridge exposed by the preload script. */
    readonly ludo: LudoApi
  }
}
