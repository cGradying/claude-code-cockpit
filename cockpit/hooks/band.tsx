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
  nextFile,
  openTasks,
  projectRoot,
} from './shared'
import type { Quick } from '../types'
import { refresh as refreshGit, GH_FRESH_MS } from './git'
import { FONT, iconSvg, pickInk } from './ink'
import { applyLook } from './look'

const lastAt = atom({ plugin: 'cockpit', key: 'lastAt' } as const, null)
const tick = atom({ plugin: 'cockpit', key: 'tick' } as const, 0)
const next = atom({ plugin: 'cockpit', key: 'next' } as const, null)
const tasks = atom({ plugin: 'cockpit', key: 'tasks' } as const, [])
// null: 9router never answered this session, so it stays hidden
const router = atom({ plugin: 'cockpit', key: 'router' } as const, null)
const quick = atom({ plugin: 'cockpit', key: 'quick' } as const, [])
const git = atom({ plugin: 'cockpit', key: 'git' } as const, null)
// savvy-progress's own state, read only: its task steps are drawn inside the bar, not on a row of their own.
const savvyFlow = atom({ plugin: 'savvy-progress', key: 'flow' } as const, null)
const savvyAgents = atom({ plugin: 'savvy-progress', key: 'agents' } as const, [])

// Read once per load: the repo's web address and where compaction runs (a share of the window).
let repoUrl: string | null | undefined
let compactPct: number | null = null
let ghAt = 0

async function learn($: EngineInterface) {
  if (repoUrl === undefined) {
    const r = await $.process.run(['git', 'remote', 'get-url', 'origin'], { timeoutMs: 5_000 }).catch(() => null)
    const url = r && r.exitCode === 0 ? r.stdout.trim() : ''
    const m = /github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/.exec(url)
    repoUrl = m ? `https://github.com/${m[1]}` : null
  }
  const u = await $.session.usage({ breakdown: 'summary', columns: 80 }).catch(() => null)
  const b = u?.context.breakdown
  compactPct = b?.autoCompactThreshold && b.rawMaxTokens ? (b.autoCompactThreshold / b.rawMaxTokens) * 100 : null
}

async function loadQuick($: EngineInterface) {
  const root = projectRoot(await $.session.root())
  const file = `${root}/.claude/quick.json`
  const own: Quick[] | null = (await $.fs.exists(file)) ? JSON.parse(await $.fs.read(file)) : null
  const found = own ?? DEFAULT_QUICK.find(([re]) => re.test(root))?.[1] ?? []
  await update($, quick, () => found.slice(0, 4))
}

