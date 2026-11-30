import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import {
  COMPACT_AT,
  GIT_PANEL,
  PANEL,
  PANEL_TITLE,
  ROUTER_URL,
  TTL_MS,
  DEFAULT_QUICK,
  cacheTone,
  continueText,
  firstOpen,
  heat,
  isLightTheme,
  palette,
  tint,
  nextFile,
  openTasks,
  projectRoot,
} from './shared'
import type { Quick } from '../types'
import { FONT, pickInk } from './ink'

const lastAt = atom({ plugin: 'cockpit', key: 'lastAt' } as const, null)
const tick = atom({ plugin: 'cockpit', key: 'tick' } as const, 0)
const next = atom({ plugin: 'cockpit', key: 'next' } as const, null)
const tasks = atom({ plugin: 'cockpit', key: 'tasks' } as const, [])
// null: 9router never answered this session, so it stays hidden
const router = atom({ plugin: 'cockpit', key: 'router' } as const, null)
const quick = atom({ plugin: 'cockpit', key: 'quick' } as const, [])

async function loadQuick($: EngineInterface) {
  const root = projectRoot(await $.session.root())
  const file = `${root}/.claude/quick.json`
  const own: Quick[] | null = (await $.fs.exists(file)) ? JSON.parse(await $.fs.read(file)) : null
  const found = own ?? DEFAULT_QUICK.find(([re]) => re.test(root))?.[1] ?? []
  await update($, quick, () => found.slice(0, 4))
}

async function pulse($: EngineInterface) {
  await update($, tick, n => n + 1)
  const isUp = await $.http
    .fetch(ROUTER_URL)
    .then(r => r.status < 500)
    .catch(() => false)
  const was = await read($, router)
  const now = isUp ? true : was === null ? null : false
  if (now !== was) await update($, router, () => now)
}

async function loadNext($: EngineInterface) {
  const file = nextFile(await $.session.root())
  const text = (await $.fs.exists(file)) ? await $.fs.read(file) : ''
  const list = openTasks(text)
  await update($, next, () => list[0] ?? null)
  await update($, tasks, () => list.slice(0, 5))
  return { file, text }
}

// A press queues a prompt, so a double click (or a click before the view redraws) would send it twice.
let lastSent = { text: '', at: 0 }

async function send($: EngineInterface, text: string) {
  const now = await $.clock.now()
  if (lastSent.text === text && now - lastSent.at < 10_000) return
  lastSent = { text, at: now }
  await $.prompt.submit({ text, asUser: true })
}

// A press's own work is dropped when the press ends, so /compact starts from a timer and the timer
// returns the run, which keeps its dispatch alive until compaction is done.
function compactNow($: EngineInterface, file: string) {
  void $.clock.after(1, () =>
    $.command
      .run({
        command: 'compact',
        args: `Keep the current plan, the open tasks in ${file}, open PRs, decisions made and unresolved bugs.`,
      })
      .catch((error: unknown) => $.ui.toast(`Compacting failed: ${error instanceof Error ? error.message : String(error)}`)),
  )
}

const openGit = ($: EngineInterface) => $.ui.open({ id: GIT_PANEL, title: 'Git' })

async function openPanel($: EngineInterface) {
  return $.ui.open({ id: PANEL, title: PANEL_TITLE })
}


