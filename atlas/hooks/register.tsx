import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Touch } from '../types'
import { LOOK_DARK, LOOK_LIGHT, build, draw, hubs, layerColors, layout, neighbours, radial, search } from './graph'
import type { Graph, Pos } from './graph'

const PANE = 'atlas'
const TITLE = 'Atlas'
const W = 640
const H = 440
const MAX_DRAWN = 160 // the busiest files; the rest are a search away
const SVG_LIMIT = 125_000 // the engine refuses an Svg past 131,072 characters

const version = atom({ plugin: 'atlas', key: 'version' } as const, 0)
const sel = atom({ plugin: 'atlas', key: 'sel' } as const, null)
const query = atom({ plugin: 'atlas', key: 'query' } as const, '')
const focus = atom({ plugin: 'atlas', key: 'focus' } as const, false)
const touched = atom({ plugin: 'atlas', key: 'touched' } as const, {})
const busy = atom({ plugin: 'atlas', key: 'busy' } as const, null)

// The graph is rebuilt from disk; the module's own variables start over on a reload, the atoms stay.
let G: Graph | null = null
let laid: { key: string; pos: Pos; stripY: number | null } | null = null
type Meta = { root: string; graphifyStale: boolean | null; codePending: number | null; note: string | null }
let meta: Meta = { root: '', graphifyStale: null, codePending: null, note: null }
const symbolCache = new Map<string, { kind: string; name: string; start_line: number }[]>()

