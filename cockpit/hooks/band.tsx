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
// savvy ticks this every second while an agent runs, so the elapsed times here move too.
const savvyNow = atom({ plugin: 'savvy-progress', key: 'now' } as const, 0)
const AGENT_ROWS = 3

const clockText = (ms: number) => {
  const sec = Math.max(0, Math.round(ms / 1000))
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`
}

// What the flow capsule last showed, so it animates only when something changes: it opens when a
// flow starts, its fill slides when a step lands, and a finished flow stays full for a while.
const FLOW_MOTION_MS = 1_200
const FLOW_DONE_HOLD_MS = 90_000
let flowSeen = { key: '', frac: 0, changedAt: 0, fromFrac: 0, opened: false, finishedAt: 0 }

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
    const crewList = await read($, savvyAgents)
    const running = crewList.filter(a => a.status === 'running')
    const crewRunning = running.length
    if (crewRunning > 0) await read($, savvyNow) // redraw each second while agents run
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

    // savvy-flow: always shown beside the context. Idle it is a short empty capsule; a running flow
    // opens it to full width with its steps; a finished one stays full and green for a while.
    const finishedFresh = !!flow?.isFinished && (flowSeen.finishedAt === 0 || now - flowSeen.finishedAt < FLOW_DONE_HOLD_MS)
    const flowShown = flow && (!flow.isFinished || finishedFresh) ? flow : null
    const flowFrac = !flowShown ? 0 : flowShown.isFinished ? 1 : flowShown.total ? Math.min(1, flowShown.done / flowShown.total) : 0
    const flowWhere = !flowShown
      ? 'No flow'
      : flowShown.isFinished ? 'Done'
      : flowShown.phase === 'plan' ? 'Planning'
      : flowShown.phase === 'design' ? 'Designing'
      : flowShown.total ? `${flowShown.done}/${flowShown.total} steps`
      : `${flowShown.running} running`
    {
      const key = flowShown ? `${flowShown.title}|${flowShown.isFinished}` : ''
      const opening = key !== '' && !flowSeen.opened
      if (key !== flowSeen.key || flowFrac !== flowSeen.frac) {
        flowSeen = {
          key, frac: flowFrac, changedAt: now,
          fromFrac: opening ? 0 : flowSeen.frac,
          opened: key !== '',
          finishedAt: flow?.isFinished ? flowSeen.finishedAt || now : 0,
        }
      }
    }
    const flowMoving = now - flowSeen.changedAt < FLOW_MOTION_MS
    const flowColor = flowShown?.isFinished ? ink.good : ink.accent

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
    const ring = (size = 20) => {
      const C = 2 * Math.PI * 7
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20">` +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${ink.border}" stroke-width="2.5"/>` +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${cacheColor}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(Math.max(0.02, cache.frac) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 10 10)"/>` +
        `</svg>`
      )
    }
    // The flow capsule. The motion is CSS inside the drawing, so it runs where the SVG is an image
    // and stops for anyone who asked for less motion.
    const FLOW_IDLE_W = 24
    const FLOW_W = 120
    const flowCapsule = () => {
      const w = flowShown ? FLOW_W : FLOW_IDLE_W
      const fillW = Math.max(flowFrac > 0 ? 6 : 0, (w - 3) * flowFrac)
      const ease = 'cubic-bezier(.16,1,.3,1)'
      const from = flowSeen.fromFrac > 0 && fillW > 0 ? Math.min(1, ((w - 3) * flowSeen.fromFrac) / fillW) : 0
      const motion = flowMoving && flowShown
        ? `<style>` +
          `.cap{transform-box:fill-box;transform-origin:left center;animation:open .42s ${ease} both}` +
          `.fill{transform-box:fill-box;transform-origin:left center;animation:fill .6s ${ease} .12s both}` +
          `@keyframes open{from{transform:scaleX(${(FLOW_IDLE_W / FLOW_W).toFixed(3)})}to{transform:none}}` +
          `@keyframes fill{from{transform:scaleX(${from.toFixed(3)})}to{transform:none}}` +
          `@media (prefers-reduced-motion:reduce){.cap,.fill{animation:none}}` +
          `</style>`
        : ''
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10" viewBox="0 0 ${w} 10">${motion}` +
        `<g class="cap"><rect x=".5" y=".5" width="${w - 1}" height="9" rx="4.5" fill="${ink.bg}" stroke="${ink.border}"/>` +
        (fillW > 0 ? `<rect class="fill" x="1.5" y="1.5" width="${fillW.toFixed(1)}" height="7" rx="3.5" fill="${flowColor}"/>` : '') +
        `</g></svg>`
      )
    }
    const textBar = (frac: number, cells: number) => {
      const n = Math.round(cells * frac)
      return { on: '▰'.repeat(n), off: '▱'.repeat(cells - n) }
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

    // Buttons as one-row text chips: the app's native buttons are taller than a row of the band, so a
    // wrapped row of them spilled over the bar's border. A chip is exactly one row, so it never does.
    // Terminal: one-row chips with a hotkey each. Desktop: quiet text buttons, no badges; the one
    // primary action (Continue, Compact) is the only accent.
    const chip = (key: string, label: string, hotkey: string, onPress: () => void, isMain = false) =>
      Svg ? (
        <Button key={key} plain onPress={onPress}>
          <Text size="footnote" weight={isMain ? 'semibold' : 'medium'} color={isMain ? ink.accent : ink.muted}>{label}</Text>
        </Button>
      ) : (
        <Button key={key} plain hotkey={hotkey} onPress={onPress}>
          <Text weight="semibold" color={isMain ? ink.bg : ink.fg} backgroundColor={isMain ? ink.accent : ink.raised}>{` ${label} `}</Text>
        </Button>
      )
    const session = Svg ? (
      <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        <Svg source={ring()} alt={`Prompt cache: ${cache.label}`} width={20} height={20} />
        <Text size="footnote" weight="semibold" color={cacheColor}>{cache.label}</Text>
        <Box width={1} />
        <Svg source={capsule(110)} alt={`Context ${ctxPct ?? 0}% used${compactPct === null ? '' : `; compacts at ${Math.round(compactPct)}%`}`} width={110} height={10} />
        <Text size="footnote" weight="semibold" color={tone(ctxPct)} tabular>{`${ctxPct ?? 0}%`}</Text>
        {usage.context.tokens !== undefined && <Text size="footnote" color={ink.muted} tabular>{`${(usage.context.tokens / 1000).toFixed(1)}k`}</Text>}
        <Box width={2} />
        <Svg
          source={flowCapsule()}
          alt={flowShown ? `${flowShown.title}: ${flowWhere}` : 'No flow running'}
          width={flowShown ? FLOW_W : FLOW_IDLE_W}
          height={10}
        />
        {flowShown ? (
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1} minWidth={8}>
            <Text size="footnote" weight="semibold" color={flowColor} tabular>{flowWhere}</Text>
            <Text size="footnote" color={ink.fg} wrap="truncate-end">{flowShown.title}</Text>
          </Box>
        ) : (
          <Text size="footnote" color={ink.faint}>{flowWhere}</Text>
        )}
        {five !== undefined && five >= 60 && <Text size="footnote" color={tone(five)}>{`5h ${Math.round(five)}%`}</Text>}
        {week !== undefined && week >= 60 && <Text size="footnote" color={tone(week)}>{`wk ${Math.round(week)}%`}</Text>}
        {isUp === false && <Text size="footnote" color={ink.hot}>9router down</Text>}
      </Box>
    ) : (
      // The terminal gets a line of its own: text bars instead of drawings, one separator between
      // groups, and the flow right after the context so both read as one gauge.
      (() => {
        const ctxBar = textBar(Math.max(0, Math.min(100, ctxPct ?? 0)) / 100, 8)
        const flowBar = textBar(flowFrac, 6)
        return (
          <Box flexDirection="row" gap={1} flexShrink={1} flexWrap="wrap">
            <Text bold color={cacheColor}>{`${cache.glyph} ${cache.label}`}</Text>
            {sep}
            <Text>
              <Text color={tone(ctxPct)}>{ctxBar.on}</Text>
              <Text color={ink.border}>{ctxBar.off}</Text>
              <Text color={tone(ctxPct)} bold>{` ${ctxPct ?? 0}%`}</Text>
              {usage.context.tokens !== undefined && <Text dimColor>{` ${(usage.context.tokens / 1000).toFixed(1)}k`}</Text>}
            </Text>
            {sep}
            {flowShown ? (
              <Text wrap="truncate-end">
                <Text color={flowColor}>{flowBar.on}</Text>
                <Text color={ink.border}>{flowBar.off}</Text>
                <Text color={flowColor} bold>{` ${flowWhere}`}</Text>
                <Text>{` ${flowShown.title}`}</Text>
              </Text>
            ) : (
              <Text dimColor>{`${flowBar.off} ${flowWhere}`}</Text>
            )}
            {five !== undefined && five >= 60 && <Text color={tone(five)}>{`5h ${Math.round(five)}%`}</Text>}
            {week !== undefined && week >= 60 && <Text color={tone(week)}>{`wk ${Math.round(week)}%`}</Text>}
            {isUp === false && <Text color={ink.hot}>9router down</Text>}
          </Box>
        )
      })()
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

    const buttons = (
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        {!e.props.isWorking && needsCompact && chip('compact', `Compact ${ctxPct}%`, 'k', () => compactNow($, file), true)}
        {chip('gauge', 'Gauge', 'u', () => void $.clock.after(1, () => $.command.run({ command: 'gauge' }).catch(() => undefined)))}
        {chip('agents', crewRunning > 0 ? `Agents ${crewRunning}` : 'Agents', 'a', () => void $.command.run({ command: 'agents-info' }).catch(() => undefined))}
        {chip('git', 'Git', 'g', () => void openGit($))}
        {chip('details', 'Mods', 'd', () => void openPanel($))}
      </Box>
    )

    // Desktop: no card of its own (the app already draws the band's panel). Each row starts with a
    // 14px mark in one column so the text lines up: branch, cache ring, then other mods' rows
    // (Replay's play mark). Page buttons sit at the right end of the first row; the gauges are
    // spaced as groups on the second.
    if (Svg) {
      const ICON = 14
      const gauges = (
        <Box flexDirection="row" alignItems="center" columnGap={3} rowGap={0} flexWrap="wrap">
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
            <Svg source={ring(ICON)} alt={`Prompt cache: ${cache.label}`} width={ICON} height={ICON} />
            <Text size="footnote" weight="semibold" color={cacheColor} tabular>{cache.label}</Text>
          </Box>
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
            <Svg source={capsule(96)} alt={`Context ${ctxPct ?? 0}% used${compactPct === null ? '' : `; compacts at ${Math.round(compactPct)}%`}`} width={96} height={10} />
            <Text size="footnote" weight="semibold" color={tone(ctxPct)} tabular>{`${ctxPct ?? 0}%`}</Text>
            {usage.context.tokens !== undefined && <Text size="footnote" color={ink.muted} tabular>{`${(usage.context.tokens / 1000).toFixed(1)}k`}</Text>}
          </Box>
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={1} minWidth={12}>
            <Svg
              source={flowCapsule()}
              alt={flowShown ? `${flowShown.title}: ${flowWhere}` : 'No flow running'}
              width={flowShown ? FLOW_W : FLOW_IDLE_W}
              height={10}
            />
            <Text size="footnote" weight={flowShown ? 'semibold' : 'regular'} color={flowShown ? flowColor : ink.faint} tabular>{flowWhere}</Text>
            {flowShown && <Text size="footnote" color={ink.fg} wrap="truncate-end">{flowShown.title}</Text>}
          </Box>
          {(five !== undefined && five >= 60) || (week !== undefined && week >= 60) || isUp === false ? (
            <Box flexDirection="row" gap={2} alignItems="center" flexShrink={0}>
              {five !== undefined && five >= 60 && <Text size="footnote" color={tone(five)} tabular>{`5h ${Math.round(five)}%`}</Text>}
              {week !== undefined && week >= 60 && <Text size="footnote" color={tone(week)} tabular>{`wk ${Math.round(week)}%`}</Text>}
              {isUp === false && <Text size="footnote" color={ink.hot}>9router down</Text>}
            </Box>
          ) : null}
        </Box>
      )
      // Each running agent on its own line under the gauges: its steps as a bar when it reports
      // them, otherwise a slow sweep (still under reduced motion), then its type, task and time.
      const agentBar = (frac: number | null, w: number) => {
        const sweep = frac === null
          ? `<style>.sw{animation:sw 1.6s cubic-bezier(.45,0,.55,1) infinite alternate}` +
            `@keyframes sw{from{transform:translateX(0)}to{transform:translateX(${w - 26}px)}}` +
            `@media (prefers-reduced-motion:reduce){.sw{animation:none}}</style>` +
            `<rect class="sw" x="1.5" y="1.5" width="22" height="5" rx="2.5" fill="${ink.accent}" opacity=".7"/>`
          : `<rect x="1.5" y="1.5" width="${Math.max(frac > 0 ? 5 : 0, (w - 3) * frac).toFixed(1)}" height="5" rx="2.5" fill="${ink.accent}"/>`
        return (
          `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="8" viewBox="0 0 ${w} 8">` +
          `<rect x=".5" y=".5" width="${w - 1}" height="7" rx="3.5" fill="${ink.bg}" stroke="${ink.border}"/>${sweep}</svg>`
        )
      }
      const agentRows = crewRunning > 0 && (
        <Box flexDirection="column" rowGap={0}>
          {running.slice(0, AGENT_ROWS).map(a => {
            const frac = a.stepTotal ? Math.min(1, (a.stepDone ?? 0) / a.stepTotal) : null
            const steps = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}` : ''
            return (
              <Box key={a.id} flexDirection="row" gap={1} alignItems="center">
                <Box width={ICON} flexShrink={0} />
                <Svg source={agentBar(frac, 60)} alt={`${a.description}: ${steps || 'running'}`} width={60} height={8} />
                <Text size="footnote" weight="semibold" color={ink.accent}>{a.type}</Text>
                <Box flexShrink={1} minWidth={8}>
                  <Text size="footnote" color={ink.fg} wrap="truncate-end">{a.stepNote ? `${a.description} · ${a.stepNote}` : a.description}</Text>
                </Box>
                {steps && <Text size="footnote" color={ink.muted} tabular>{steps}</Text>}
                <Text size="footnote" color={ink.faint} tabular>{clockText(now - a.startedAt)}</Text>
              </Box>
            )
          })}
          {crewRunning > AGENT_ROWS && (
            <Box flexDirection="row" gap={1}>
              <Box width={ICON} flexShrink={0} />
              {chip('agents-more', `+${crewRunning - AGENT_ROWS} more running`, 'a', () => void $.command.run({ command: 'agents-info' }).catch(() => undefined))}
            </Box>
          )}
        </Box>
      )
      return (
        <Box flexDirection="column" rowGap={1}>
          <Box flexDirection="row" alignItems="center" columnGap={2} flexWrap="wrap">
            {code}
            <Box flexGrow={1} />
            <Box flexDirection="row" columnGap={2} flexShrink={0}>
              {!e.props.isWorking && needsCompact && chip('compact', `Compact ${ctxPct}%`, 'k', () => compactNow($, file), true)}
              {chip('gauge', 'Gauge', 'u', () => void $.clock.after(1, () => $.command.run({ command: 'gauge' }).catch(() => undefined)))}
              {chip('agents', crewRunning > 0 ? `Agents ${crewRunning}` : 'Agents', 'a', () => void $.command.run({ command: 'agents-info' }).catch(() => undefined))}
              {chip('git', 'Git', 'g', () => void openGit($))}
              {chip('details', 'Mods', 'd', () => void openPanel($))}
            </Box>
          </Box>
          {gauges}
          {agentRows}
          {upNext}
          {below}
        </Box>
      )
    }

    // Terminal: the code and the session on one line, running agents one per line, the chips beside
    // other mods' rows below it.
    const termAgents = crewRunning > 0 && (
      <Box flexDirection="column">
        {running.slice(0, AGENT_ROWS).map(a => {
          const frac = a.stepTotal ? Math.min(1, (a.stepDone ?? 0) / a.stepTotal) : 0
          const bar = textBar(frac, 4)
          return (
            <Text key={a.id} wrap="truncate-end">
              <Text color={ink.accent}>{a.stepTotal ? bar.on : '◐'}</Text>
              <Text color={ink.border}>{a.stepTotal ? bar.off : ''}</Text>
              <Text color={ink.accent} bold>{` ${a.type}`}</Text>
              <Text>{` ${a.description}`}</Text>
              {a.stepTotal ? <Text dimColor>{` ${a.stepDone ?? 0}/${a.stepTotal}`}</Text> : null}
              <Text dimColor>{` ${clockText(now - a.startedAt)}`}</Text>
            </Text>
          )
        })}
        {crewRunning > AGENT_ROWS && <Text dimColor>{`+${crewRunning - AGENT_ROWS} more running`}</Text>}
      </Box>
    )
    const bar = {}
    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column" {...bar}>
          <Box flexDirection="row" alignItems="center" columnGap={2} rowGap={0} flexWrap="wrap">
            {code}
            {code && sep}
            {session}
          </Box>
          {termAgents}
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
