export type Touch = 'read' | 'edit'

declare module 'claude-code' {
  interface PluginState {
    'atlas': {
      // bumped whenever the graph is reloaded, so the pane redraws
      version: number
      sel: string | null
      query: string
      focus: boolean
      touched: Record<string, Touch>
      busy: string | null
    }
  }
}