const sh = async ($: EngineInterface, argv: string[], timeoutMs = 15_000) => {
  try {
    const r = await $.process.run(argv, { timeoutMs })
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}
const sqlJson = async <T,>($: EngineInterface, db: string, sql: string): Promise<T[]> => {
  const out = await sh($, ['sqlite3', '-readonly', '-json', db, sql])
  if (!out || !out.trim()) return []
  try {
    return JSON.parse(out) as T[]
  } catch {
    return []
  }
}

async function load($: EngineInterface) {
  const root = await $.session.root()
  const notes: string[] = []
  let graphify = null
  let stale: boolean | null = null
  const gj = `${root}/graphify-out/graph.json`
  if (await $.fs.exists(gj)) {
    try {
      const raw = JSON.parse(String(await $.fs.read(gj)))
      graphify = raw
      const head = (await sh($, ['git', '-C', root, 'rev-parse', 'HEAD']))?.trim()
      stale = head && raw.built_at_commit ? head !== raw.built_at_commit : null
    } catch {
      notes.push('graphify-out/graph.json did not parse')
    }
  }
  let code = null
  let pending: number | null = null
  const db = `${root}/.codegraph/codegraph.db`
  if (await $.fs.exists(db)) {
    const files = await sqlJson<{ file_path: string; n: number }>($, db, "select file_path, count(*) n from nodes where kind<>'file' group by file_path")
    const edges = await sqlJson<{ a: string; b: string; c: number }>(
      $,
      db,
      "select n1.file_path a, n2.file_path b, count(*) c from edges e join nodes n1 on n1.id=e.source join nodes n2 on n2.id=e.target where n1.file_path<>n2.file_path and e.kind<>'contains' group by 1,2",
    )
    code = { files, edges }
    const st = await sh($, ['codegraph', 'status', '--json', root], 20_000)
    try {
      const p = st ? JSON.parse(st).pendingChanges : null
      pending = p ? (p.added ?? 0) + (p.modified ?? 0) + (p.removed ?? 0) : null
    } catch {
      pending = null
    }
  }
  if (!graphify && !code) notes.push('No graph here yet. Build one: graphify for docs, codegraph for code.')
  G = build(graphify, code)
  laid = null
  symbolCache.clear()
  meta = { root, graphifyStale: stale, codePending: pending, note: notes[0] ?? null }
  await update($, version, v => v + 1)
}

async function symbols($: EngineInterface, path: string) {
  const hit = symbolCache.get(path)
  if (hit) return hit
  const db = `${meta.root}/.codegraph/codegraph.db`
  const rows = (await $.fs.exists(db))
    ? await sqlJson<{ kind: string; name: string; start_line: number }>(
        $,
        db,
        `select kind, name, start_line from nodes where file_path='${path.replace(/'/g, "''")}' and kind in ('function','method','class','interface','type_alias','struct','enum','component') order by start_line limit 14`,
      )
    : []
  symbolCache.set(path, rows)
  return rows
}

// Long jobs run from a timer so releasing the press does not cancel them.
function job($: EngineInterface, label: string, argv: string[]) {
  void $.clock.after(1, async () => {
    await update($, busy, () => label)
    const out = await sh($, argv, 180_000)
    if (out === null) await $.ui.toast(`Atlas: ${label} failed`)
    await load($)
    await update($, busy, () => null)
  })
}

const ask = ($: EngineInterface, text: string) => void $.clock.after(1, () => $.prompt.submit({ text, asUser: true }))

async function openPane($: EngineInterface) {
  if (!G) await load($)
  await $.ui.open({ id: PANE, title: TITLE })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'atlas', description: 'Open Atlas: a graph of this project’s files (graphify + codegraph)' })
    return next(e)
  })

  on('command.run', { command: 'atlas' }, async $ => {
    await openPane($)
    return { text: 'Atlas opened in the side panel.' }
  })

  // Light up what Claude touches. Paths outside the project are ignored.
  on('tool.call', async ($, e, next) => {
    const f = (e as { file_path?: unknown }).file_path
    const kind: Touch | null = e.tool === 'Read' ? 'read' : ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(e.tool) ? 'edit' : null
    const ran = await next(e)
    if (kind && typeof f === 'string' && !ran.isError && ran.deny === undefined) {
      const root = meta.root || (await $.session.root())
      if (f.startsWith(`${root}/`)) {
        const rel = f.slice(root.length + 1)
        await update($, touched, t => (t[rel] === 'edit' ? t : { ...t, [rel]: kind }))
      }
    }
    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, version)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Input } = ui
    const isLight = String((await $.config.list().catch(() => [])).find(r => r.key === 'theme')?.value ?? 'dark').includes('light')
    const look = isLight ? LOOK_LIGHT : LOOK_DARK
    const cur = await read($, sel)
    const q = await read($, query)
    const isFocus = await read($, focus)
    const t = await read($, touched)
    const working = await read($, busy)

    const btn = (key: string, label: string, onPress: () => void, isMain = false) => (
      <Button key={key} plain onPress={onPress}>
        <Text bold={isMain} color={isMain ? look.accent : undefined}>{`[ ${label} ]`}</Text>
      </Button>
    )
    const title = (s: string) => <Text bold color={look.muted}>{s}</Text>
    const pick = (p: string) => () => void update($, sel, () => p)

    if (!G) {
      void $.clock.after(1, () => load($))
      return (
        <Box paddingX={2} paddingY={1}>
          <Text dimColor>Reading the graph…</Text>
        </Box>
      )
    }
    const g = G

    const layers = [...new Set([...g.nodes.values()].map(n => n.layer))].sort()
    const colors = layerColors(layers, look)
    const selected = cur && g.nodes.has(cur) ? cur : null
    const near = selected ? neighbours(g, selected) : []

    // what to draw: the focus ring, or the busiest files plus anything lit
    let pos: Pos
    let stripY: number | null = null
    if (selected && isFocus) {
      pos = radial(selected, near.slice(0, 28).map(n => n.path), W, H)
    } else {
      const keep = new Set([...hubs(g, MAX_DRAWN).map(n => n.path), ...Object.keys(t).filter(p => g.nodes.has(p)), ...(selected ? [selected] : [])])
      const key = `${[...keep].sort().join('|')}#${g.edges.length}`
      if (laid?.key !== key) laid = { key, ...layout([...keep], g.edges, W, H) }
      pos = laid.pos
      stripY = laid.stripY
    }
    let svg = draw({ g, pos, W, H, look, colors, sel: selected, touched: t, labelTop: 14, stripY })
    if (svg.length > SVG_LIMIT) {
      const keep = hubs(g, 60).map(n => n.path)
      svg = draw({ g, pos: new Map(keep.filter(p => pos.has(p)).map(p => [p, pos.get(p)!])), W, H, look, colors, sel: selected, touched: t, labelTop: 8, stripY })
    }

    const edited = Object.values(t).filter(v => v === 'edit').length
    const readN = Object.values(t).length - edited
    const files = g.nodes.size
    const fresh: string[] = []
    if (meta.graphifyStale === true) fresh.push('graphify behind HEAD')
    if (meta.codePending) fresh.push(`codegraph ${meta.codePending} changes pending`)
    const results = q ? search(g, q) : []
    const node = selected ? g.nodes.get(selected) : undefined
    const syms = selected ? await symbols($, selected) : []

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1}>
        <Box flexDirection="column">
          <Text>
            <Text bold color={look.accent}>atlas</Text>
            <Text dimColor>{`  ${files} files · ${g.edges.length} links · ${g.sources.join(' + ') || 'no index'}`}</Text>
          </Text>
          <Text>
            {edited > 0 && <Text color={look.hot}>{`■ ${edited} edited  `}</Text>}
            {readN > 0 && <Text color={look.accent}>{`■ ${readN} read  `}</Text>}
            {fresh.length > 0 ? <Text color={look.hot}>{`⚠ ${fresh.join(' · ')}`}</Text> : <Text dimColor>{g.sources.length ? 'graph is current' : ''}</Text>}
            {working && <Text color={look.info}>{`  ⟳ ${working}…`}</Text>}
          </Text>
        </Box>

        {'Svg' in ui ? (
          <ui.Svg source={svg} alt={`File graph: ${files} files, ${g.edges.length} links${selected ? `, ${selected} selected` : ''}`} isInteractive />
        ) : (
          <Text dimColor>This surface draws no graph; the lists below still work.</Text>
        )}

        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {layers.map(l => (
            <Text key={l}>
              <Text color={colors.get(l)}>■</Text>
              <Text dimColor>{` ${l}`}</Text>
            </Text>
          ))}
          <Text dimColor>┄ doc link  ─ code link</Text>
        </Box>

        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {btn('refresh', 'Refresh', () => void load($))}
          {meta.root && btn('graphify', 'Rebuild graphify', () => job($, 'rebuilding graphify', ['graphify', 'update', meta.root]), meta.graphifyStale === true)}
          {g.sources.includes('codegraph') && btn('codegraph', 'Sync codegraph', () => job($, 'syncing codegraph', ['codegraph', 'sync', meta.root]), (meta.codePending ?? 0) > 0)}
          {Object.keys(t).length > 0 && btn('clear', 'Clear lights', () => void update($, touched, () => ({})))}
        </Box>

        <Input key="q" label="Find" placeholder="file or heading…" value={q} onInput={v => void update($, query, () => v)} onSubmit={v => {
          const first = search(g, v)[0]
          if (first) void update($, sel, () => first.path)
        }} />
        {results.length > 0 && (
          <Box flexDirection="column">
            {results.map(r => (
              <Button key={`r:${r.path}`} plain onPress={pick(r.path)}>
                <Text>
                  <Text color={colors.get(g.nodes.get(r.path)?.layer ?? '')}>■ </Text>
                  <Text>{r.path}</Text>
                  {r.hit && <Text dimColor>{`  # ${r.hit}`}</Text>}
                </Text>
              </Button>
            ))}
          </Box>
        )}

        {node ? (
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="column">
              <Text>
                <Text color={colors.get(node.layer)}>■ </Text>
                <Text bold>{node.path}</Text>
              </Text>
              <Text dimColor>{`${node.layer} · ${node.deg} links${node.headings.length ? ` · ${node.headings.length} headings` : ''}${node.symbols ? ` · ${node.symbols} symbols` : ''}${t[node.path] ? ` · ${t[node.path] === 'edit' ? 'edited' : 'read'} this session` : ''}`}</Text>
            </Box>
            <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
              {btn('focus', isFocus ? 'Whole map' : 'Focus', () => void update($, focus, f => !f), !isFocus)}
              {btn('open', 'Open', () => void $.process.run(['open', '--', `${meta.root}/${node.path}`], { timeoutMs: 10_000 }))}
              {btn('explain', 'Explain', () =>
                ask($, `Explain ${node.path}: what it is for, what links to it and what would break if it changed. Use graphify explain/path${node.symbols ? ' and codegraph' : ''} first; read the file only for lines the graph points at.`),
              )}
              {btn('close', 'Deselect', () => void update($, sel, () => null))}
            </Box>
            {near.length > 0 && (
              <Box flexDirection="column">
                {title(`Linked (${near.length})`)}
                {near.slice(0, 12).map(n => (
                  <Button key={`n:${n.path}`} plain onPress={pick(n.path)}>
                    <Text>
                      <Text color={colors.get(g.nodes.get(n.path)?.layer ?? '')}>■ </Text>
                      <Text>{n.path}</Text>
                      <Text dimColor>{`  ${n.kind === 'code' ? '─' : '┄'} ${n.w}`}</Text>
                    </Text>
                  </Button>
                ))}
              </Box>
            )}
            {node.headings.length > 0 && (
              <Box flexDirection="column">
                {title('Headings')}
                {node.headings.slice(0, 10).map((h, i) => (
                  <Text key={`h:${i}`} dimColor wrap="truncate-end">{`  ${h}`}</Text>
                ))}
              </Box>
            )}
            {syms.length > 0 && (
              <Box flexDirection="column">
                {title('Symbols')}
                {syms.map((s, i) => (
                  <Text key={`s:${i}`} wrap="truncate-end">
                    <Text dimColor>{`  ${String(s.start_line).padStart(4)}  `}</Text>
                    <Text color={look.info}>{s.kind.slice(0, 4)} </Text>
                    <Text>{s.name}</Text>
                  </Text>
                ))}
              </Box>
            )}
          </Box>
        ) : (
          !q && (
            <Box flexDirection="column">
              {title('Hubs — the most linked files')}
              {hubs(g, 8).map(n => (
                <Button key={`hub:${n.path}`} plain onPress={pick(n.path)}>
                  <Text>
                    <Text color={colors.get(n.layer)}>■ </Text>
                    <Text>{n.path}</Text>
                    <Text dimColor>{`  ${n.deg}`}</Text>
                  </Text>
                </Button>
              ))}
            </Box>
          )
        )}
        {meta.note && <Text dimColor wrap="wrap">{meta.note}</Text>}
        <Text dimColor wrap="wrap">Hover a square for its name. Ringed squares were read (green) or edited (pink) this session.</Text>
      </Box>
    )
  })
}