async function pulse($: EngineInterface) {
  await update($, tick, n => n + 1)
  const at = await $.clock.now()
  const withGh = at - ghAt > GH_FRESH_MS
  if (withGh) ghAt = at
  void refreshGit($, withGh).catch(() => undefined)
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

const openGit = ($: EngineInterface, isFloat = false) =>
  $.ui.open(isFloat ? { id: GIT_PANEL, title: 'Git', placement: 'widget' } : { id: GIT_PANEL, title: 'Git' })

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
    await $.command.register({ name: 'pulse', description: 'Floating glance: branch, checks, prompt cache and context' })
    await $.command.register({ name: 'look', description: 'Monokai look for the whole app: /look on, /look off' })
    await loadQuick($).catch(() => undefined)
    void applyLook($).catch(() => undefined)
    void learn($).catch(() => undefined)
    void pulse($)
    $.clock.every(30_000, () => void pulse($))

    return nextHook(e)
  })

  let warnedCompact = false
  on('turn.complete', async ($, e, nextHook) => {
    const pct = (await $.session.usage()).context.percent ?? 0
    if (e.agentId === undefined) void learn($).catch(() => undefined)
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

  on('command.run', { command: 'git' }, async ($, e) => {
    const opened = await openGit($, e.args.trim() === 'float')
    return { text: opened.isPlaced ? 'Git panel opened.' : `The panel waits: ${opened.reason}` }
  })

  // The status bar above the prompt: where the code stands, then the session, then what to do next.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, nextHook) => {
    if (e.props.hasSurvey) return nextHook(e)

    // What other plugins draw in this slot (replay hint, reflect proposal, ...) sits beneath our row.
    const below = await nextHook(e)
    await read($, tick) // the 30-second pulse redraws the countdown
    const at = await read($, lastAt)
    const task = await read($, next)
    const g = await read($, git)
    const flow = await read($, savvyFlow)
    const crew = (await read($, savvyAgents)).length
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
    const Link = 'Link' in ui ? ui.Link : null
    const ink = pickInk(await $.config.list().catch(() => []))
    const five = limit('five_hour')
    const week = limit('seven_day')
    const tone = (pct?: number) => (pct === undefined ? ink.good : pct >= 85 ? ink.hot : pct >= COMPACT_AT ? ink.warn : ink.good)
    const cacheColor = cache.color === 'hot' ? ink.hot : cache.color === 'warn' ? ink.warn : cache.label === 'working' ? ink.accent : ink.good
    const ctxText = usage.context.tokens === undefined ? 'context' : `${(usage.context.tokens / 1000).toFixed(1)}k · ${ctxPct ?? 0}%`

    // the branch's pull request and its checks, when gh knows them
    const pr = g?.prs?.find(p => p.head === g.branch) ?? null
    const ci = pr ? pr.checks : null
    const ciColor = ci === 'pass' ? ink.good : ci === 'fail' ? ink.hot : ci === 'pending' ? ink.warn : ink.faint
    const dirty = g ? g.staged + g.changed + g.untracked : 0

    // The context as a slim bar: the fill and a tick where auto-compaction runs; the figures sit beside it.
    const capsule = (w: number) => {
      const pct = Math.max(0, Math.min(100, ctxPct ?? 0))
      const fillW = Math.max(pct > 0 ? 6 : 0, ((w - 2) * pct) / 100)
      const tick = compactPct === null ? null : 1 + ((w - 2) * Math.min(100, compactPct)) / 100
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10" viewBox="0 0 ${w} 10">` +
        `<rect x=".5" y=".5" width="${w - 1}" height="9" rx="4.5" fill="${ink.bg}" stroke="${ink.border}"/>` +
        `<rect x="1.5" y="1.5" width="${fillW.toFixed(1)}" height="7" rx="3.5" fill="${tone(ctxPct)}"/>` +
        (tick === null ? '' : `<line x1="${tick.toFixed(1)}" y1="0" x2="${tick.toFixed(1)}" y2="10" stroke="${ink.warn}" stroke-width="1.5"/>`) +
        `</svg>`
      )
    }
    // The prompt cache's hour as a ring that empties.
    const ring = () => {
      const C = 2 * Math.PI * 7
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">` +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${ink.border}" stroke-width="2.5"/>` +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${cacheColor}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(Math.max(0.02, cache.frac) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 10 10)"/>` +
        `</svg>`
      )
    }
    const dot = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="${color}"/></svg>`
    const sep = <Text color={ink.border}>│</Text>

    // where the code stands: branch, ahead/behind, changes, the PR's checks, a link to the repo
    const code = g && g.error === null && g.branch && (
      <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {Svg && <Svg source={iconSvg('branch', ink.accent, 14)} alt="" width={14} height={14} />}
        <Text size="footnote" weight="semibold" color={ink.fg}>{g.branch}</Text>
        {(g.ahead > 0 || g.behind > 0) && <Text size="footnote" color={ink.muted} tabular>{`↑${g.ahead} ↓${g.behind}`}</Text>}
        {dirty > 0 && <Text size="footnote" color={ink.warn} tabular>{`±${dirty}`}</Text>}
        {pr && (
          <Box flexDirection="row" gap={1} alignItems="center">
            {Svg ? <Svg source={dot(ciColor)} alt={`checks ${ci}`} width={10} height={10} /> : <Text color={ciColor}>●</Text>}
            {Link && repoUrl ? <Link href={`${repoUrl}/pull/${pr.number}`} label={`#${pr.number}`} /> : <Text size="footnote" color={ink.muted}>{`#${pr.number}`}</Text>}
          </Box>
        )}
        {Link && repoUrl && <Link key="gh" href={repoUrl} label={repoUrl.replace('https://github.com/', '')} />}
      </Box>
    )

    const session = Svg ? (
      <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        <Svg source={ring()} alt={`Prompt cache: ${cache.label}`} width={20} height={20} />
        <Text size="footnote" weight="semibold" color={cacheColor}>{cache.label}</Text>
        <Box width={1} />
        <Svg source={capsule(110)} alt={`Context ${ctxPct ?? 0}% used${compactPct === null ? '' : `; compacts at ${Math.round(compactPct)}%`}`} width={110} height={10} />
        {usage.context.tokens !== undefined && <Text size="footnote" color={ink.muted} tabular>{`${(usage.context.tokens / 1000).toFixed(1)}k`}</Text>}
        <Text size="footnote" weight="semibold" color={tone(ctxPct)} tabular>{`${ctxPct ?? 0}%`}</Text>
        {five !== undefined && five >= 60 && <Text size="footnote" color={tone(five)}>{`5h ${Math.round(five)}%`}</Text>}
        {week !== undefined && week >= 60 && <Text size="footnote" color={tone(week)}>{`wk ${Math.round(week)}%`}</Text>}
        {isUp === false && <Text size="footnote" color={ink.hot}>9router down</Text>}
      </Box>
    ) : (
      <Box flexDirection="row" gap={2} flexShrink={0}>
        <Text bold color={cacheColor}>{`${cache.glyph} ${cache.label}`}</Text>
        {usage.context.tokens !== undefined && (
          <Text>
            <Text dimColor>ctx </Text>
            <Text color={(ctxPct ?? 0) >= 60 ? tone(ctxPct) : undefined}>{`${(usage.context.tokens / 1000).toFixed(1)}k${ctxPct !== undefined && ctxPct >= 60 ? ` ${ctxPct}%` : ''}`}</Text>
          </Text>
        )}
        {five !== undefined && five >= 60 && <Text color={tone(five)}>{`5h ${Math.round(five)}%`}</Text>}
        {week !== undefined && week >= 60 && <Text color={tone(week)}>{`wk ${Math.round(week)}%`}</Text>}
        {isUp === false && <Text color={ink.hot}>9router down</Text>}
      </Box>
    )

    // Buttons as one-row text chips: the app's native buttons are taller than a row of the band, so a
    // wrapped row of them spilled over the bar's border. A chip is exactly one row, so it never does.
    const chip = (key: string, label: string, hotkey: string, onPress: () => void, isMain = false) => (
      <Button key={key} plain hotkey={hotkey} onPress={onPress}>
        <Text weight="semibold" color={isMain ? ink.bg : ink.fg} backgroundColor={isMain ? ink.accent : ink.raised}>{` ${label} `}</Text>
      </Button>
    )
    // the next task gets its own line only when there is one
    const upNext = task && (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={10}>
          <Text wrap="truncate-end">
            <Text weight="semibold" color={ink.accent}>{'Next  '}</Text>
            <Text color={ink.fg}>{task}</Text>
          </Text>
        </Box>
        {!e.props.isWorking && chip('continue', 'Continue', 'c', () => void send($, continueText(task, file)), true)}
      </Box>
    )

    // The task's steps, while a /savvy-flow runs: a bar, the title and how far along it is.
    const steps = flow && !flow.isFinished && (() => {
      const frac = flow.total ? Math.min(1, flow.done / flow.total) : 0
      const where =
        flow.phase === 'plan' ? 'planning'
        : flow.phase === 'design' ? 'designing'
        : flow.total ? `${flow.done}/${flow.total} steps`
        : `${flow.running} running`
      const stepsSvg = (w: number) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10" viewBox="0 0 ${w} 10">` +
        `<rect x=".5" y=".5" width="${w - 1}" height="9" rx="4.5" fill="${ink.bg}" stroke="${ink.border}"/>` +
        `<rect x="1.5" y="1.5" width="${Math.max(frac > 0 ? 6 : 0, (w - 3) * frac).toFixed(1)}" height="7" rx="3.5" fill="${ink.accent}"/>` +
        `</svg>`
      const cells = 12
      const filled = Math.round(cells * frac)
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          {Svg ? (
            <Svg source={stepsSvg(110)} alt={`${flow.title}: ${where}`} width={110} height={10} />
          ) : (
            <Text color={ink.accent}>{'█'.repeat(filled)}<Text color={ink.border}>{'░'.repeat(cells - filled)}</Text></Text>
          )}
          <Box flexShrink={1} minWidth={8}>
            <Text wrap="truncate-end" color={ink.fg} weight="semibold">{flow.title}</Text>
          </Box>
          <Text color={ink.muted} tabular>{where}</Text>
          {crew > 0 && chip('agents', `${crew} agents`, 'a', () => void $.command.run({ command: 'agents-info' }).catch(() => undefined))}
        </Box>
      )
    })()

    const buttons = (
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        {!e.props.isWorking && needsCompact && chip('compact', `Compact ${ctxPct}%`, 'k', () => compactNow($, file), true)}
        {chip('gauge', 'Gauge', 'u', () => void $.clock.after(1, () => $.command.run({ command: 'gauge' }).catch(() => undefined)))}
        {chip('git', 'Git', 'g', () => void openGit($))}
        {chip('details', 'Mods', 'd', () => void openPanel($))}
      </Box>
    )

    // The bar holds where the code stands and the session; the buttons sit on the row below,
    // right-aligned beside whatever other mods draw there (replay's hint), with room between.
    const bar = Svg ? { borderStyle: 'round', borderColor: ink.border, backgroundColor: ink.surface, paddingX: 2 } : {}
    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column" {...bar}>
          <Box flexDirection="row" alignItems="center" columnGap={3} flexWrap="wrap">
            {code}
            {code && sep}
            {session}
          </Box>
          {steps}
          {upNext}
        </Box>
        <Box flexDirection="row" alignItems="center" columnGap={2} flexWrap="wrap">
          <Box flexShrink={1}>{below}</Box>
          <Box flexGrow={1} />
          {buttons}
        </Box>
      </Box>
    )
  })
}
