import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Touch } from '../types'
import { drawConstellation, drawGraph } from './draw'
import { build, hash, hubs, layerColors, layout, neighbours, radial, search } from './graph'
import type { Graph, Pos } from './graph'
import { dotSvg, iconSvg, pickInk } from './ink'

const PANE = 'atlas'
const TITLE = 'Atlas'
const MAX_DRAWN = 160 // the most linked files drawn at most; the rest are a search away
const SVG_LIMIT = 125_000 // the engine refuses an Svg past 131,072 characters

const version = atom({ plugin: 'atlas', key: 'version' } as const, 0)
const sel = atom({ plugin: 'atlas', key: 'sel' } as const, null)
const query = atom({ plugin: 'atlas', key: 'query' } as const, '')
const focus = atom({ plugin: 'atlas', key: 'focus' } as const, false)
const touched = atom({ plugin: 'atlas', key: 'touched' } as const, {})
const busy = atom({ plugin: 'atlas', key: 'busy' } as const, null)
const view = atom({ plugin: 'atlas', key: 'view' } as const, 'graph')

// The graph is rebuilt from disk; the module's own variables start over on a reload, the atoms stay.
let G: Graph | null = null
let laid: { key: string; pos: Pos; stripY: number | null } | null = null
type Meta = { root: string; graphifyStale: boolean | null; codePending: number | null; note: string | null }
let meta: Meta = { root: '', graphifyStale: null, codePending: null, note: null }
// The entrance animation plays once per picture, not on every redraw.
let animated = ''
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

