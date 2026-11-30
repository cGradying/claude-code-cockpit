// Pure graph work: merge graphify + codegraph into one file graph, lay it out, draw it as SVG.
// No `$` here, so it is plain to test.

export type FileNode = {
  path: string
  layer: string
  headings: string[] // graphify headings, in file order
  symbols: number // codegraph symbols in the file
  deg: number // weighted links to other files
}
export type Edge = { a: string; b: string; w: number; kind: 'doc' | 'code' }
export type Graph = { nodes: Map<string, FileNode>; edges: Edge[]; sources: string[] }
export type Pos = Map<string, { x: number; y: number }>

// ---- building -----------------------------------------------------------------------------------

// "docs/specs/01.md" -> "docs/specs"; "src/lib/x.ts" -> "src/lib"; "README.md" -> "root"
export function layerOf(path: string): string {
  const parts = path.split('/')
  if (parts.length === 1) return 'root'
  if (parts.length === 2) return parts[0] ?? 'root'
  return `${parts[0] ?? ''}/${parts[1] ?? ''}`
}

const node = (g: Graph, path: string): FileNode => {
  let n = g.nodes.get(path)
  if (!n) {
    n = { path, layer: layerOf(path), headings: [], symbols: 0, deg: 0 }
    g.nodes.set(path, n)
  }
  return n
}

const link = (g: Graph, seen: Map<string, Edge>, a: string, b: string, w: number, kind: Edge['kind']) => {
  if (!a || !b || a === b) return
  const [x, y] = a < b ? [a, b] : [b, a]
  const id = `${x}\n${y}`
  const e = seen.get(id)
  if (e) e.w += w
  else {
    const fresh = { a: x, b: y, w, kind }
    seen.set(id, fresh)
    g.edges.push(fresh)
  }
}

type GraphifyJson = {
  nodes: { id: string; label?: string; source_file?: string; node_kind?: string; source_location?: string }[]
  links: { source: string; target: string }[]
}
type CodeRows = { files: { file_path: string; n: number }[]; edges: { a: string; b: string; c: number }[] }

export function build(graphify: GraphifyJson | null, code: CodeRows | null): Graph {
  const g: Graph = { nodes: new Map(), edges: [], sources: [] }
  const seen = new Map<string, Edge>()
  if (graphify) {
    g.sources.push('graphify')
    const fileOf = new Map<string, string>()
    for (const n of graphify.nodes) {
      if (!n.source_file) continue
      fileOf.set(n.id, n.source_file)
      const f = node(g, n.source_file)
      if (n.node_kind === 'heading' && n.label) f.headings.push(n.label)
    }
    for (const l of graphify.links) link(g, seen, fileOf.get(l.source) ?? '', fileOf.get(l.target) ?? '', 1, 'doc')
  }
  if (code) {
    g.sources.push('codegraph')
    for (const f of code.files) node(g, f.file_path).symbols += f.n
    for (const e of code.edges) link(g, seen, e.a, e.b, e.c, 'code')
  }
  for (const e of g.edges) {
    node(g, e.a).deg += e.w
    node(g, e.b).deg += e.w
  }
  return g
}

export const neighbours = (g: Graph, path: string) =>
  g.edges
    .filter(e => e.a === path || e.b === path)
    .map(e => ({ path: e.a === path ? e.b : e.a, w: e.w, kind: e.kind }))
    .sort((x, y) => y.w - x.w || x.path.localeCompare(y.path))

export const hubs = (g: Graph, n: number) => [...g.nodes.values()].sort((a, b) => b.deg - a.deg || a.path.localeCompare(b.path)).slice(0, n)

// Files and headings matching a query, best first: path hits, then heading hits.
export function search(g: Graph, q: string, n = 12): { path: string; hit?: string }[] {
  const s = q.trim().toLowerCase()
  if (!s) return []
  const out: { path: string; hit?: string; score: number }[] = []
  for (const f of g.nodes.values()) {
    const p = f.path.toLowerCase()
    if (p.includes(s)) {
      out.push({ path: f.path, score: (p.endsWith(s) ? 3 : 2) + f.deg / 1000 })
      continue
    }
    const h = f.headings.find(x => x.toLowerCase().includes(s))
    if (h) out.push({ path: f.path, hit: h, score: 1 + f.deg / 1000 })
  }
  return out.sort((a, b) => b.score - a.score).slice(0, n).map(({ path, hit }) => ({ path, hit }))
}

// ---- layout -------------------------------------------------------------------------------------

