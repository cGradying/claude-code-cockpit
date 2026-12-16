import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextBreakdown } from 'claude-code'

import { dotSvg, iconSvg, pickInk, tokens } from './ink'
import type { IconName } from './ink'
import { cacheSvg, catColors, pace, paceSvg, ringSvg, tips, until } from './pictures'

const PANE = 'gauge'
const TITLE = 'Gauge'
// ponytail: assumes the 1-hour prompt-cache TTL; the engine does not expose the TTL in use
const TTL_MS = 60 * 60 * 1000
// kept across sessions: 'off' once the person ran `/gauge bar off`
const BAR_KEY = 'gauge.bar'

const version = atom({ plugin: 'gauge', key: 'version' } as const, 0)
const history = atom({ plugin: 'gauge', key: 'history' } as const, [], { shape: 'samples-1' })
const busy = atom({ plugin: 'gauge', key: 'busy' } as const, false)
const tick = atom({ plugin: 'gauge', key: 'tick' } as const, 0)

// The last breakdown is the module's own, so a reload measures again.
let last: { at: number; b: SessionContextBreakdown; detail: 'summary' | 'full' } | null = null
// set when a measure came back empty, so the pane says so instead of asking again forever
let failure: string | null = null
let ringDrawn = false
let ticking = false

async function measure($: EngineInterface, detail: 'summary' | 'full') {
  await update($, busy, () => true)
  try {
    const u = await $.session.usage({ breakdown: detail, columns: 120 })
    if (u.context.breakdown) {
      last = { at: await $.clock.now(), b: u.context.breakdown, detail }
      failure = null
    } else failure = 'The engine gave no breakdown yet; it comes after the first answer.'
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  await update($, busy, () => false)
  await update($, version, v => v + 1)
}

async function open($: EngineInterface, placement?: 'widget') {
  await $.ui.open({ id: PANE, title: TITLE, ...(placement && { placement }) })
  void $.clock.after(1, () => measure($, 'summary'))
  // the cache countdown moves once a minute while the pane is up
  if (!ticking) {
    ticking = true
    void $.clock.every(60_000, () => update($, tick, n => n + 1))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'gauge', description: 'Open Gauge: context window, prompt cache, plan limits and what to turn off. /gauge bar on|off' })
    const r = await next(e)
    // the bar: every desktop chat starts with Gauge as a widget, unless the person turned it off
    if (e.surface === 'desktop' && e.isInteractive && (await $.store.get(BAR_KEY).catch(() => undefined)) !== 'off') void open($, 'widget')
    return r
  })

  on('command.run', { command: 'gauge' }, async ($, e) => {
    const [arg, flag] = e.args.trim().split(' ').filter(Boolean)
    if (arg === 'bar' && flag === 'off') {
      await $.store.set(BAR_KEY, 'off')
      return { text: 'Gauge bar off: new chats start without it. /gauge bar turns it back on.' }
    }
    if (arg === 'bar') {
      await $.store.set(BAR_KEY, 'on')
      await open($, 'widget')
      return { text: 'Gauge bar on in every new chat. Drag it to the top edge of the chat to dock it there as a bar.' }
    }
    const float = arg === 'float'
    await open($, float ? 'widget' : undefined)
    return { text: float ? 'Gauge floating over the chat.' : 'Gauge opened in the side panel.' }
  })

  // One sample per finished turn: the pace line, and the cache clock's start.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    // the main conversation's turns only: a subagent's turn neither refreshes the cache nor grows this window
    if (e.agentId !== undefined) return r
    const u = await $.session.usage()
    if (u.context.tokens !== undefined) {
      const at = await $.clock.now()
      const tokensNow = u.context.tokens
      await update($, history, list => [...list, { at, tokens: tokensNow }].slice(-80))
    }
    const panes = await $.ui.panes().catch(() => [])
    if (panes.some(p => p.id === PANE)) void $.clock.after(1, () => measure($, 'summary'))
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, version)
    await read($, tick)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const ink = pickInk(await $.config.list().catch(() => []))
    const hist = await read($, history)
    const isBusy = await read($, busy)
    const u = await $.session.usage()
    const now = await $.clock.now()

    const icon = (name: IconName, color = ink.faint, size = 14) => (Svg ? <Svg source={iconSvg(name, color, size)} alt="" width={size} height={size} /> : null)
    const dot = (color: string) => (Svg ? <Svg source={dotSvg(color)} alt="" width={10} height={10} /> : <Text color={color}>●</Text>)
    const heading = (name: IconName, label: string, extra?: string) => (
      <Box flexDirection="row" gap={1} alignItems="center">
        {icon(name)}
        <Text size="footnote" weight="semibold" color={ink.muted}>{label}</Text>
        {extra && <Text size="footnote" color={ink.faint} tabular>{extra}</Text>}
      </Box>
    )
    const card = (key: string, children: JSX.Element) => (
      <Box key={key} flexDirection="column" gap={1} borderStyle="round" borderColor={ink.border} backgroundColor={ink.surface} paddingX={2} paddingY={1}>
        {children}
      </Box>
    )
    // a share bar: the track, the fill in percent; always exactly as wide as its row
    const bar = (pct: number, color: string) => (
      <Box width="100%" height={1} backgroundColor={ink.border}>
        <Box width={`${Math.max(1, Math.min(100, Math.round(pct)))}%`} height={1} backgroundColor={color} />
      </Box>
    )
    const line = (key: string, label: string, value: string, share?: number, color?: string) => (
      <Box key={key} flexDirection="column">
        <Box flexDirection="row" gap={1} alignItems="center">
          {color && dot(color)}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text color={ink.fg} wrap="truncate-start">{label}</Text>
          </Box>
          <Text color={ink.muted} wrap="truncate" tabular>{value}</Text>
        </Box>
        {share !== undefined && bar(share, color ?? ink.accent)}
      </Box>
    )

    if (!last) {
      if (failure === null && !isBusy) void $.clock.after(1, () => measure($, 'summary'))
      return (
        <Box flexDirection="column" gap={1} paddingX={2} paddingY={1} backgroundColor={ink.bg} flexGrow={1}>
          <Text color={ink.muted} wrap="wrap">{failure ?? 'Measuring the context window…'}</Text>
          {failure !== null && (
            <Box flexDirection="row">
              <Button key="retry" label="Try again" variant="secondary" onPress={() => void measure($, 'summary')} />
            </Box>
          )}
        </Box>
      )
    }
    const b = last.b
    const W = Math.round(Math.max(300, Math.min(640, (e.props.bodyColumns ?? 60) * 7.6 - 56)))
    const colors = catColors(b, ink)
    const tokensNow = u.context.tokens ?? b.totalTokens
    const pct = u.context.percent ?? b.percentage
    const tone = pct >= 85 ? ink.hot : pct >= 60 ? ink.warn : ink.good
    const ring = ringSvg({ b, colors, ink, W, tokensNow, window: u.context.window, pct, animate: !ringDrawn, tone })
    ringDrawn = true
    const p = pace(hist, b.autoCompactThreshold ?? u.context.window)
    const used = b.categories.filter(c => c.kind !== 'free' && c.tokens > 0).sort((x, y) => y.tokens - x.tokens)
    const servers = new Map<string, { t: number; n: number; loaded: number }>()
    for (const tool of b.mcpTools) {
      const s = servers.get(tool.serverName) ?? { t: 0, n: 0, loaded: 0 }
      s.n++
      if (tool.isLoaded) {
        s.t += tool.tokens
        s.loaded++
      }
      servers.set(tool.serverName, s)
    }
    if (e.props.placement === 'widget') {
      const mini = ringSvg({ b, colors, ink, W: 96, tokensNow, window: u.context.window, pct, animate: false, tone, mini: true })
      const lastAt = hist.length ? hist[hist.length - 1]!.at : null
      const cl = lastAt === null ? null : TTL_MS - (now - lastAt)
      const cacheLine = cl === null ? 'cache: no turn yet' : cl <= 0 ? 'cache expired' : `cache ${Math.ceil(cl / 60_000)} min left`
      const limit = (kind: string, label: string) => {
        const r = u.rateLimits.find(x => x.kind === kind)
        if (!r) return null
        const reset = r.resetsAt ? Date.parse(r.resetsAt) - now : NaN
        const color = r.percentUsed >= 85 ? ink.hot : r.percentUsed >= 60 ? ink.warn : ink.fg
        return { text: `${label} ${Math.round(r.percentUsed)}%${Number.isFinite(reset) ? ` · ${until(reset)}` : ''}`, color }
      }
      const limits = [limit('five_hour', '5h'), limit('seven_day', 'Week')].filter(x => x !== null)
      // docked on the chat's top edge: one thin row, read left to right
      if (e.props.anchoredEdges?.includes('top')) {
        const item = (key: string, text: string, color: string) => <Text key={key} size="footnote" color={color} wrap="truncate" tabular>{text}</Text>
        return (
          <Box flexDirection="row" gap={3} alignItems="center" paddingX={2} backgroundColor={ink.bg} flexGrow={1}>
            {Svg && <Svg source={mini.svg} alt={`Context window ${pct}% used`} width={28} height={Math.round((mini.H * 28) / 96)} />}
            {item('ctx', `Context ${pct}%`, tone)}
            {limits.map((l, i) => item(`lim${i}`, l.text, l.color))}
            {u.cost && item('cost', `$${u.cost.usd.toFixed(2)}`, ink.muted)}
            {item('cache', cacheLine, ink.muted)}
          </Box>
        )
      }
      return (
        <Box flexDirection="row" gap={2} alignItems="center" paddingX={2} paddingY={1} backgroundColor={ink.bg} flexGrow={1}>
          {Svg && <Svg source={mini.svg} alt={`Context window ${pct}% used`} width={96} height={mini.H} />}
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Text size="heading" weight="semibold" color={tone} wrap="truncate">{`${pct}%`}</Text>
            <Text size="footnote" color={ink.fg} wrap="truncate">{`${tokens(tokensNow)} of ${tokens(u.context.window)}`}</Text>
            {limits.map((l, i) => <Text key={`lim${i}`} size="footnote" color={l.color} wrap="truncate" tabular>{l.text}</Text>)}
            <Text size="footnote" color={ink.muted} wrap="truncate">{cacheLine}</Text>
            {p && p.left !== null && <Text size="footnote" color={p.left <= 5 ? ink.hot : p.left <= 15 ? ink.warn : ink.muted} wrap="truncate">{`~${p.left} turns to ${b.autoCompactThreshold ? 'compaction' : 'full'}`}</Text>}
          </Box>
        </Box>
      )
    }
    const advice = tips(b)
    const ago = Math.round((now - last.at) / 1000)

    // the prompt cache: an hour from the last finished turn
    const lastAt = hist.length ? hist[hist.length - 1]!.at : null
    const left = lastAt === null ? null : TTL_MS - (now - lastAt)
    const cacheColor = left === null || left <= 0 ? ink.hot : left > 10 * 60_000 ? ink.good : ink.warn
    const cacheText = left === null ? 'no turn yet' : left <= 0 ? 'expired: the next message rewrites the context at full price' : `${Math.ceil(left / 60_000)} min left of the hour`
    const memTotal = b.memoryFiles.reduce((a, f) => a + f.tokens, 0)
    const memMax = Math.max(1, ...b.memoryFiles.map(f => f.tokens))
    const srvMax = Math.max(1, ...[...servers.values()].map(s => s.t))

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1} backgroundColor={ink.bg}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          {icon('gauge', ink.accent, 20)}
          <Text size="title" weight="semibold" color={ink.fg}>Gauge</Text>
          <Box flexGrow={1} />
          <Text size="caption" color={ink.faint}>{`${last.detail === 'full' ? 'counted' : 'estimated'} ${ago < 5 ? 'just now' : `${ago}s ago`}${isBusy ? ' · measuring…' : ''}`}</Text>
        </Box>
        <Text size="footnote" color={ink.muted}>
          {b.model}
          {b.autoCompactThreshold !== undefined ? ` · compacts at ${tokens(b.autoCompactThreshold)}` : ' · auto-compact off'}
        </Text>

        {Svg ? (
          <Box alignItems="center">
            <Svg source={ring.svg} alt={`Context window ${pct}% used: ${tokens(tokensNow)} of ${tokens(u.context.window)}`} width={W} height={ring.H} isInteractive />
          </Box>
        ) : (
          <Text size="heading" color={tone}>{`${tokens(tokensNow)} of ${tokens(u.context.window)} · ${pct}%`}</Text>
        )}

        <Box flexDirection="column">{used.map(c => line(`c:${c.name}`, `${c.name}${c.isDeferred ? ' (deferred)' : ''}`, tokens(c.tokens), (c.tokens / Math.max(1, used[0]!.tokens)) * 100, colors.get(c.name)))}</Box>

        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Button key="refresh" label="Refresh" variant="secondary" onPress={() => void measure($, 'summary')} />
          <Button key="full" label="Exact count" variant="secondary" onPress={() => void measure($, 'full')} />
          <Button
            key="compact"
            label="Compact"
            variant={pct >= 60 ? 'primary' : 'secondary'}
            onPress={() =>
              void $.clock.after(1, () =>
                $.command.run({ command: 'compact', args: 'Keep the current plan, open questions, decisions made this session, and unfinished work.' }).catch(() => undefined),
              )
            }
          />
        </Box>

        {advice.length > 0 &&
          card(
            'advice',
            <Box flexDirection="column" gap={1}>
              {heading('spark', 'Worth doing')}
              {advice.map((t, i) => (
                <Box key={`t:${i}`} flexDirection="row" gap={1}>
                  {icon('warn', ink.warn)}
                  <Box flexShrink={1}>
                    <Text size="footnote" color={ink.fg} wrap="wrap">{t}</Text>
                  </Box>
                </Box>
              ))}
            </Box>,
          )}

        {card(
          'pace',
          <Box flexDirection="column" gap={1}>
            {heading('bolt', 'Per turn')}
            {hist.length > 1 && Svg ? (
              (() => {
                const chart = paceSvg(hist, u.context.window, b.autoCompactThreshold, ink, W - 16)
                return <Svg source={chart.svg} alt="Context after each turn" width={W - 16} height={chart.H} />
              })()
            ) : (
              <Text size="footnote" color={ink.muted}>The line starts after two turns.</Text>
            )}
            {p && (
              <Text size="footnote" color={ink.fg}>
                <Text weight="semibold">{`+${tokens(Math.round(p.per))}`}</Text>
                <Text color={ink.muted}> a turn</Text>
                {p.left !== null && <Text color={p.left <= 5 ? ink.hot : p.left <= 15 ? ink.warn : ink.muted}>{` · about ${p.left} turns before ${b.autoCompactThreshold ? 'compaction' : 'the window is full'}`}</Text>}
              </Text>
            )}
          </Box>,
        )}

        {card(
          'usage',
          <Box flexDirection="column" gap={1}>
            {heading('clock', 'Prompt cache')}
            <Box flexDirection="row" gap={1} alignItems="center">
              {Svg && <Svg source={cacheSvg(left === null ? 0 : Math.max(0, left) / TTL_MS, cacheColor, ink)} alt="" width={24} height={24} />}
              <Box flexShrink={1}>
                <Text size="footnote" color={left !== null && left > 0 ? ink.fg : cacheColor} wrap="wrap">{cacheText}</Text>
              </Box>
            </Box>
            {u.rateLimits.length > 0 && heading('layers', 'Plan limits')}
            {u.rateLimits.map(r => {
              const reset = r.resetsAt ? Date.parse(r.resetsAt) - now : NaN
              const c = r.percentUsed >= 85 ? ink.hot : r.percentUsed >= 60 ? ink.warn : ink.accent
              const name = r.kind === 'five_hour' ? '5-hour' : r.kind === 'seven_day' ? 'Weekly' : r.kind
              return line(`l:${r.kind}`, `${name}${Number.isFinite(reset) ? ` · resets in ${until(reset)}` : ''}`, `${Math.round(r.percentUsed)}%`, r.percentUsed, c)
            })}
            {u.cost && line('cost', 'Session cost (estimate)', `$${u.cost.usd.toFixed(2)}`)}
          </Box>,
        )}

        {b.memoryFiles.length > 0 &&
          card(
            'memory',
            <Box flexDirection="column">
              {heading('file', 'Memory files', tokens(memTotal))}
              {[...b.memoryFiles].sort((a, c) => c.tokens - a.tokens).slice(0, 6).map(f => line(`m:${f.path}`, f.path.replace(/^\/Users\/[^/]+/, '~'), tokens(f.tokens), (f.tokens / memMax) * 100, ink.info))}
            </Box>,
          )}

        {servers.size > 0 &&
          card(
            'mcp',
            <Box flexDirection="column">
              {heading('cpu', 'MCP servers', `${tokens([...servers.values()].reduce((a, s) => a + s.t, 0))} loaded`)}
              {[...servers.entries()]
                .sort((a, c) => c[1].t - a[1].t || c[1].n - a[1].n)
                .slice(0, 8)
                .map(([name, s]) => line(`s:${name}`, `${name.length > 30 ? `${name.slice(0, 10)}…${name.slice(-8)}` : name}  ${s.loaded}/${s.n} tools`, tokens(s.t), (s.t / srvMax) * 100, ink.cats[1]))}
            </Box>,
          )}

        {(b.skills || b.agents.length > 0) &&
          card(
            'listings',
            <Box flexDirection="column">
              {heading('list', 'Listings')}
              {b.skills && line('skills', `${b.skills.includedSkills} of ${b.skills.totalSkills} skills`, tokens(b.skills.tokens))}
              {b.slashCommands && line('cmds', `${b.slashCommands.includedCommands} commands`, tokens(b.slashCommands.tokens))}
              {b.agents.length > 0 && line('agents', `${b.agents.length} agents`, tokens(b.agents.reduce((a, x) => a + x.tokens, 0)))}
            </Box>,
          )}
        <Text size="caption" color={ink.faint} wrap="wrap">Hover an arc for its category. Exact count asks the API to count each tool and memory file, as /context does.</Text>
      </Box>
    )
  })
}
