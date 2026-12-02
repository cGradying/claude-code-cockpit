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
let flowSeen = { key: '', frac: 0, changedAt: 0, fromFrac: 0, opened: false, isOpening: false, finishedAt: 0 }
// Each running agent's last step fraction, so a new step grows the bar from where it was.
const agentSeen = new Map<string, { frac: number; from: number; changedAt: number }>()
const AGENT_MOTION_MS = 900
// Terminal: the band redraws each second while agents run, so each agent steps through its own
// four-frame spinner, one frame a second.
const SPINNERS = [['◐', '◓', '◑', '◒'], ['▖', '▘', '▝', '▗'], ['·', '•', '●', '•'], ['⠋', '⠙', '⠸', '⠴']]
// A stable number per name: the same agent keeps the same idle animation and phase across redraws.
// (FNV-1a, high bits: a plain *31 hash put every short id on the same motion.)
const hashOf = (s: string) => {
  let x = 2166136261
  for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0
  return x >>> 16
}
// Every drawing's motion stops for anyone who asked for less.
const motion = (css: string) =>
  `<style>${css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>`
// Diagonal stripes across a w x h strip, drifting one period to the right on a loop.
const stripes = (w: number, h: number, color: string, opacity: number, cls = 'st') => {
  let d = ''
  for (let x = -h - 8; x < w + 8; x += 6) d += `M${x} ${h}L${x + h} 0h3L${x + 3} ${h}z`
  return `<path class="${cls}" d="${d}" fill="${color}" opacity="${opacity}"/>`
}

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
    // The 5-hour and weekly limits as one gauge: shown once either passes 60%, both figures together.
    const limitsShown = (five ?? 0) >= 60 || (week ?? 0) >= 60
    const limitParts = [
      five !== undefined ? { label: '5h', pct: Math.round(five) } : null,
      week !== undefined ? { label: 'wk', pct: Math.round(week) } : null,
    ].filter((x): x is { label: string; pct: number } => x !== null)
    const limitsAlt = limitParts.map(l => `${l.label === '5h' ? '5-hour' : 'weekly'} limit ${l.pct}% used`).join(', ')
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
          isOpening: opening,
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
    // Both limits in one drawing: the 5-hour bar on top, the week's beneath, each in its own tone.
    const limitsBar = (w: number) => {
      const row = (pct: number | undefined, y: number) =>
        pct === undefined ? '' : `<rect x="1.5" y="${y}" width="${Math.max(pct > 0 ? 2 : 0, ((w - 3) * Math.min(100, pct)) / 100).toFixed(1)}" height="3" rx="1.5" fill="${tone(pct)}"/>`
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10" viewBox="0 0 ${w} 10">` +
        `<rect x=".5" y=".5" width="${w - 1}" height="9" rx="2.5" fill="${ink.bg}" stroke="${ink.border}"/>` +
        row(five, 1.5) + row(week, 5.5) + `</svg>`
      )
    }
    // The prompt cache's hour as a ring that empties.
    const ring = (size = 20) => {
      const C = 2 * Math.PI * 7
      // While a turn runs the cache is being written: a short arc orbits the ring instead.
      const working = cache.label === 'working'
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20">` +
        (working ? motion('.orb{transform-origin:10px 10px;animation:orb 1.1s linear infinite}@keyframes orb{to{transform:rotate(360deg)}}') : '') +
        `<circle cx="10" cy="10" r="7" fill="none" stroke="${ink.border}" stroke-width="2.5"/>` +
        (working
          ? `<circle class="orb" cx="10" cy="10" r="7" fill="none" stroke="${cacheColor}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(C * 0.28).toFixed(1)} ${C.toFixed(1)}"/>`
          : `<circle cx="10" cy="10" r="7" fill="none" stroke="${cacheColor}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(Math.max(0.02, cache.frac) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 10 10)"/>`) +
        `</svg>`
      )
    }
    // The flow capsule. The motion is CSS inside the drawing, so it runs where the SVG is an image
    // and stops for anyone who asked for less motion.
    const FLOW_IDLE_W = 24
    const FLOW_W = 120
    // Motions, each with its own job: the capsule opens once when a flow starts; the fill grows
    // from the last step; a running flow's fill carries drifting stripes; a flow still planning
    // (no steps yet) has a comet crossing the empty capsule; a finished one flashes twice.
    const flowCapsule = () => {
      const w = flowShown ? FLOW_W : FLOW_IDLE_W
      const fillW = Math.max(flowFrac > 0 ? 6 : 0, (w - 3) * flowFrac)
      const ease = 'cubic-bezier(.16,1,.3,1)'
      const from = flowSeen.fromFrac > 0 && fillW > 0 ? Math.min(1, ((w - 3) * flowSeen.fromFrac) / fillW) : 0
      const isRunning = !!flowShown && !flowShown.isFinished
      const isPlanning = isRunning && fillW === 0
      let css = ''
      if (flowMoving && flowShown) {
        if (flowSeen.isOpening) {
          css += `.cap{transform-box:fill-box;transform-origin:left center;animation:open .42s ${ease} both}` +
            `@keyframes open{from{transform:scaleX(${(FLOW_IDLE_W / FLOW_W).toFixed(3)})}to{transform:none}}`
        }
        css += `.fill{transform-box:fill-box;transform-origin:left center;animation:fill .6s ${ease} .12s both}` +
          `@keyframes fill{from{transform:scaleX(${from.toFixed(3)})}to{transform:none}}`
        if (flowShown.isFinished) css += `.fill{animation:fill .6s ${ease} both,done .5s ease-in-out .6s 2}@keyframes done{50%{opacity:.35}}`
      }
      if (isRunning && !isPlanning) css += `.st{animation:st .9s linear infinite}@keyframes st{to{transform:translateX(6px)}}`
      if (isPlanning) css += `.comet{animation:comet 1.5s cubic-bezier(.45,0,.55,1) infinite}@keyframes comet{from{transform:translateX(-34px)}to{transform:translateX(${w}px)}}`
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10" viewBox="0 0 ${w} 10">${css ? motion(css) : ''}` +
        `<defs><clipPath id="in"><rect x="1.5" y="1.5" width="${w - 3}" height="7" rx="3.5"/></clipPath>` +
        `<linearGradient id="cg"><stop offset="0" stop-color="${flowColor}" stop-opacity="0"/><stop offset="1" stop-color="${flowColor}"/></linearGradient></defs>` +
        `<g class="cap"><rect x=".5" y=".5" width="${w - 1}" height="9" rx="4.5" fill="${ink.bg}" stroke="${ink.border}"/>` +
        (fillW > 0
          ? `<g class="fill"><rect x="1.5" y="1.5" width="${fillW.toFixed(1)}" height="7" rx="3.5" fill="${flowColor}"/>` +
            (isRunning ? `<g clip-path="url(#in)"><svg x="1.5" y="1.5" width="${fillW.toFixed(1)}" height="7" overflow="hidden">${stripes(fillW, 7, '#ffffff', 0.22)}</svg></g>` : '') +
            `</g>`
          : '') +
        (isPlanning ? `<g clip-path="url(#in)"><rect class="comet" x="1.5" y="1.5" width="32" height="7" rx="3.5" fill="url(#cg)"/></g>` : '') +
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
    ) || (g && (g.error !== null || !g.branch) && (
      // outside a repository (or on a detached HEAD) the slot says so instead of sitting empty
      <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {Svg && <Svg source={iconSvg('branch', ink.faint, 14)} alt="" width={14} height={14} />}
        <Text size="footnote" color={ink.faint}>{g.error !== null ? 'no repo' : 'detached'}</Text>
      </Box>
    ))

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
        {limitsShown && <Text size="footnote" color={tone(Math.max(five ?? 0, week ?? 0))}>{limitParts.map(l => `${l.label} ${l.pct}%`).join(' · ')}</Text>}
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
            {limitsShown && (
              <Text>
                {limitParts.map((l, i) => (
                  <Text key={l.label}>
                    {i > 0 && <Text color={ink.border}>{' · '}</Text>}
                    <Text dimColor>{`${l.label} `}</Text>
                    <Text color={tone(l.pct)} bold={l.pct >= 60}>{`${l.pct}%`}</Text>
                  </Text>
                ))}
              </Text>
            )}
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
          {limitsShown && (
            <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
              <Svg source={limitsBar(36)} alt={limitsAlt} width={36} height={10} />
              {limitParts.map((l, i) => (
                <Box key={l.label} flexDirection="row" gap={1} alignItems="center">
                  {i > 0 && <Text size="footnote" color={ink.border}>·</Text>}
                  <Text size="footnote" color={ink.muted}>{l.label}</Text>
                  <Text size="footnote" weight={l.pct >= 60 ? 'semibold' : 'regular'} color={tone(l.pct)} tabular>{`${l.pct}%`}</Text>
                </Box>
              ))}
            </Box>
          )}
          {isUp === false && <Text size="footnote" color={ink.hot}>9router down</Text>}
        </Box>
      )
      // Each running agent on its own line under the gauges: its steps as a bar when it reports
      // them, otherwise a slow sweep (still under reduced motion), then its type, task and time.
      // An agent with steps: its fill grows from the last step and a gloss runs along it. An agent
      // without steps gets one of four idle motions, picked by its id so neighbours differ and each
      // keeps its own across redraws: bounce, comet, breathing dots or drifting stripes. The source
      // only changes when the steps do, so a redraw never restarts a motion mid-way.
      const agentBar = (a: (typeof running)[number], frac: number | null, w: number) => {
        const h = hashOf(`${a.type}:${a.id}`)
        const lag = `-${((h % 997) / 997 * 1.6).toFixed(2)}s`
        const c = ink.accent
        let body: string
        let css: string
        if (frac !== null) {
          const fillW = Math.max(frac > 0 ? 5 : 0, (w - 3) * frac)
          const seen = agentSeen.get(a.id)
          if (!seen || seen.frac !== frac) agentSeen.set(a.id, { frac, from: seen ? seen.frac : 0, changedAt: now })
          const s = agentSeen.get(a.id)!
          const from = fillW > 0 ? Math.min(1, ((w - 3) * s.from) / fillW) : 0
          const growing = now - s.changedAt < AGENT_MOTION_MS
          css = (growing ? `.f{transform-box:fill-box;transform-origin:left center;animation:f .55s cubic-bezier(.16,1,.3,1) both}@keyframes f{from{transform:scaleX(${from.toFixed(3)})}to{transform:none}}` : '') +
            `.gl{animation:gl 2.2s ease-in-out ${lag} infinite}@keyframes gl{from{transform:translateX(-14px)}to{transform:translateX(${(fillW + 14).toFixed(0)}px)}}`
          body = fillW > 0
            ? `<g class="f"><rect x="1.5" y="1.5" width="${fillW.toFixed(1)}" height="5" rx="2.5" fill="${c}"/>` +
              `<svg x="1.5" y="1.5" width="${fillW.toFixed(1)}" height="5" overflow="hidden"><rect class="gl" x="0" y="0" width="9" height="5" fill="#ffffff" opacity=".35" transform="skewX(-20)"/></svg></g>`
            : ''
        } else {
          const kind = h % 4
          if (kind === 0) {
            css = `.m{animation:m 1.6s cubic-bezier(.45,0,.55,1) ${lag} infinite alternate}@keyframes m{to{transform:translateX(${w - 26}px)}}`
            body = `<rect class="m" x="1.5" y="1.5" width="22" height="5" rx="2.5" fill="${c}" opacity=".75"/>`
          } else if (kind === 1) {
            css = `.m{animation:m 1.4s linear ${lag} infinite}@keyframes m{from{transform:translateX(-30px)}to{transform:translateX(${w}px)}}`
            body = `<defs><linearGradient id="g"><stop offset="0" stop-color="${c}" stop-opacity="0"/><stop offset="1" stop-color="${c}"/></linearGradient></defs>` +
              `<svg x="1.5" y="1.5" width="${w - 3}" height="5" overflow="hidden"><rect class="m" x="0" y="0" width="28" height="5" rx="2.5" fill="url(#g)"/></svg>`
          } else if (kind === 2) {
            css = `.d{animation:d 1.2s ease-in-out infinite}.d2{animation-delay:.2s}.d3{animation-delay:.4s}@keyframes d{0%,100%{opacity:.2}40%{opacity:1}}`
            body = [-9, 0, 9].map((dx, i) => `<circle class="d${i ? ` d${i + 1}` : ''}" cx="${w / 2 + dx}" cy="4" r="2" fill="${c}"/>`).join('')
          } else {
            css = `.st{animation:st .8s linear infinite}@keyframes st{to{transform:translateX(6px)}}`
            body = `<svg x="1.5" y="1.5" width="${w - 3}" height="5" overflow="hidden">${stripes(w - 3, 5, c, 0.6)}</svg>`
          }
        }
        return (
          `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="8" viewBox="0 0 ${w} 8">${motion(css)}` +
          `<rect x=".5" y=".5" width="${w - 1}" height="7" rx="3.5" fill="${ink.bg}" stroke="${ink.border}"/>${body}</svg>`
        )
      }
      for (const id of agentSeen.keys()) if (!running.some(a => a.id === id)) agentSeen.delete(id)
      const agentRows = crewRunning > 0 && (
        <Box flexDirection="column" rowGap={0}>
          {running.slice(0, AGENT_ROWS).map(a => {
            const frac = a.stepTotal ? Math.min(1, (a.stepDone ?? 0) / a.stepTotal) : null
            const steps = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}` : ''
            return (
              <Box key={a.id} flexDirection="row" gap={1} alignItems="center">
                <Box width={ICON} flexShrink={0} />
                <Svg source={agentBar(a, frac, 60)} alt={`${a.description}: ${steps || 'running'}`} width={60} height={8} />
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
              <Text color={ink.accent}>{a.stepTotal ? bar.on : SPINNERS[hashOf(`${a.type}:${a.id}`) % SPINNERS.length][Math.floor(now / 1000) % 4]}</Text>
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
