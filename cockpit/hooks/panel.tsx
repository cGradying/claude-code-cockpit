import { atom, read } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import { iconSvg, pickInk } from './ink'
import type { IconName } from './ink'
import { PANEL } from './shared'

// Same plugin and key as the band, so the same state.
const quick = atom({ plugin: 'cockpit', key: 'quick' } as const, [])
// null: 9router never answered this session, so it stays hidden
const router = atom({ plugin: 'cockpit', key: 'router' } as const, null)

// A press queues a prompt, so a double click would send it twice.
let lastSent = { text: '', at: 0 }
async function send($: EngineInterface, text: string) {
  const now = await $.clock.now()
  if (lastSent.text === text && now - lastSent.at < 10_000) return
  lastSent = { text, at: now }
  await $.prompt.submit({ text, asUser: true })
}

// A mod's command, started from a timer so releasing the press does not cancel it.
function runMod($: EngineInterface, command: string, args?: string) {
  void $.clock.after(1, () =>
    $.command
      .run(args === undefined ? { command } : { command, args })
      .catch((error: unknown) => $.ui.toast(`/${command} failed: ${error instanceof Error ? error.message : String(error)}`)),
  )
}

type Action = { label: string; command: string; args?: string; isMain?: boolean }
type Mod = { name: string; icon: IconName; note: string; actions: Action[] }

// Every mod this plugin installs. Each has its own page; Cockpit only opens and switches them.
// Their state lives in their own plugins and cannot be read from here, so a button names an action, never a state.
const PANES: Mod[] = [
  { name: 'Desk', icon: 'desk', note: 'Spec track, open questions, decisions, next tasks', actions: [{ label: 'Open', command: 'desk', isMain: true }, { label: 'Float', command: 'desk', args: 'float' }] },
  { name: 'Atlas', icon: 'orbit', note: 'Graph and constellation of your files (graphify + codegraph)', actions: [{ label: 'Open', command: 'atlas', isMain: true }, { label: 'Float', command: 'atlas', args: 'float' }] },
  { name: 'Gauge', icon: 'gauge', note: 'Context window, prompt cache, plan limits, what to turn off', actions: [{ label: 'Open', command: 'gauge', isMain: true }, { label: 'Float', command: 'gauge', args: 'float' }] },
  { name: 'Git', icon: 'link', note: 'Branch, stacked PRs, worktrees, what is safe to tidy', actions: [{ label: 'Open', command: 'git', isMain: true }, { label: 'Float', command: 'git', args: 'float' }] },
  { name: 'Pulse', icon: 'bolt', note: 'A small floating glance: branch, checks, cache, context', actions: [{ label: 'Float', command: 'pulse', isMain: true }] },
  { name: 'File tree', icon: 'file', note: 'Sidebar tree with git status and read/write activity', actions: [{ label: 'Open', command: 'filetree', isMain: true }] },
  { name: 'Agents', icon: 'cpu', note: 'Subagents, their cost, flow progress', actions: [{ label: 'Open', command: 'agents-info', isMain: true }] },
  { name: 'Replay', icon: 'clock', note: 'Step through the last turn’s edits', actions: [{ label: 'Open', command: 'replay', isMain: true }] },
]
const HELPERS: Mod[] = [
  {
    name: 'Polish',
    icon: 'spark',
    note: 'Cleans dictated prompts with Haiku',
    actions: [
      { label: 'Auto', command: 'polish', args: 'auto' },
      { label: 'Always', command: 'polish', args: 'always' },
      { label: 'Off', command: 'polish', args: 'off' },
    ],
  },
  { name: 'Reflect', icon: 'check', note: 'Turns your corrections into CLAUDE.md rules (Haiku)', actions: [{ label: 'On / off', command: 'reflect-pause' }] },
  {
    name: 'Keep-warm',
    icon: 'bolt',
    note: 'Keeps the prompt cache warm; spends tokens every ~50 min',
    actions: [
      { label: 'Arm', command: 'keepwarm' },
      { label: 'Stop', command: 'keepwarm', args: 'off' },
    ],
  },
  {
    name: 'Skin',
    icon: 'layers',
    note: 'Restyles the transcript',
    actions: [
      { label: 'Noir', command: 'skin', args: 'noir' },
      { label: 'Off', command: 'skin', args: 'off' },
    ],
  },
]
const ALWAYS_ON = 'Blast radius holds risky commands until you press Proceed. Guards keep Claude credit lines out of commits and hold pasted API keys.'

