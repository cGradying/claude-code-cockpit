export type Sample = { at: number; tokens: number }

declare module 'claude-code' {
  interface PluginState {
    'gauge': {
      version: number
      history: Shaped<Sample[]>
      busy: boolean
      tick: number
    }
  }
}
