import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const ROOT = '/work/IntPortal/.claude/worktrees/some-branch'
const NEXT = '/work/IntPortal/.claude/NEXT.md'
const PROPS = { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 120 } as never
const PANE_PROPS = { title: 'Cockpit', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as never
const RESET = new Date(1_000_000 + (2 * 60 + 10) * 60_000).toISOString() // 2h 10m after the mocked clock

type Opts = { five?: number; week?: number; router?: boolean; tasks?: string }

function engine(on: On, pct: number, opts: Opts = {}) {
  const sent: string[] = []
  const commands: string[] = []
  const opened: string[] = []
  const placements: string[] = []
  const clock = mock.clock(on, { now: 1_000_000 } as never)
  on('session.root', () => ({ value: ROOT }))
  // another plugin's band, drawn beneath ours
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['below-plugin'] }) as never)
  on('session.usage', () => ({ value: {
    startedAt: 0,
    context: { tokens: 72_500, window: 200_000, percent: pct },
    rateLimits: [
      { kind: 'five_hour', percentUsed: opts.five ?? 10, resetsAt: RESET },
      { kind: 'seven_day', percentUsed: opts.week ?? 59 },
    ],
    cost: { usd: 0.21 },
  } }) as never)
  on('fs.exists', (_, e) => ({ value: JSON.stringify(e).includes(NEXT) }))
  on('fs.read', () => ({ value: opts.tasks ?? '- [x] F1 tokens\n- [ ] Write PLAN-2.md\n- [ ] Later thing\n' }))
  on('http.fetch', () => ({ value: { status: opts.router === false ? 503 : 200, ok: opts.router !== false, headers: {}, text: '{}' } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }) as never)
  on('process.run', (_, e) => {
    const argv = (e as unknown as { argv: string[] }).argv.join(' ')
    const out = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
    if (argv.startsWith('git status')) return out('## claude/feat...origin/claude/feat [ahead 1]\n M a.ts\n?? b.ts\n')
    if (argv.startsWith('git log')) return out('abc1234\x1fAdd the git panel\x1f3 hours ago\x1fHEAD -> claude/feat, origin/main\ndef5678\x1fFix signing\x1f2 days ago\x1f')
    if (argv.startsWith('git symbolic-ref')) return out('origin/main\n')
    if (argv.startsWith('git worktree')) return out('worktree /r\nbranch refs/heads/main\n\nworktree /r/w\nbranch refs/heads/old-pr\n')
    if (argv.startsWith('git branch')) return out('main\nold-pr\n')
    if (argv.includes('--state open')) return out(JSON.stringify([{ number: 72, title: 'Signing', headRefName: 'a', baseRefName: 'main', isDraft: false, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] }, { number: 73, title: 'Eight servers', headRefName: 'b', baseRefName: 'a', isDraft: false, statusCheckRollup: [] }]))
    if (argv.includes('--state merged')) return out('[{"headRefName":"old-pr"}]')
    return out('')
  })
  on('command.run', (_, e) => {
    commands.push(`${e.command} ${e.args}`)
    return { text: '' }
  })
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('prompt.suggest', () => ({ isShown: true }) as never)
  on('ui.open', (_, e) => {
    opened.push((e as unknown as { id: string }).id)
    placements.push((e as unknown as { placement?: string }).placement ?? 'dock')
    return { value: { isPlaced: true } } as never
  })
  return { sent, commands, opened, placements, clock }
}

const start = async ($: Engine, seconds?: number) =>
  $.session.start({ cwd: ROOT, source: 'startup', ...(seconds === undefined ? {} : { seconds_since_last_response: seconds }) } as never).catch(() => undefined)
const band = ($: Engine, surface: 'terminal' | 'desktop', over: object = {}) =>
  $.ui.mount({ plugin: 'cockpit', surface, component: 'AbovePrompt', props: { ...(PROPS as object), ...over } as never })
const panel = ($: Engine, surface: 'terminal' | 'desktop') =>
  $.ui.mount({ plugin: 'cockpit', surface, component: 'Pane', requestId: 'cockpit', props: PANE_PROPS })
