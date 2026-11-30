import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextBreakdown } from 'claude-code'

import type { Sample } from '../types'

const PANE = 'gauge'
const TITLE = 'Gauge'

const version = atom({ plugin: 'gauge', key: 'version' } as const, 0)
const history = atom({ plugin: 'gauge', key: 'history' } as const, [], { shape: 'samples-1' })
const busy = atom({ plugin: 'gauge', key: 'busy' } as const, false)

// The last breakdown; the module's own, so a reload measures again.
let last: { at: number; b: SessionContextBreakdown; detail: 'summary' | 'full' } | null = null

type Look = { bg: string; fg: string; muted: string; track: string; accent: string; warn: string; hot: string; info: string; cats: string[] }
const DARK: Look = {
  bg: '#1e1f1a',
  fg: '#f8f8f2',
  muted: '#75715e',
  track: '#3e3d32',
  accent: '#a6e22e',
  warn: '#e6db74',
  hot: '#f92672',
  info: '#66d9ef',
  cats: ['#66d9ef', '#ae81ff', '#fd971f', '#e6db74', '#f92672', '#a6e22e', '#78dce8', '#ff9e64'],
}
const LIGHT: Look = {
  bg: '#faf8f2',
  fg: '#272822',
  muted: '#75715e',
  track: '#e6e3dc',
  accent: '#4d7c0f',
  warn: '#8a6d00',
  hot: '#c2185b',
  info: '#0b7285',
  cats: ['#0b7285', '#6d28d9', '#c2570c', '#8a6d00', '#c2185b', '#4d7c0f', '#0e7490', '#b45309'],
}

export const k = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// One colour per used category, in the order /context lists them; free space is the track.
export function catColors(b: SessionContextBreakdown, look: Look) {
  const m = new Map<string, string>()
  let i = 0
  for (const c of b.categories) {
    if (c.kind === 'free') m.set(c.name, look.track)
    else if (c.kind === 'buffer') m.set(c.name, look.muted)
    else m.set(c.name, look.cats[i++ % look.cats.length] ?? look.fg)
  }
  return m
}

// The /context grid, as pixel squares: filled ones solid, part-filled ones faded, free ones hollow.
export function gridSvg(b: SessionContextBreakdown, colors: Map<string, string>, look: Look) {
  const rows = b.gridRows
  const cols = Math.max(1, ...rows.map(r => r.length))
  const cell = cols > 10 ? 15 : 22
  const gap = 3
  const W = cols * (cell + gap) + gap
  const H = rows.length * (cell + gap) + gap
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges">`, `<rect width="${W}" height="${H}" fill="${look.bg}"/>`]
  rows.forEach((row, y) =>
    row.forEach((sq, x) => {
      const c = colors.get(sq.categoryName) ?? look.muted
      const px = gap + x * (cell + gap)
      const py = gap + y * (cell + gap)
      const tip = `<title>${esc(sq.categoryName)} · ${k(sq.tokens)} · ${sq.percentage.toFixed(1)}%</title>`
      if (!sq.isFilled || c === look.track) out.push(`<g>${tip}<rect x="${px + 0.5}" y="${py + 0.5}" width="${cell - 1}" height="${cell - 1}" fill="none" stroke="${look.track}"/></g>`)
      else out.push(`<g>${tip}<rect x="${px}" y="${py}" width="${cell}" height="${cell}" fill="${c}" fill-opacity="${Math.max(0.35, Math.min(1, sq.squareFullness)).toFixed(2)}"/></g>`)
    }),
  )
  out.push('</svg>')
  return { svg: out.join(''), W, H }
}

