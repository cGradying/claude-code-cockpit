declare module 'claude-code' {
  interface PluginState {
    'desk': {
      version: number
      open: Record<string, boolean>
    }
  }
}