// A stable number from a string, so the same graph always lands the same way.
export function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0) / 4294967296
}

export type Laid = { pos: Pos; stripY: number | null }

// Linked files get a force layout; files with no links sit in a tidy strip along the bottom,
// so a few loners never squeeze the real map into a knot.
export function layout(paths: string[], edges: Edge[], W: number, H: number): Laid {
  const have = new Set(paths)
  const linked = new Set<string>()
  for (const e of edges) if (have.has(e.a) && have.has(e.b)) linked.add(e.a).add(e.b)
  const L = paths.filter(p => linked.has(p))
  const U = paths.filter(p => !linked.has(p)).sort()
  const perRow = Math.max(1, Math.floor((W - 40) / 22))
  const strip = U.length ? 30 + Math.ceil(U.length / perRow) * 22 : 0
  const pos = force(L, edges, W, H - strip)
  U.forEach((p, i) => pos.set(p, { x: 28 + (i % perRow) * 22, y: H - strip + 28 + Math.floor(i / perRow) * 22 }))
  return { pos, stripY: U.length ? H - strip + 6 : null }
}

// Fruchterman–Reingold, seeded by layer so folders start (and mostly stay) together.
// ponytail: O(n²) per step, fine to ~200 files; the caller keeps the busiest MAX_DRAWN.
function force(paths: string[], edges: Edge[], W: number, H: number, steps = 280): Pos {
  const n = paths.length
  const pos: Pos = new Map()
  if (n === 0) return pos
  const layers = [...new Set(paths.map(layerOf))].sort()
  for (const p of paths) {
    const li = layers.indexOf(layerOf(p))
    const a = (li / layers.length) * Math.PI * 2 + hash(p) * 0.9
    const r = 0.22 + hash(`${p}r`) * 0.18
    pos.set(p, { x: W / 2 + Math.cos(a) * r * W, y: H / 2 + Math.sin(a) * r * H })
  }
  const live = edges.filter(e => pos.has(e.a) && pos.has(e.b))
  const k = Math.sqrt((W * H) / n) * 0.85
  let t = W / 8
  const disp = new Map(paths.map(p => [p, { x: 0, y: 0 }]))
  for (let s = 0; s < steps; s++) {
    for (const d of disp.values()) d.x = d.y = 0
    for (let i = 0; i < n; i++) {
      const pi = pos.get(paths[i]!)!
      const di = disp.get(paths[i]!)!
      for (let j = i + 1; j < n; j++) {
        const pj = pos.get(paths[j]!)!
        let dx = pi.x - pj.x
        let dy = pi.y - pj.y
        let d2 = dx * dx + dy * dy
        if (d2 < 0.01) {
          dx = 0.1
          dy = 0.1
          d2 = 0.02
        }
        const f = (k * k) / d2
        const dj = disp.get(paths[j]!)!
        di.x += dx * f
        di.y += dy * f
        dj.x -= dx * f
        dj.y -= dy * f
      }
    }
    for (const e of live) {
      const pa = pos.get(e.a)!
      const pb = pos.get(e.b)!
      const dx = pa.x - pb.x
      const dy = pa.y - pb.y
      const d = Math.sqrt(dx * dx + dy * dy) || 0.1
      const f = (d / k) * Math.min(3, 1 + Math.log(e.w))
      const da = disp.get(e.a)!
      const db = disp.get(e.b)!
      da.x -= dx * f
      da.y -= dy * f
      db.x += dx * f
      db.y += dy * f
    }
    for (const p of paths) {
      const q = pos.get(p)!
      const d = disp.get(p)!
      // a little gravity keeps islands on the canvas
      d.x += (W / 2 - q.x) * 0.04 * k / 10
      d.y += (H / 2 - q.y) * 0.04 * k / 10
      const len = Math.sqrt(d.x * d.x + d.y * d.y) || 1
      q.x += (d.x / len) * Math.min(len, t)
      q.y += (d.y / len) * Math.min(len, t)
    }
    t = Math.max(0.5, t * 0.985)
  }
  return fit(pos, W, H, 34)
}