async function openPane($: EngineInterface, placement?: 'widget') {
  if (!G) await load($)
  await $.ui.open({ id: PANE, title: TITLE, ...(placement && { placement }) })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'atlas', description: 'Open Atlas: a graph of this project’s files (graphify + codegraph)' })
    return next(e)
  })

  on('command.run', { command: 'atlas' }, async ($, e) => {
    const float = e.args.trim() === 'float'
    await openPane($, float ? 'widget' : undefined)
    return { text: float ? 'Atlas floating.' : 'Atlas opened in the side panel.' }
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
    const ink = pickInk(await $.config.list().catch(() => []))
    const cur = await read($, sel)
    const q = await read($, query)
    const isFocus = await read($, focus)
    const t = await read($, touched)
    const working = await read($, busy)
    const mode = await read($, view)
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const icon = (name: Parameters<typeof iconSvg>[0], color = ink.muted, size = 16) => (Svg ? <Svg source={iconSvg(name, color, size)} alt="" width={size} height={size} /> : null)
    const dot = (color: string) => (Svg ? <Svg source={dotSvg(color)} alt="" width={10} height={10} /> : <Text color={color}>●</Text>)

    if (!G) {
      void $.clock.after(1, () => load($))
      return (
        <Box paddingX={2} paddingY={1} backgroundColor={ink.bg} flexGrow={1}>
          <Text color={ink.muted}>Reading the graph…</Text>
        </Box>
      )
    }
    const g = G
    const layers = [...new Set([...g.nodes.values()].map(n => n.layer))].sort()
    const colors = layerColors(layers, ink.cats)
    const selected = cur && g.nodes.has(cur) ? cur : null
    const near = selected ? neighbours(g, selected) : []
    const pick = (p: string) => () => void update($, sel, () => p)

    // the floating widget: a small thumbnail and one line, no buttons
    if (e.props.placement === 'widget') {
      const n = Object.values(t).filter(v => v === 'edit').length
      const S = 220
      const svg = Svg
        ? drawConstellation({ g, pos: new Map(hubs(g, 60).map(x => [x.path, { x: 0, y: 0 }])), W: S, H: S, ink, colors, sel: null, touched: t, labelTop: 0, animate: false, project: '', labels: false, maxLinks: 120 })
        : ''
      return (
        <Box flexDirection="column" alignItems="center" gap={1} padding={1} backgroundColor={ink.bg}>
          {Svg && svg.length <= SVG_LIMIT && <Svg source={svg} alt="Constellation of the project's files" width={S} height={S} />}
          <Text size="caption" color={ink.muted} wrap="truncate-end">{`${g.nodes.size} files · ${g.edges.length} links · ${n} edited`}</Text>
        </Box>
      )
    }

    // the canvas is drawn at the panel's own width, so text in it stays at its true size
    const W = Math.round(Math.max(320, Math.min(760, (e.props.bodyColumns ?? 60) * 7.6 - 24)))
    const project = meta.root.split('/').pop() ?? ''
    // Always drawn: the selection, its links and whatever Claude touched. The rest is a budget of hubs.
    const lit = [...new Set([...(selected ? [selected, ...near.map(n => n.path)] : []), ...Object.keys(t)])].filter(p => g.nodes.has(p))
    // One picture at a budget. The force layout covers the hubs only, so a newly lit file never
    // reshuffles the map: it sits beside its strongest laid-out neighbour instead.
    const drawAt = (budget: number, animate: boolean) => {
      const core = hubs(g, budget).map(n => n.path)
      let pos: Pos
      let stripY: number | null = null
      let H = Math.round(W * 0.78)
      if (mode === 'stars') {
        H = W
        pos = new Map([...new Set([...core, ...lit])].map(p => [p, { x: 0, y: 0 }]))
      } else if (selected && isFocus) {
        pos = radial(selected, near.slice(0, 28).map(n => n.path), W, H)
      } else {
        const key = `${core.join('|')}#${g.edges.length}#${W}`
        if (laid?.key !== key) laid = { key, ...layout(core, g.edges, W, H) }
        pos = new Map(laid.pos)
        stripY = laid.stripY
        const floor = (stripY ?? H) - 12
        for (const p of lit) {
          if (pos.has(p)) continue
          const nb = neighbours(g, p).find(n => pos.has(n.path))
          const at = nb ? pos.get(nb.path)! : { x: W / 2, y: floor / 2 }
          const ang = hash(p) * Math.PI * 2
          pos.set(p, { x: Math.max(16, Math.min(W - 16, at.x + Math.cos(ang) * 22)), y: Math.max(16, Math.min(floor, at.y + Math.sin(ang) * 22)) })
        }
      }
      const args = { g, pos, W, H, ink, colors, sel: selected, touched: t, labelTop: 12, stripY, animate, project }
      return { svg: mode === 'stars' ? drawConstellation({ ...args, maxLinks: budget * 2 }) : drawGraph(args), H }
    }
    // The largest budget that fits the engine's limit; the entrance plays once per picture.
    let pic: { svg: string; H: number } | null = null
    for (const budget of [MAX_DRAWN, 110, 70, 40, 20]) {
      const key = `${mode}|${W}|${isFocus}|${budget}|${g.edges.length}`
      for (const animate of key === animated ? [false] : [true, false]) {
        const r = drawAt(budget, animate)
        if (r.svg.length <= SVG_LIMIT) {
          pic = r
          animated = key
          break
        }
      }
      if (pic) break
    }

    const edited = Object.values(t).filter(v => v === 'edit').length
    const readN = Object.values(t).length - edited
    const stale: string[] = []
    if (meta.graphifyStale === true) stale.push('graphify is behind HEAD')
    if (meta.codePending) stale.push(`codegraph has ${meta.codePending} pending`)
    const results = q ? search(g, q) : []
    const node = selected ? g.nodes.get(selected) : undefined
    const syms = selected ? await symbols($, selected) : []

    // A row: the folder dot, the path as the press, a dim count at the right. Buttons hold only text.
    const row = (key: string, p: string, right: string, onPress: () => void, sub?: string) => (
      <Box key={key} flexDirection="row" gap={1} alignItems="center" paddingX={1} hover={{ backgroundColor: ink.raised }}>
        {dot(colors.get(g.nodes.get(p)?.layer ?? '') ?? ink.muted)}
        <Box flexGrow={1} flexShrink={1}>
          <Button key={`b:${key}`} plain onPress={onPress}>
            <Text color={ink.fg} wrap="truncate-middle">{p}</Text>
            {sub && <Text size="caption" color={ink.faint}>{`  ${sub}`}</Text>}
          </Button>
        </Box>
        {right && <Text size="caption" color={ink.faint} tabular>{right}</Text>}
      </Box>
    )
    const heading = (name: Parameters<typeof iconSvg>[0], label: string, extra?: string) => (
      <Box flexDirection="row" gap={1} alignItems="center">
        {icon(name, ink.faint, 14)}
        <Text size="footnote" weight="semibold" color={ink.muted}>{label}</Text>
        {extra && <Text size="footnote" color={ink.faint}>{extra}</Text>}
      </Box>
    )

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1} backgroundColor={ink.bg}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          {icon(mode === 'stars' ? 'orbit' : 'graph', ink.accent, 20)}
          <Text size="title" weight="semibold" color={ink.fg}>Atlas</Text>
          <Box flexGrow={1} />
          <Box flexShrink={1}><Text size="caption" color={ink.faint} tabular wrap="truncate-end">{`${g.nodes.size} files · ${g.edges.length} links`}</Text></Box>
        </Box>
        <Text size="footnote" color={ink.muted} wrap="wrap">
          {g.sources.length ? `From ${g.sources.join(' + ')}` : 'No index yet'}
          {stale.length > 0 && <Text color={ink.warn}>{`  ·  ${stale.join(', ')}`}</Text>}
          {working && <Text color={ink.info}>{`  ·  ${working}…`}</Text>}
        </Text>

        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Button key="v:graph" label="Graph" variant={mode === 'graph' ? 'primary' : 'secondary'} onPress={() => void update($, view, () => 'graph')} />
          <Button key="v:stars" label="Constellation" variant={mode === 'stars' ? 'primary' : 'secondary'} onPress={() => void update($, view, () => 'stars')} />
          {selected && mode === 'graph' && <Button key="v:focus" label={isFocus ? 'Whole map' : 'Focus'} variant="secondary" onPress={() => void update($, focus, f => !f)} />}
        </Box>

        {Svg && pic ? (
          <Box borderStyle="round" borderColor={ink.border} backgroundColor={ink.bg} overflow="hidden">
            <Svg source={pic.svg} alt={`${mode === 'stars' ? 'Constellation' : 'Graph'} of ${g.nodes.size} files and ${g.edges.length} links${selected ? `; ${selected} selected` : ''}`} width={W} height={pic.H} isInteractive />
          </Box>
        ) : (
          <Text color={ink.muted}>{Svg ? 'This project is too big to draw in one picture; find a file below.' : 'This surface draws no pictures; the lists below still work.'}</Text>
        )}

        <Box flexDirection="row" flexWrap="wrap" columnGap={2} rowGap={0}>
          {layers.map(l => (
            <Box key={`lg:${l}`} flexDirection="row" gap={1} alignItems="center">
              {dot(colors.get(l) ?? ink.muted)}
              <Text size="caption" color={ink.muted}>{l}</Text>
            </Box>
          ))}
        </Box>

        <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
          {edited > 0 && (
            <Box flexDirection="row" gap={1} alignItems="center">
              {dot(ink.hot)}
              <Text size="caption" color={ink.muted}>{`${edited} edited`}</Text>
            </Box>
          )}
          {readN > 0 && (
            <Box flexDirection="row" gap={1} alignItems="center">
              {dot(ink.good)}
              <Text size="caption" color={ink.muted}>{`${readN} read`}</Text>
            </Box>
          )}
          <Box flexGrow={1} />
          <Button key="refresh" label="Refresh" variant="secondary" onPress={() => void load($)} />
          {meta.root && meta.graphifyStale === true && <Button key="graphify" label="Rebuild graphify" variant="primary" onPress={() => job($, 'rebuilding graphify', ['graphify', 'update', meta.root])} />}
          {(meta.codePending ?? 0) > 0 && <Button key="codegraph" label="Sync codegraph" variant="primary" onPress={() => job($, 'syncing codegraph', ['codegraph', 'sync', meta.root])} />}
          {Object.keys(t).length > 0 && <Button key="clear" label="Clear lights" variant="secondary" onPress={() => void update($, touched, () => ({}))} />}
        </Box>

        <Input
          key="q"
          placeholder="Find a file or heading"
          value={q}
          onInput={v => void update($, query, () => v)}
          onSubmit={v => {
            const first = search(g, v)[0]
            if (first) void update($, sel, () => first.path)
          }}
        />
        {results.length > 0 && <Box flexDirection="column">{results.map(r => row(`r:${r.path}`, r.path, '', pick(r.path), r.hit ? `# ${r.hit}` : undefined))}</Box>}

        {node ? (
          <Box flexDirection="column" gap={1} borderStyle="round" borderColor={ink.border} backgroundColor={ink.surface} paddingX={2} paddingY={1}>
            <Box flexDirection="row" gap={1} alignItems="center">
              {dot(colors.get(node.layer) ?? ink.muted)}
              <Text size="heading" weight="semibold" color={ink.fg} wrap="truncate-end">{node.path.split('/').pop()}</Text>
            </Box>
            <Text size="caption" color={ink.faint} wrap="truncate-start">{node.path}</Text>
            <Text size="footnote" color={ink.muted}>
              {`${node.deg} link${node.deg === 1 ? '' : 's'}${node.headings.length ? ` · ${node.headings.length} headings` : ''}${node.symbols ? ` · ${node.symbols} symbols` : ''}`}
              {t[node.path] && <Text color={t[node.path] === 'edit' ? ink.hot : ink.good}>{` · ${t[node.path] === 'edit' ? 'edited' : 'read'} this session`}</Text>}
            </Text>
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button
                key="explain"
                label="Explain"
                variant="primary"
                onPress={() =>
                  ask($, `Explain ${node.path}: what it is for, what links to it and what would break if it changed. Use graphify explain/path${node.symbols ? ' and codegraph' : ''} first; read the file only for lines the graph points at.`)
                }
              />
              <Button key="open" label="Open" variant="secondary" onPress={() => void $.process.run(['open', '--', `${meta.root}/${node.path}`], { timeoutMs: 10_000 })} />
              <Button key="desel" label="Deselect" variant="secondary" onPress={() => void update($, sel, () => null)} />
            </Box>
            {near.length > 0 && (
              <Box flexDirection="column">
                {heading('link', 'Linked', `${near.length}`)}
                {near.slice(0, 12).map(n => row(`n:${n.path}`, n.path, `${n.w}`, pick(n.path)))}
              </Box>
            )}
            {node.headings.length > 0 && (
              <Box flexDirection="column">
                {heading('list', 'Headings', `${node.headings.length}`)}
                {node.headings.slice(0, 10).map((hd, i) => (
                  <Text key={`h:${i}`} size="footnote" color={ink.muted} wrap="truncate-end">{`   ${hd}`}</Text>
                ))}
              </Box>
            )}
            {syms.length > 0 && (
              <Box flexDirection="column">
                {heading('cpu', 'Symbols', `${syms.length}`)}
                {syms.map((s2, i) => (
                  <Text key={`s:${i}`} size="footnote" wrap="truncate-end">
                    <Text color={ink.faint} tabular>{`${String(s2.start_line).padStart(5)}  `}</Text>
                    <Text color={ink.info}>{`${s2.kind} `}</Text>
                    <Text color={ink.fg}>{s2.name}</Text>
                  </Text>
                ))}
              </Box>
            )}
          </Box>
        ) : (
          !q && (
            <Box flexDirection="column">
              {heading('spark', 'Hubs', 'the most linked files')}
              {hubs(g, 8).map(n => row(`hub:${n.path}`, n.path, `${n.deg}`, pick(n.path)))}
            </Box>
          )
        )}
        {meta.note && <Text size="footnote" color={ink.muted} wrap="wrap">{meta.note}</Text>}
        <Text size="caption" color={ink.faint} wrap="wrap">Hover a node to light its links. Green rings were read this session, pink ones edited.</Text>
      </Box>
    )
  })
}
