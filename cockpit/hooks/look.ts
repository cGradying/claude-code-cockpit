import type { EngineInterface, On, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

// Monokai, in green: the whole app takes it, not only the mods' pages.
// Dark is the classic Monokai ground; light is the same idea on warm paper.
const { theme, problems } = makeColors({
  label: 'Cockpit Monokai',
  roles: { accent: '#a6e22e', danger: '#f92672', success: '#8bd450', warning: '#fd971f', pro: '#ae81ff' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#f4f3ec',
        'surface-1': '#f9f8f3',
        'surface-2': '#fdfcf8',
        'text-primary': '#272822',
        'text-secondary': '#49483e',
        'text-muted': '#625f50',
      },
    },
    git: { added: '#4d7c0f', removed: '#c2185b', modified: '#8a6d00' },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#1e1f1c',
        'surface-1': '#272822',
        'surface-2': '#2d2e27',
        'surface-3': '#32332c',
        'text-primary': '#f8f8f2',
        'text-secondary': '#d6d6c8',
        'text-muted': '#aaa58c',
      },
    },
    git: { added: '#a6e22e', removed: '#f92672', modified: '#e6db74' },
  },
})

// The person's bubble takes a green tint; replies stay on the ground.
const inputs = (theme as unknown as { inputs?: { light?: Record<string, string>; dark?: Record<string, string> } }).inputs
if (inputs?.dark) Object.assign(inputs.dark, { 'bg-user-message': '#2f3a1f', 'text-user-message': '#f8f8f2' })
if (inputs?.light) Object.assign(inputs.light, { 'bg-user-message': '#e6f0d3', 'text-user-message': '#272822' })

export const LOOK: ThemeSetArgs = {
  colors: theme,
  style: {
    UserMessage: { radius: 10, paddingX: 14, paddingY: 10 },
    ToolUse: { radius: 6, paddingX: 8, backgroundColor: 'surface-1' },
  },
}
const PLAIN: ThemeSetArgs = { colors: theme }

export async function applyLook($: EngineInterface) {
  if ((await $.store.get('look').catch(() => undefined)) === 'off') return
  const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))
  if (unpainted !== undefined) $.ui.log(`cockpit look: ${unpainted}`)
  try {
    await $.theme.set(LOOK)
  } catch {
    // an older build without `style`: colours alone
    await $.theme.set(PLAIN).catch(() => undefined)
  }
}

export function register(on: On) {
  on('command.run', { command: 'look' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'off') {
      await $.store.set('look', 'off')
      await $.theme.clear()
      return { text: 'Monokai look off; the app is back to its own colours.' }
    }
    await $.store.set('look', 'on')
    await applyLook($)
    return { text: 'Monokai look on.' }
  })
}