// Scale whatever came out into the canvas with a margin.
export function fit(pos: Pos, W: number, H: number, m: number): Pos {
  const xs = [...pos.values()].map(p => p.x)
  const ys = [...pos.values()].map(p => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const sx = (W - 2 * m) / Math.max(1, x1 - x0)
  const sy = (H - 2 * m) / Math.max(1, y1 - y0)
  for (const p of pos.values()) {
    p.x = m + (p.x - x0) * sx
    p.y = m + (p.y - y0) * sy
  }
  return pos
}

// The selected file in the middle, its links on a ring, grouped by folder.
export function radial(center: string, around: string[], W: number, H: number): Pos {
  const pos: Pos = new Map([[center, { x: W / 2, y: H / 2 }]])
  const sorted = [...around].sort((a, b) => layerOf(a).localeCompare(layerOf(b)) || a.localeCompare(b))
  const r = Math.min(W, H) / 2 - 46
  sorted.forEach((p, i) => {
    const a = -Math.PI / 2 + (i / Math.max(1, sorted.length)) * Math.PI * 2
    pos.set(p, { x: W / 2 + Math.cos(a) * r * 1.35, y: H / 2 + Math.sin(a) * r })
  })
  return pos
}

// ---- drawing ------------------------------------------------------------------------------------

export type Look = { bg: string; fg: string; muted: string; edge: string; accent: string; hot: string; info: string; layers: string[] }

export const LOOK_DARK: Look = {
  bg: '#1e1f1a',
  fg: '#f8f8f2',
  muted: '#75715e',
  edge: '#49483e',
  accent: '#a6e22e',
  hot: '#f92672',
  info: '#66d9ef',
  layers: ['#66d9ef', '#a6e22e', '#fd971f', '#ae81ff', '#e6db74', '#f92672', '#78dce8', '#c3e88d', '#ff9e64', '#b4a7f5', '#9e9e86'],
}
export const LOOK_LIGHT: Look = {
  bg: '#faf8f2',
  fg: '#272822',
  muted: '#75715e',
  edge: '#d9d5c8',
  accent: '#4d7c0f',
  hot: '#c2185b',
  info: '#0b7285',
  layers: ['#0b7285', '#4d7c0f', '#c2570c', '#6d28d9', '#8a6d00', '#c2185b', '#0e7490', '#3f6212', '#b45309', '#5b21b6', '#57534e'],
}

export const layerColors = (layers: string[], look: Look) => new Map(layers.map((l, i): [string, string] => [l, look.layers[i % look.layers.length] ?? look.muted]))

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const base = (p: string) => p.split('/').pop() ?? p
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export type DrawArgs = {
  g: Graph
  pos: Pos
  W: number
  H: number
  look: Look
  colors: Map<string, string>
  sel: string | null
  touched: Record<string, 'read' | 'edit'>
  labelTop: number
  stripY?: number | null
}

// Pixel squares on a dark ground, links as hairlines. Hover shows a name; <title> gives details.
export function draw(a: DrawArgs): string {
  const { g, pos, W, H, look, colors, sel, touched } = a
  const drawn = [...pos.keys()]
  const maxDeg = Math.max(1, ...drawn.map(p => g.nodes.get(p)?.deg ?? 0))
  const size = (p: string) => 5 + Math.round(9 * Math.sqrt((g.nodes.get(p)?.deg ?? 0) / maxDeg))
  const near = new Set(sel ? neighbours(g, sel).map(n => n.path) : [])
  const wanted = [
    ...(sel ? [sel] : []),
    ...Object.keys(touched),
    ...(sel ? [...near] : []),
    ...hubs({ ...g, nodes: new Map(drawn.map(p => [p, g.nodes.get(p)!])) }, a.labelTop).map(n => n.path),
  ].filter(p => pos.has(p))
  // Greedy: a label shows only if it overlaps no label placed before it; the rest show on hover.
  const boxes: { x0: number; y0: number; x1: number; y1: number }[] = []
  const labelled = new Set<string>()
  for (const p of wanted) {
    if (labelled.has(p)) continue
    const q = pos.get(p)!
    const s = size(p)
    const w = Math.min(26, base(p).length) * 6.4
    const right = q.x + s / 2 + 5 + w < W - 4
    const b = right ? { x0: q.x + s / 2 + 3, x1: q.x + s / 2 + 7 + w } : { x0: q.x - s / 2 - 7 - w, x1: q.x - s / 2 - 3 }
    const box = { ...b, y0: q.y - 7, y1: q.y + 7 }
    if (p !== sel && boxes.some(o => o.x0 < box.x1 && box.x0 < o.x1 && o.y0 < box.y1 && box.y0 < o.y1)) continue
    boxes.push(box)
    labelled.add(p)
  }

  const out: string[] = []
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="SF Mono, Menlo, ui-monospace, monospace">`,
    `<style>.n text{opacity:0;transition:opacity .12s}.n.l text,.n:hover text{opacity:1}.n:hover rect.b{stroke:${look.fg};stroke-width:1.5}` +
      `.e{transition:stroke-opacity .12s}@keyframes p{0%,100%{opacity:.25}50%{opacity:.9}}.pulse{animation:p 1.6s ease-in-out infinite}</style>`,
    `<rect width="${W}" height="${H}" fill="${look.bg}"/>`,
  )
  // a faint dot grid: graph paper, so the space reads as a map
  out.push(`<g fill="${look.edge}" opacity=".55">`)
  for (let x = 16; x < W; x += 24) for (let y = 16; y < H; y += 24) out.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`)
  out.push('</g>')

  if (a.stripY != null) {
    out.push(`<line x1="16" y1="${a.stripY}" x2="${W - 16}" y2="${a.stripY}" stroke="${look.edge}" stroke-dasharray="2 4"/>`)
    out.push(`<text x="18" y="${a.stripY + 13}" font-size="9.5" letter-spacing="1" fill="${look.muted}">NO LINKS YET</text>`)
  }
  out.push('<g>')
  for (const e of g.edges) {
    const pa = pos.get(e.a)
    const pb = pos.get(e.b)
    if (!pa || !pb) continue
    const isSel = sel !== null && (e.a === sel || e.b === sel)
    const stroke = isSel ? look.info : look.edge
    const op = sel === null ? Math.min(0.9, 0.35 + e.w * 0.08) : isSel ? 0.95 : 0.15
    out.push(
      `<line class="e" x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="${stroke}" stroke-opacity="${op}" stroke-width="${isSel ? 1.4 : Math.min(2.4, 0.7 + e.w * 0.15).toFixed(2)}"${e.kind === 'code' ? '' : ' stroke-dasharray="3 2"'}/>`,
    )
  }
  out.push('</g>')

  // draw quiet nodes first so the lit ones sit on top
  const order = [...drawn].sort((p, q) => Number(labelled.has(p)) - Number(labelled.has(q)))
  for (const p of order) {
    const n = g.nodes.get(p)
    const q = pos.get(p)!
    if (!n) continue
    const s = size(p)
    const c = colors.get(n.layer) ?? look.muted
    const dim = sel !== null && p !== sel && !near.has(p)
    const t = touched[p]
    const x = Math.round(q.x - s / 2)
    const y = Math.round(q.y - s / 2)
    const tip = `${p}\n${n.layer} · ${n.deg} links${n.headings.length ? ` · ${n.headings.length} headings` : ''}${n.symbols ? ` · ${n.symbols} symbols` : ''}${t ? `\n${t === 'edit' ? 'edited' : 'read'} this session` : ''}`
    out.push(`<g class="n${labelled.has(p) ? ' l' : ''}" opacity="${dim ? 0.28 : 1}"><title>${esc(tip)}</title>`)
    if (t) {
      const ring = t === 'edit' ? look.hot : look.accent
      out.push(`<rect class="pulse" x="${x - 4}" y="${y - 4}" width="${s + 8}" height="${s + 8}" fill="none" stroke="${ring}" stroke-width="1.5" shape-rendering="crispEdges"/>`)
    }
    if (p === sel) out.push(`<rect x="${x - 3}" y="${y - 3}" width="${s + 6}" height="${s + 6}" fill="none" stroke="${look.info}" stroke-width="2" shape-rendering="crispEdges"/>`)
    out.push(`<rect class="b" x="${x}" y="${y}" width="${s}" height="${s}" fill="${c}" shape-rendering="crispEdges"/>`)
    const lx = q.x + s / 2 + 5
    const anchor = lx + Math.min(26, base(p).length) * 6.4 > W - 4 ? 'end' : 'start'
    const tx = anchor === 'end' ? q.x - s / 2 - 5 : lx
    out.push(
      `<text x="${tx.toFixed(1)}" y="${(q.y + 3.5).toFixed(1)}" font-size="${p === sel ? 12 : 10.5}" font-weight="${p === sel ? 700 : 400}" fill="${p === sel ? look.fg : look.fg}" fill-opacity="${p === sel ? 1 : 0.82}" text-anchor="${anchor}" paint-order="stroke" stroke="${look.bg}" stroke-width="3">${esc(short(base(p), 26))}</text>`,
    )
    out.push('</g>')
  }
  out.push('</svg>')
  return out.join('')
}