// Cockpit's page: a manager for the other mods. Each mod keeps its own page.
export function register(on: On) {
  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e, nextHook) => {
    if (e.requestId !== PANEL) return nextHook(e)

    const shortcuts = await read($, quick)
    const isUp = await read($, router)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const ink = pickInk(await $.config.list().catch(() => []))
    const icon = (name: IconName, color: string, size: number) => (Svg ? <Svg source={iconSvg(name, color, size)} alt="" width={size} height={size} /> : null)

    // Header (icon, name, note) on top; the buttons wrap on their own row so a narrow panel never clips them.
    const card = (m: Mod) => (
      <Box key={m.name} flexDirection="column" gap={1} paddingX={2} paddingY={1} borderStyle="round" borderColor={ink.border} backgroundColor={ink.surface} hover={{ borderColor: ink.accent }}>
        <Box flexDirection="row" alignItems="center" gap={2}>
          {icon(m.icon, ink.accent, 20)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            <Text weight="semibold" color={ink.fg} wrap="wrap">{m.name}</Text>
            <Text size="footnote" color={ink.muted} wrap="wrap">{m.note}</Text>
          </Box>
        </Box>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {m.actions.map(a => (
            <Button key={`${m.name}:${a.label}`} label={a.label} variant={a.isMain ? 'primary' : 'secondary'} onPress={() => runMod($, a.command, a.args)} />
          ))}
        </Box>
      </Box>
    )
    const heading = (label: string, note: string) => (
      <Box flexDirection="column">
        <Text size="heading" weight="semibold" color={ink.fg}>{label}</Text>
        <Text size="footnote" color={ink.faint}>{note}</Text>
      </Box>
    )

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1} backgroundColor={ink.bg}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          {icon('mods', ink.accent, 22)}
          <Text size="title" weight="semibold" color={ink.fg}>Cockpit</Text>
          <Box flexGrow={1} />
          {isUp !== null && <Text size="caption" color={isUp ? ink.good : ink.hot}>{isUp ? '9router up' : '9router down'}</Text>}
        </Box>
        <Text size="footnote" color={ink.muted} wrap="wrap">Your mods in one place. Each opens its own page beside the chat.</Text>

        {heading('Pages', 'Open one; it docks as a tab in the side panel')}
        <Box flexDirection="column" gap={1}>{PANES.map(card)}</Box>

        {heading('Helpers', 'Behaviour switches; each says what it costs')}
        <Box flexDirection="column" gap={1}>{HELPERS.map(card)}</Box>

        {shortcuts.length > 0 && (
          <Box flexDirection="column" gap={1}>
            {heading('Shortcuts', 'Prompts for this project')}
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              {shortcuts.map((q, i) => (
                <Button key={`quick-${i}`} label={q.label} variant="secondary" hotkey={String(i + 1)} onPress={() => void send($, q.prompt)} />
              ))}
            </Box>
          </Box>
        )}

        <Box flexDirection="row" gap={1} borderStyle="round" borderColor={ink.border} paddingX={2} paddingY={1}>
          {icon('warn', ink.faint, 14)}
          <Box flexShrink={1}>
            <Text size="footnote" color={ink.muted} wrap="wrap">{ALWAYS_ON}</Text>
          </Box>
        </Box>
      </Box>
    )
  })
}