// The one-line band above the prompt. It carries only what you glance at; the rest is in the panel.
export const register: Register = on => {
  on('session.start', async ($, e, nextHook) => {
    if (e.seconds_since_last_response !== undefined) {
      const at = (await $.clock.now()) - e.seconds_since_last_response * 1000
      await update($, lastAt, () => at)
    }
    await loadNext($)
    await $.command.register({
      name: 'next',
      description: 'Next task: /next <text> adds one on top, /next done checks it off',
    })
    await $.command.register({
      name: 'cockpit',
      description: 'Open Cockpit: every mod in one place, each opening its own page',
    })
    await $.command.register({
      name: 'git',
      description: 'Open the git panel: branch, open and stacked PRs, worktrees and what is safe to tidy up',
    })
    await loadQuick($).catch(() => undefined)
    void pulse($)
    $.clock.every(30_000, () => void pulse($))

    return nextHook(e)
  })

  let warnedCompact = false
  on('turn.complete', async ($, e, nextHook) => {
    const pct = (await $.session.usage()).context.percent ?? 0
    if (pct >= COMPACT_AT && !warnedCompact) $.ui.toast(`Context at ${pct}%: compact soon. Gauge (/gauge) has a Compact button that keeps the plan.`)
    warnedCompact = pct >= COMPACT_AT

    if (e.agentId === undefined && e.usage) {
      const at = await $.clock.now()
      await update($, lastAt, () => at)
    }
    const { file, text } = await loadNext($)
    const task = firstOpen(text)
    if (e.agentId === undefined && task) void $.prompt.suggest({ text: continueText(task, file) })

    return nextHook(e)
  })

  on('command.run', { command: 'next' }, async ($, e) => {
    const { file, text } = await loadNext($)
    const arg = e.args.trim()
    if (arg === '') return { text: `next › ${firstOpen(text) ?? 'nothing queued'}  (${file})` }

    const updated =
      arg === 'done'
        ? text.replace(/^(\s*- )\[ \]/m, '$1[x]')
        : `- [ ] ${arg}\n${text}`
    await $.fs.write(file, updated)
    await loadNext($)

    return { text: arg === 'done' ? 'Checked off.' : `Queued: ${arg}` }
  })

  on('command.run', { command: 'cockpit' }, async $ => {
    const opened = await openPanel($)
    return { text: opened.isPlaced ? 'Cockpit panel opened.' : `The panel waits: ${opened.reason}` }
  })

  on('command.run', { command: 'git' }, async $ => {
    const opened = await openGit($)
    return { text: opened.isPlaced ? 'Git panel opened.' : `The panel waits: ${opened.reason}` }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, nextHook) => {
    if (e.props.hasSurvey) return nextHook(e)

    // What other plugins draw in this slot (replay hint, reflect proposal, ...) sits beneath our row.
    const below = await nextHook(e)
    await read($, tick) // the 30-second pulse redraws the countdown
    const at = await read($, lastAt)
    const task = await read($, next)
    const usage = await $.session.usage()
    const now = await $.clock.now()
    const limit = (kind: string) => usage.rateLimits.find(r => r.kind === kind)?.percentUsed
    const file = nextFile(await $.session.root())

    const cache = cacheTone({ isWorking: e.props.isWorking, left: at === null ? null : TTL_MS - (now - at) })
    const ctxPct = usage.context.percent
    const needsCompact = (ctxPct ?? 0) >= COMPACT_AT
    const isUp = await read($, router)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const ink = pickInk(await $.config.list().catch(() => []))
    const pal = palette(isLightTheme(await $.config.list().catch(() => [])))
    const five = limit('five_hour')
    const week = limit('seven_day')
    const tone = (pct?: number) => (pct === undefined ? ink.good : pct >= 85 ? ink.hot : pct >= COMPACT_AT ? ink.warn : ink.good)
    const cacheColor = cache.color === 'hot' ? ink.hot : cache.color === 'warn' ? ink.warn : cache.label === 'working' ? ink.accent : ink.good

    // The context as a capsule: the fill, a tick where compacting is due, the figure inside.
    const capsule = (w: number) => {
      const pct = Math.max(0, Math.min(100, ctxPct ?? 0))
      const fillW = Math.max(pct > 0 ? 8 : 0, ((w - 4) * pct) / 100)
      const tick = 2 + ((w - 4) * COMPACT_AT) / 100
      const label = usage.context.tokens === undefined ? 'context' : `${(usage.context.tokens / 1000).toFixed(1)}k · ${pct}%`
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" viewBox="0 0 ${w} 20">` +
        `<rect x=".5" y=".5" width="${w - 1}" height="19" rx="9.5" fill="${ink.surface}" stroke="${ink.border}"/>` +
        `<rect x="2" y="2" width="${fillW.toFixed(1)}" height="16" rx="8" fill="${tone(ctxPct)}" opacity=".85"/>` +
        `<line x1="${tick.toFixed(1)}" y1="4" x2="${tick.toFixed(1)}" y2="16" stroke="${ink.warn}" stroke-width="1.5" stroke-linecap="round" opacity=".9"/>` +
        `<text x="${w - 9}" y="14" text-anchor="end" font-family="${FONT}" font-size="11" font-weight="600" fill="${ink.fg}" paint-order="stroke" stroke="${ink.surface}" stroke-width="3">${label}</text>` +
        `</svg>`
      )
    }
    // The prompt cache's hour as a ring that empties; a spinner-like full ring while working.
    const ring = () => {
      const C = 2 * Math.PI * 7
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">` +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${ink.border}" stroke-width="2.5"/>` +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${cacheColor}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(Math.max(0.02, cache.frac) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 10 10)"/>` +
        `</svg>`
      )
    }

    const stats = Svg ? (
      <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        <Svg source={ring()} alt={`Prompt cache: ${cache.label}`} width={20} height={20} />
        <Text size="footnote" weight="semibold" color={cacheColor}>{cache.label}</Text>
        <Box width={1} />
        <Svg source={capsule(150)} alt={`Context ${ctxPct ?? 0}% used`} width={150} height={20} />
        {five !== undefined && five >= 60 && <Text size="footnote" color={tone(five)}>{`5h ${Math.round(five)}%`}</Text>}
        {week !== undefined && week >= 60 && <Text size="footnote" color={tone(week)}>{`wk ${Math.round(week)}%`}</Text>}
        {isUp === false && <Text size="footnote" color={ink.hot}>9router down</Text>}
      </Box>
    ) : (
      <Box flexDirection="row" gap={2} flexShrink={0}>
        <Text bold color={tint(cache.color, pal)}>{`${cache.glyph} ${cache.label}`}</Text>
        {usage.context.tokens !== undefined && (
          <Text>
            <Text dimColor>ctx </Text>
            <Text color={tint(heat(ctxPct), pal)}>{`${(usage.context.tokens / 1000).toFixed(1)}k${ctxPct !== undefined && ctxPct >= 60 ? ` ${ctxPct}%` : ''}`}</Text>
          </Text>
        )}
        {five !== undefined && five >= 60 && <Text color={tint(heat(five), pal)}>{`5h ${Math.round(five)}%`}</Text>}
        {week !== undefined && week >= 60 && <Text color={tint(heat(week), pal)}>{`wk ${Math.round(week)}%`}</Text>}
        {isUp === false && <Text color={pal.hot}>9router down</Text>}
      </Box>
    )

    const upNext = (
      <Box flexGrow={1} flexShrink={1} minWidth={10}>
        <Text wrap="truncate-end">
          <Text weight="semibold" color={ink.accent}>{'Next  '}</Text>
          {task ? <Text color={ink.fg}>{task}</Text> : <Text color={ink.faint}>nothing queued</Text>}
        </Text>
      </Box>
    )

    const buttons = (
      <Box flexDirection="row" gap={1} flexShrink={0}>
        {!e.props.isWorking && needsCompact && <Button key="compact" label={`Compact ${ctxPct}%`} variant="primary" hotkey="k" onPress={() => compactNow($, file)} />}
        {!e.props.isWorking && task && <Button key="continue" label="Continue" variant="primary" hotkey="c" onPress={() => void send($, continueText(task, file))} />}
        <Button key="gauge" label="Gauge" variant="secondary" hotkey="u" onPress={() => void $.clock.after(1, () => $.command.run({ command: 'gauge' }).catch(() => undefined))} />
        <Button key="git" label="Git" variant="secondary" hotkey="g" onPress={() => void openGit($)} />
        <Button key="details" label="Mods" variant="secondary" hotkey="d" onPress={() => void openPanel($)} />
      </Box>
    )

    // Wide: one row. Narrow: the stats on their own row so the task and buttons keep room.
    const isNarrow = (e.props.bodyColumns ?? 120) < 72
    return (
      <Box flexDirection="column">
        {isNarrow ? (
          <Box flexDirection="column">
            {stats}
            <Box flexDirection="row" gap={2}>
              {upNext}
              {buttons}
            </Box>
          </Box>
        ) : (
          <Box flexDirection="row" alignItems="center" gap={3}>
            {stats}
            {upNext}
            {buttons}
          </Box>
        )}
        {below}
      </Box>
    )
  })
}