// Tokens per turn, as a stepped line with the compaction line drawn across.
export function sparkSvg(h: Sample[], window: number, compactAt: number | undefined, look: Look) {
  const W = 300
  const H = 56
  const pts = h.slice(-40)
  const y = (t: number) => H - 4 - (Math.min(t, window) / window) * (H - 8)
  const step = pts.length > 1 ? (W - 8) / (pts.length - 1) : 0
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(4 + i * step).toFixed(1)} ${y(p.tokens).toFixed(1)}`).join(' ')
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, `<rect width="${W}" height="${H}" fill="${look.bg}"/>`]
  if (compactAt) out.push(`<line x1="0" x2="${W}" y1="${y(compactAt)}" y2="${y(compactAt)}" stroke="${look.warn}" stroke-dasharray="3 3" stroke-opacity=".7"/>`)
  if (pts.length > 1) {
    out.push(`<path d="${d} L${(4 + (pts.length - 1) * step).toFixed(1)} ${H - 4} L4 ${H - 4} Z" fill="${look.info}" fill-opacity=".12"/>`)
    out.push(`<path d="${d}" fill="none" stroke="${look.info}" stroke-width="1.6" stroke-linejoin="round"/>`)
    const lastP = pts[pts.length - 1]!
    out.push(`<rect x="${(4 + (pts.length - 1) * step - 3).toFixed(1)}" y="${(y(lastP.tokens) - 3).toFixed(1)}" width="6" height="6" fill="${look.info}"/>`)
  }
  out.push('</svg>')
  return out.join('')
}

// Average growth over the last few turns, and how many such turns fit before a limit.
export function pace(h: Sample[], limit: number | undefined) {
  const tail = h.slice(-6)
  if (tail.length < 2) return null
  const deltas = tail.slice(1).map((s, i) => s.tokens - tail[i]!.tokens).filter(d => d > 0)
  if (deltas.length === 0) return null
  const per = deltas.reduce((a, b) => a + b, 0) / deltas.length
  const now = tail[tail.length - 1]!.tokens
  const left = limit !== undefined && per > 0 ? Math.max(0, Math.floor((limit - now) / per)) : null
  return { per, left }
}

// What to do about it: only advice backed by a number above a line.
export function tips(b: SessionContextBreakdown) {
  const out: { text: string; weight: number }[] = []
  const servers = new Map<string, number>()
  for (const t of b.mcpTools) if (t.isLoaded) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens)
  const mcp = [...servers.values()].reduce((a, v) => a + v, 0)
  const top = [...servers.entries()].sort((a, c) => c[1] - a[1])[0]
  if (mcp > 12_000 && top) out.push({ text: `MCP tools take ${k(mcp)} each turn. Biggest: ${top[0]} (${k(top[1])}). Turn off connectors this project doesn't use.`, weight: mcp })
  const mem = b.memoryFiles.reduce((a, f) => a + f.tokens, 0)
  if (mem > 8_000) out.push({ text: `CLAUDE.md and memory take ${k(mem)}. Trim the biggest file, or compress it.`, weight: mem })
  if (b.skills && b.skills.tokens > 6_000) out.push({ text: `${b.skills.includedSkills} skills listed for ${k(b.skills.tokens)}. Turn off plugins whose skills you never call.`, weight: b.skills.tokens })
  const agents = b.agents.reduce((a, x) => a + x.tokens, 0)
  if (agents > 5_000) out.push({ text: `${b.agents.length} agent descriptions take ${k(agents)}. Keep each description to a line or two.`, weight: agents })
  if (b.percentage >= 60) out.push({ text: `${b.percentage}% used. Compact soon, keeping the plan and open questions.`, weight: 1e9 })
  return out.sort((a, c) => c.weight - a.weight).map(t => t.text)
}

