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

// ---- colour ------------------------------------------------------------------------------------

export const layerColors = (layers: string[], cats: string[]) => new Map(layers.map((l, i): [string, string] => [l, cats[i % cats.length] ?? '#999']))
