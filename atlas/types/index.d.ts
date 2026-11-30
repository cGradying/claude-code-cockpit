export type Touch = 'read' | 'edit'
export type View = 'graph' | 'stars'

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
      view: View
    }
  }
}