const text = async (ui: { drawn: () => Promise<unknown> }) => JSON.stringify(await ui.drawn())

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface} band: one native row, only what you glance at`, async ($, on) => {
    const { sent, clock } = engine(on, 30)
    await start($, 60)
    await clock.settle()
    const ui = await band($, surface)
    const tree = await text(ui)

    expect(tree).toContain('Write PLAN-2.md') // plain text, so the app truncates it itself
    expect(tree).toContain('72.5k')
    expect(tree).toContain('below-plugin') // another plugin's band sits beneath ours
    if (surface === 'terminal') expect(tree).not.toContain('"type":"Svg"') // the terminal draws text; the desktop draws the capsule
    expect(tree).not.toContain('59%') // limits below 60% stay in Gauge
    expect(tree).not.toContain('0.21') // so does the cost
    expect(await ui.find({ key: 'compact' })).toBeUndefined()
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(5) // continue, gauge, agents, git, mods

    await ui.press({ key: 'continue' })
    await ui.press({ key: 'continue' })
    expect(sent).toHaveLength(1) // a double press sends once
    expect(sent[0]).toContain('Write PLAN-2.md')
    expect(sent[0]).toContain(NEXT)
  })

  test(`${surface} band: a status bar with the branch, how far ahead, and the changes`, async ($, on) => {
    const { clock } = engine(on, 30)
    await start($, 60)
    await clock.settle()
    const tree = await text(await band($, surface))
    expect(tree).toContain('claude/feat')
    expect(tree).toContain('↑1 ↓0')
    expect(tree).toContain('±2')
  })

  test(`${surface} band: a limit appears on the line once it passes 60%`, async ($, on) => {
    const { clock } = engine(on, 30, { five: 71, week: 91 })
    await start($)
    await clock.settle()
    const tree = await text(await band($, surface))
    expect(tree).toContain('71%')
    expect(tree).toContain('91%')
  })

  test(`${surface} band: the 5h and week limits share one gauge`, async ($, on) => {
    const { clock } = engine(on, 30, { five: 72, week: 40 })
    await start($)
    await clock.settle()
    const tree = await text(await band($, surface))
    expect(tree).toContain('72%')
    expect(tree).toContain('40%') // the week shows beside the 5h even below 60%, in the same gauge
    if (surface === 'desktop') expect(tree).toContain('5-hour limit 72% used, weekly limit 40% used')
  })

  test(`${surface} band: no limits gauge while both are under 60%`, async ($, on) => {
    const { clock } = engine(on, 30, { five: 20, week: 30 })
    await start($)
    await clock.settle()
    const tree = await text(await band($, surface))
    expect(tree).not.toContain('5h')
  })

  test(`${surface} band: Mods opens the cockpit page`, async ($, on) => {
    const { opened, clock } = engine(on, 30)
    await start($)
    await clock.settle()
    const ui = await band($, surface)
    await ui.press({ key: 'details' })
    expect(opened).toEqual(['cockpit'])
  })

  test(`${surface}: /cockpit opens the panel`, async ($, on) => {
    const { opened, clock } = engine(on, 30)
    await start($)
    await clock.settle()
    const r = await $.command.run({ command: 'cockpit', args: '', origin: { kind: 'person' }, presentation: { isFullscreen: false, columns: 120 } } as never)
    expect(JSON.stringify(r)).toContain('opened')
    expect(opened).toEqual(['cockpit'])
  })

  test(`${surface} band: the cache label counts down from the last response`, async ($, on) => {
    const { clock } = engine(on, 30)
    await start($, 18 * 60) // last answered 18 minutes ago
    await clock.settle()
    expect(await text(await band($, surface))).toContain('42m')
  })

  test(`${surface} band: an expired cache says so`, async ($, on) => {
    const { clock } = engine(on, 30)
    await start($, 90 * 60)
    await clock.settle()
    expect(await text(await band($, surface))).toContain('expired')
  })

  test(`${surface} band: 9router shows only once it has answered and then stops`, async ($, on) => {
    const { clock } = engine(on, 30, { router: false })
    await start($)
    await clock.settle()
    // never answered, so it stays hidden rather than crying wolf on a machine without 9router
    expect(await text(await band($, surface))).not.toContain('9router')
  })

  test(`${surface} band: offers Compact past 70% and keeps the plan`, async ($, on) => {
    const { commands, clock } = engine(on, 82)
    await start($)
    await clock.settle()
    const ui = await band($, surface)

    expect(await text(ui)).toContain('82%')
    await ui.press({ key: 'compact' })
    expect(commands).toHaveLength(0) // started from a timer, not inside the press
    await clock.advance(10)
    expect(commands[0]).toContain('compact Keep the current plan')
  })

  test(`${surface} band: while a turn runs only the page buttons stay, and the numbers`, async ($, on) => {
    const { clock } = engine(on, 30)
    await start($)
    await clock.settle()
    const ui = await band($, surface, { isWorking: true })
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(4) // gauge, agents, git, mods
    expect(await text(ui)).toContain('working')
    expect(await text(ui)).toContain('72.5k')
  })

  test(`${surface} band: the task line shows only when there is a task`, async ($, on) => {
    const { clock } = engine(on, 30, { tasks: '- [x] all done\n' })
    await start($)
    await clock.settle()
    const ui = await band($, surface)
    const tree = await text(ui)
    expect(tree).not.toContain('nothing queued')
    expect(tree).not.toContain('Next  ')
    expect(await ui.find({ key: 'continue' })).toBeUndefined()
    expect(await ui.find({ key: 'gauge' })).toBeDefined()
  })

  test(`${surface} band: a running /savvy-flow opens its capsule beside the context`, async ($, on) => {
    const { clock, commands } = engine(on, 30)
    const flow = { title: 'Backups and deletes', total: 7, done: 3, running: 1, phase: 'delegate', isFinished: false, tasks: [] }
    const agents = [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'done' }]
    on('state.get', (_, e, next) => {
      const ref = e as unknown as { plugin: string; key: string }
      if (ref.plugin === 'savvy-progress' && ref.key === 'flow') return { value: { value: flow, version: 1 } } as never
      if (ref.plugin === 'savvy-progress' && ref.key === 'agents') return { value: { value: agents, version: 1 } } as never
      return next(e)
    })
    await start($)
    await clock.settle()
    const ui = await band($, surface)
    const tree = await text(ui)
    expect(tree).toContain('Backups and deletes')
    expect(tree).toContain('3/7 steps')
    if (surface === 'desktop') {
      expect(tree).toContain('@keyframes open') // the capsule opens when the flow starts
      expect(tree).toContain('prefers-reduced-motion') // and holds still for anyone who asked for less motion
    }
    expect(tree).toContain('Agents 1') // running agents counted on the chip
    await ui.press({ key: 'agents' })
    await clock.settle()
    expect(commands.some(c => c.startsWith('agents-info'))).toBe(true)
  })

  test(`${surface} band: an idle flow capsule when no flow runs`, async ($, on) => {
    const { clock } = engine(on, 30)
    await start($)
    await clock.settle()
    const ui = await band($, surface)
    const tree = await text(ui)
    expect(tree).toContain('No flow') // the flow capsule is always there, empty when idle
    expect(tree).not.toContain('steps')
    expect(await ui.find({ key: 'agents' })).toBeDefined() // the Agents chip sits beside Gauge either way
  })

  test(`${surface} band: running agents get a line each, with their steps and time`, async ($, on) => {
    const { clock } = engine(on, 30)
    const agents = [
      { id: 'a1', type: 'planner', description: 'Plan the backups', status: 'running', startedAt: 1_000_000 - 80_000, stepDone: 2, stepTotal: 4 },
      { id: 'a2', type: 'code-reviewer', description: 'Review the diff', status: 'running', startedAt: 1_000_000 - 5_000 },
      { id: 'a3', type: 'tdd', description: 'Done already', status: 'done', startedAt: 0 },
    ]
    on('state.get', (_, e, next) => {
      const ref = e as unknown as { plugin: string; key: string }
      if (ref.plugin === 'savvy-progress' && ref.key === 'agents') return { value: { value: agents, version: 1 } } as never
      return next(e)
    })
    await start($)
    await clock.settle()
    const tree = await text(await band($, surface))
    expect(tree).toContain('Plan the backups')
    expect(tree).toContain('2/4')
    expect(tree).toContain('1m 20s')
    expect(tree).toContain('Review the diff')
    expect(tree).not.toContain('Done already') // finished agents stay in the panel
    expect(tree).toContain('Agents 2')
  })

  test(`${surface} band: says "no repo" outside a git repository`, async ($, on) => {
    const { clock } = engine(on, 30)
    const g = { files: [], log: [], worktrees: [], merged: [], prs: null, mergedHeads: [], at: 1_000_000, ghAt: 0,
      error: 'This folder is not a git repository.', branch: '', staged: 0, changed: 0, untracked: 0, ahead: 0, behind: 0 }
    on('state.get', (_, e, next) => {
      const ref = e as unknown as { plugin: string; key: string }
      if (ref.plugin === 'cockpit' && ref.key === 'git') return { value: { value: g, version: 1 } } as never
      return next(e)
    })
    await start($)
    await clock.settle()
    expect(await text(await band($, surface))).toContain('no repo')
  })

  if (surface === 'desktop') {
    test('desktop band: agents get different motions, and a step bar grows and glosses', async ($, on) => {
      const { clock } = engine(on, 30)
      const agents = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'].map((id, i) => ({
        id, type: 'worker', description: `Task ${i}`, status: 'running', startedAt: 1_000_000 - 1_000,
        ...(i === 0 ? { stepDone: 1, stepTotal: 3 } : {}),
      }))
      on('state.get', (_, e, next) => {
        const ref = e as unknown as { plugin: string; key: string }
        if (ref.plugin === 'savvy-progress' && ref.key === 'agents') return { value: { value: agents, version: 1 } } as never
        return next(e)
      })
      await start($)
      await clock.settle()
      const tree = await text(await band($, 'desktop'))
      expect(tree).toContain('@keyframes gl') // the step bar's gloss
      expect(tree).toContain('@keyframes f{') // and its growth to the new step
      // bounce, comet, dots, stripes (b2 and c3 draw two different ones)
      const idle = ['@keyframes m{to{transform:translateX(34px)', '@keyframes m{from{transform:translateX(-30px)', '@keyframes d{', '@keyframes st{']
      expect(idle.filter(k => tree.includes(k)).length).toBeGreaterThan(1) // the two idle agents do not share one motion
    })

    test('desktop band: the flow capsule opens once, not on every step', async ($, on) => {
      const { clock } = engine(on, 30)
      const flow = { title: 'Ship it', phase: 'build', done: 1, total: 4, running: 1, isFinished: false }
      on('state.get', (_, e, next) => {
        const ref = e as unknown as { plugin: string; key: string }
        if (ref.plugin === 'savvy-progress' && ref.key === 'flow') return { value: { value: flow, version: 1 } } as never
        return next(e)
      })
      await start($)
      await clock.settle()
      const first = await text(await band($, 'desktop'))
      expect(first).toContain('@keyframes open')
      expect(first).toContain('@keyframes st') // a running flow's fill carries drifting stripes
      flow.done = 2
      const second = await text(await band($, 'desktop'))
      expect(second).toContain('@keyframes fill') // the fill grows to the new step
      expect(second).not.toContain('@keyframes open') // the capsule stays open
    })
  }

  test(`${surface} panel: a manager of every mod, each opening its own page`, async ($, on) => {
    const { clock } = engine(on, 36)
    await start($, 18 * 60)
    await clock.settle()
    const tree = await text(await panel($, surface))

    for (const word of ['Cockpit', 'Pages', 'Desk', 'Atlas', 'Gauge', 'Git', 'File tree', 'Agents', 'Replay', 'Helpers', 'Polish', 'Reflect', 'Keep-warm', 'Skin', 'Shortcuts', 'Rebuild', 'Blast radius']) {
      expect(tree).toContain(word)
    }
    // the numbers moved to Gauge and the tasks to Desk
    for (const word of ['Prompt cache', '$0.21', 'Write PLAN-2.md']) expect(tree).not.toContain(word)
    expect(tree).toContain('#1e1f1c') // Monokai ground by default
  })

  test(`${surface} panel: follows the light theme`, async ($, on) => {
    const { clock } = engine(on, 36)
    on('config.list', () => ({ value: [{ key: 'theme', label: 'Theme', kind: 'choice', value: 'light', provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] }) as never)
    await start($)
    await clock.settle()
    const tree = await text(await panel($, surface))
    expect(tree).toContain('#f4f3ec')
    expect(tree).toContain('#4d7c0f')
  })

  test(`${surface} panel: its buttons run the mods' own commands`, async ($, on) => {
    const { sent, commands, clock } = engine(on, 36)
    await start($)
    await clock.settle()
    const ui = await panel($, surface)

    await ui.press({ key: 'quick-1' })
    expect(sent[0]).toContain('iOS Simulator')
    await ui.press({ key: 'Desk:Open' })
    await ui.press({ key: 'Atlas:Open' })
    await ui.press({ key: 'Agents:Open' })
    await ui.press({ key: 'Skin:Noir' })
    await ui.press({ key: 'Keep-warm:Stop' })
    await clock.advance(10)
    expect(commands.map(c => c.trim())).toEqual(['desk', 'atlas', 'agents-info', 'skin noir', 'keepwarm off'])
  })

  test(`${surface} panel: Float runs the mod's command with float`, async ($, on) => {
    const { commands, clock } = engine(on, 36)
    await start($)
    await clock.settle()
    const ui = await panel($, surface)
    await ui.press({ key: 'Desk:Float' })
    await clock.advance(10)
    expect(commands.map(c => c.trim())).toEqual(['desk float'])
  })

  test(`${surface} git panel: branch, a stack in merge order, tidy, and buttons that ask Claude`, async ($, on) => {
    const { sent, clock } = engine(on, 36)
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({ plugin: 'cockpit', surface, component: 'Pane', requestId: 'cockpit-git', props: PANE_PROPS })
    await clock.settle()
    const tree = await text(ui)

    for (const word of ['SOURCE CONTROL', '⎇ claude/feat', '↑1 ↓0', 'CHANGES', 'a.ts', 'GRAPH', 'Add the git panel', '3h', 'Fix signing', '2d', 'PULL REQUESTS', '#72 Signing', '#73 Eight servers', 'merged', 'Tidy up 1', 'merge the top one first']) {
      expect(tree).toContain(word)
    }
    await ui.press({ key: 'commit' })
    expect(sent[0]).toContain('uncommitted changes')
    await ui.press({ key: 'merge-72' })
    expect(sent[1]).toContain('PR #72')
    await ui.press({ key: 'tidy' })
    expect(sent[2]).toContain('old-pr')
  })

  test(`${surface}: /pulse opens a floating widget that shows the branch`, async ($, on) => {
    const { opened, placements, clock } = engine(on, 36)
    await start($)
    await clock.settle()
    await $.command.run({ command: 'pulse', args: '', origin: { kind: 'person' }, presentation: { isFullscreen: false, columns: 120 } } as never)
    expect(opened).toEqual(['cockpit-pulse'])
    expect(placements).toEqual(['widget'])
    const ui = await $.ui.mount({ plugin: 'cockpit', surface, component: 'Pane', requestId: 'cockpit-pulse', props: { ...(PANE_PROPS as object), placement: 'widget' } as never })
    await clock.settle()
    expect(await text(ui)).toContain('claude/feat')
  })
}