async function measure($: EngineInterface, detail: 'summary' | 'full') {
  await update($, busy, () => true)
  try {
    const u = await $.session.usage({ breakdown: detail, columns: 120 })
    if (u.context.breakdown) last = { at: await $.clock.now(), b: u.context.breakdown, detail }
  } catch (error) {
    await $.ui.toast(`Gauge: ${error instanceof Error ? error.message : String(error)}`)
  }
  await update($, busy, () => false)
  await update($, version, v => v + 1)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'gauge', description: 'Open Gauge: what fills the context window, and what to turn off' })
    return next(e)
  })

  on('command.run', { command: 'gauge' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    void $.clock.after(1, () => measure($, 'summary'))
    return { text: 'Gauge opened in the side panel.' }
  })

  // One sample per finished turn: the line under the grid, and the pace.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    const u = await $.session.usage()
    const tokens = u.context.tokens
    if (tokens !== undefined) {
      const at = await $.clock.now()
      await update($, history, h => [...h, { at, tokens }].slice(-80))
    }
    const panes = await $.ui.panes().catch(() => [])
    if (JSON.stringify(panes).includes(`"${PANE}"`)) void $.clock.after(1, () => measure($, 'summary'))
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, version)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const isLight = String((await $.config.list().catch(() => [])).find(r => r.key === 'theme')?.value ?? 'dark').includes('light')
    const look = isLight ? LIGHT : DARK
    const h = await read($, history)
    const isBusy = await read($, busy)
    const u = await $.session.usage()

    const btn = (key: string, label: string, onPress: () => void, isMain = false) => (
      <Button key={key} plain onPress={onPress}>
        <Text bold={isMain} color={isMain ? look.accent : undefined}>{`[ ${label} ]`}</Text>
      </Button>
    )
    const title = (s: string) => <Text bold color={look.muted}>{s}</Text>
    // the fill, then the gap up to the compaction mark, then the mark itself
    const bar = (pct: number, color: string, mark?: number) => {
      const f = Math.max(0, Math.min(100, Math.round(pct)))
      const m = mark === undefined ? undefined : Math.min(99, Math.round(mark))
      return (
        <Box width="100%" height={1} backgroundColor={look.track} flexDirection="row">
          <Box width={`${f}%`} height={1} backgroundColor={color} />
          {m !== undefined && m > f && <Box width={`${m - f}%`} height={1} />}
          {m !== undefined && m > f && <Box width={1} height={1} backgroundColor={look.warn} />}
        </Box>
      )
    }

    if (!last) {
      void $.clock.after(1, () => measure($, 'summary'))
      return (
        <Box paddingX={2} paddingY={1}>
          <Text dimColor>Measuring the context window…</Text>
        </Box>
      )
    }
    const b = last.b
    const colors = catColors(b, look)
    const tokens = u.context.tokens ?? b.totalTokens
    const pct = u.context.percent ?? b.percentage
    const tone = pct >= 85 ? look.hot : pct >= 60 ? look.warn : look.accent
    const compactPct = b.autoCompactThreshold ? (b.autoCompactThreshold / b.rawMaxTokens) * 100 : undefined
    const p = pace(h, b.autoCompactThreshold ?? u.context.window)
    const grid = gridSvg(b, colors, look)
    const used = b.categories.filter(c => c.kind !== 'free' && c.tokens > 0)
    const servers = new Map<string, { t: number; n: number; loaded: number }>()
    for (const t of b.mcpTools) {
      const s = servers.get(t.serverName) ?? { t: 0, n: 0, loaded: 0 }
      s.n++
      if (t.isLoaded) {
        s.t += t.tokens
        s.loaded++
      }
      servers.set(t.serverName, s)
    }
    const advice = tips(b)
    const ago = Math.round(((await $.clock.now()) - last.at) / 1000)

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1}>
        <Box flexDirection="column">
          <Text>
            <Text bold color={look.accent}>gauge</Text>
            <Text dimColor>{`  ${b.model} · ${last.detail === 'full' ? 'counted' : 'estimated'} ${ago < 5 ? 'just now' : `${ago}s ago`}${isBusy ? ' · measuring…' : ''}`}</Text>
          </Text>
          <Text>
            <Text bold color={tone}>{k(tokens)}</Text>
            <Text dimColor>{` of ${k(u.context.window)}  `}</Text>
            <Text bold color={tone}>{`${pct}%`}</Text>
            {b.autoCompactThreshold !== undefined && <Text dimColor>{`  · compacts at ${k(b.autoCompactThreshold)}`}</Text>}
            {!b.isAutoCompactEnabled && <Text dimColor>{'  · auto-compact off'}</Text>}
          </Text>
          {bar(pct, tone, compactPct)}
        </Box>

        {'Svg' in ui && (
          <Box flexDirection="row" gap={2} flexWrap="wrap">
            <ui.Svg source={grid.svg} alt={`Context grid: ${pct}% used`} width={grid.W} height={grid.H} isInteractive />
            <Box flexDirection="column">
              {used.map(c => (
                <Text key={`c:${c.name}`}>
                  <Text color={colors.get(c.name)}>■ </Text>
                  <Text>{c.name}</Text>
                  <Text dimColor>{`  ${k(c.tokens)}${c.isDeferred ? ' (deferred)' : ''}`}</Text>
                </Text>
              ))}
            </Box>
          </Box>
        )}

        <Box flexDirection="column">
          {title('Per turn')}
          {h.length > 1 && 'Svg' in ui ? (
            <ui.Svg source={sparkSvg(h, u.context.window, b.autoCompactThreshold, look)} alt="Context after each turn" width={300} height={56} />
          ) : (
            <Text dimColor>The line starts after two turns.</Text>
          )}
          {p && (
            <Text>
              <Text>{`+${k(Math.round(p.per))} a turn`}</Text>
              {p.left !== null && <Text color={p.left <= 5 ? look.hot : p.left <= 15 ? look.warn : undefined}>{`  · about ${p.left} turns before ${b.autoCompactThreshold ? 'compaction' : 'the window is full'}`}</Text>}
            </Text>
          )}
        </Box>

        {advice.length > 0 && (
          <Box flexDirection="column">
            {title('Worth doing')}
            {advice.map((t, i) => (
              <Text key={`t:${i}`} wrap="wrap">
                <Text color={look.warn}>▸ </Text>
                {t}
              </Text>
            ))}
          </Box>
        )}

        {b.memoryFiles.length > 0 && (
          <Box flexDirection="column">
            {title(`Memory files · ${k(b.memoryFiles.reduce((a, f) => a + f.tokens, 0))}`)}
            {[...b.memoryFiles].sort((a, c) => c.tokens - a.tokens).slice(0, 6).map(f => (
              <Text key={`m:${f.path}`} wrap="truncate-start">
                <Text dimColor>{`${k(f.tokens).padStart(6)}  `}</Text>
                {f.path.replace(/^\/Users\/[^/]+/, '~')}
              </Text>
            ))}
          </Box>
        )}

        {servers.size > 0 && (
          <Box flexDirection="column">
            {title(`MCP servers · ${k([...servers.values()].reduce((a, s) => a + s.t, 0))} loaded`)}
            {[...servers.entries()].sort((a, c) => c[1].t - a[1].t || c[1].n - a[1].n).slice(0, 8).map(([name, s]) => (
              <Text key={`s:${name}`} wrap="truncate-end">
                <Text dimColor>{`${k(s.t).padStart(6)}  `}</Text>
                <Text>{name.length > 28 ? `${name.slice(0, 8)}…${name.slice(-6)}` : name}</Text>
                <Text dimColor>{`  ${s.loaded}/${s.n} tools loaded`}</Text>
              </Text>
            ))}
          </Box>
        )}

        {(b.skills || b.agents.length > 0) && (
          <Box flexDirection="column">
            {title('Listings')}
            {b.skills && (
              <Text>
                <Text dimColor>{`${k(b.skills.tokens).padStart(6)}  `}</Text>
                {`${b.skills.includedSkills} of ${b.skills.totalSkills} skills`}
              </Text>
            )}
            {b.slashCommands && (
              <Text>
                <Text dimColor>{`${k(b.slashCommands.tokens).padStart(6)}  `}</Text>
                {`${b.slashCommands.includedCommands} commands`}
              </Text>
            )}
            {b.agents.length > 0 && (
              <Text>
                <Text dimColor>{`${k(b.agents.reduce((a, x) => a + x.tokens, 0)).padStart(6)}  `}</Text>
                {`${b.agents.length} agents · biggest ${[...b.agents].sort((a, c) => c.tokens - a.tokens)[0]?.agentType ?? ''}`}
              </Text>
            )}
          </Box>
        )}

        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {btn('refresh', 'Refresh', () => void measure($, 'summary'))}
          {btn('full', 'Exact count', () => void measure($, 'full'))}
          {btn(
            'compact',
            'Compact',
            () =>
              void $.clock.after(1, () =>
                $.command.run({ command: 'compact', args: 'Keep the current plan, open questions, decisions made this session, and unfinished work.' }).catch(() => undefined),
              ),
            pct >= 60,
          )}
        </Box>
        <Text dimColor wrap="wrap">Hover a square for its category. "Exact count" asks the API to count each tool and memory file, as /context does.</Text>
      </Box>
    )
  })
}
