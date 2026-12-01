// Atlas's two pictures, as SVG strings: an Obsidian-style graph, and a constellation
// (a radial folder tree with bundled links). Pure: no `$`. Animation is SMIL and CSS,
// which the desktop draws in a script-less frame (`isInteractive`).

import type { Graph, Pos } from './graph'
import { hash, hubs, layerOf, neighbours } from './graph'
import type { Ink } from './ink'
import { FONT, esc } from './ink'

export type DrawArgs = {
  g: Graph
  pos: Pos
  W: number
  H: number
  ink: Ink
  colors: Map<string, string>
  sel: string | null
  touched: Record<string, 'read' | 'edit'>
  labelTop: number
  stripY?: number | null
  animate: boolean
  project: string
  labels?: boolean // false: no text at all (the widget thumbnail)
}

const EASE = '0.16 1 0.3 1' // exponential ease-out
const base = (p: string) => p.split('/').pop() ?? p
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const f1 = (n: number) => n.toFixed(1)

// Hover a node: it, its neighbours and their links stay; everything else fades (Obsidian's behaviour).
function hoverCss(ids: number[], ink: Ink) {
  const per = ids.map(i => `svg:has(#n${i}:hover) .x${i}{opacity:1!important}svg:has(#n${i}:hover) .e.x${i}{stroke:${ink.accent};stroke-opacity:.95}`).join('')
  return (
    `text{font-family:${FONT}}` +
    `.n,.e{transition:opacity .28s ease,stroke .28s ease}` +
    `.lab{opacity:0;transition:opacity .2s ease}.n.l .lab{opacity:.8}.n:hover .lab{opacity:1}` +
    `.dot{transition:transform .3s cubic-bezier(.16,1,.3,1);transform-box:fill-box;transform-origin:center}.n:hover .dot{transform:scale(1.7)}` +
    `svg:has(.n:hover) .n{opacity:.14}svg:has(.n:hover) .e{opacity:.05}.n:hover{opacity:1!important}` +
    `@keyframes halo{0%{transform:scale(1);opacity:.7}100%{transform:scale(2.8);opacity:0}}` +
    `.halo{transform-box:fill-box;transform-origin:center;animation:halo 2.4s cubic-bezier(.16,1,.3,1) infinite}` +
        `@media (prefers-reduced-motion:reduce){*{animation:none!important}}` +
    per
  )
}

// A faint field of dust and a vignette, so the space reads as depth rather than a flat fill.
function ground(W: number, H: number, ink: Ink, seed: string) {
  const out = [
    `<defs><radialGradient id="vg" cx="50%" cy="46%" r="70%"><stop offset="0" stop-color="${ink.surface}"/><stop offset="1" stop-color="${ink.bg}"/></radialGradient>` +
      `<filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="3.2"/></filter>` +
      `<filter id="neb" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#vg)"/>`,
    `<g fill="${ink.muted}">`,
  ]
  const n = Math.round((W * H) / 5200)
  for (let i = 0; i < n; i++) {
    const x = hash(`${seed}x${i}`) * W
    const y = hash(`${seed}y${i}`) * H
    const r = 0.4 + hash(`${seed}r${i}`) * 0.7
    const tw = ` opacity="${f1(0.08 + hash(`${seed}o${i}`) * 0.22)}"`
    out.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}"${tw}/>`)
  }
  out.push('</g>')
  return out.join('')
}

// ---- graph ------------------------------------------------------------------------------------

export function drawGraph(a: DrawArgs): string {
  const { g, pos, W, H, ink, colors, sel, touched } = a
  const drawn = [...pos.keys()].filter(p => g.nodes.has(p))
  const id = new Map(drawn.map((p, i) => [p, i]))
  const maxDeg = Math.max(1, ...drawn.map(p => g.nodes.get(p)!.deg))
  const rad = (p: string) => 2.6 + 6.2 * Math.sqrt(g.nodes.get(p)!.deg / maxDeg)
  const edges = g.edges.filter(e => id.has(e.a) && id.has(e.b))
  const nbr = new Map<string, Set<number>>(drawn.map(p => [p, new Set()]))
  for (const e of edges) {
    nbr.get(e.a)!.add(id.get(e.b)!)
    nbr.get(e.b)!.add(id.get(e.a)!)
  }
  const near = new Set(sel ? neighbours(g, sel).map(n => n.path) : [])
  const ranked = hubs({ ...g, nodes: new Map(drawn.map(p => [p, g.nodes.get(p)!])) }, Math.max(6, a.labelTop)).map(n => n.path)
  const glowing = new Set([...ranked.slice(0, 6), ...Object.keys(touched), ...(sel ? [sel] : [])])

  // labels: greedy, so none overlap; the rest show on hover
  const wanted = [...(sel ? [sel] : []), ...Object.keys(touched), ...(sel ? [...near] : []), ...ranked.slice(0, a.labelTop)].filter(p => id.has(p))
  const boxes: number[][] = []
  const labelled = new Set<string>()
  for (const p of wanted) {
    if (labelled.has(p)) continue
    const q = pos.get(p)!
    const w = Math.min(24, base(p).length) * 5.9
    const b = [q.x - w / 2, q.y + rad(p) + 2, q.x + w / 2, q.y + rad(p) + 15]
    if (p !== sel && boxes.some(o => o[0]! < b[2]! && b[0]! < o[2]! && o[1]! < b[3]! && b[1]! < o[3]!)) continue
    boxes.push(b)
    labelled.add(p)
  }

  const cx = W / 2
  const cy = (a.stripY ?? H) / 2
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, `<style>${hoverCss(drawn.filter(p => nbr.get(p)!.size > 0).map(p => id.get(p)!), ink)}</style>`, ground(W, H, ink, 'g')]

  // soft nebulae behind each folder with three or more files: the folder families
  const byLayer = new Map<string, { x: number; y: number }[]>()
  for (const p of drawn) {
    if (a.stripY != null && pos.get(p)!.y > a.stripY) continue
    const l = g.nodes.get(p)!.layer
    byLayer.set(l, [...(byLayer.get(l) ?? []), pos.get(p)!])
  }
  out.push('<g opacity=".1">')
  for (const [l, pts] of byLayer) {
    if (pts.length < 4) continue
    const mx = pts.reduce((s, q) => s + q.x, 0) / pts.length
    const my = pts.reduce((s, q) => s + q.y, 0) / pts.length
    const r = Math.min(W / 3, 14 + pts.reduce((s, q) => s + Math.hypot(q.x - mx, q.y - my), 0) / pts.length)
    out.push(`<circle cx="${f1(mx)}" cy="${f1(my)}" r="${f1(r)}" fill="${colors.get(l) ?? ink.muted}" filter="url(#neb)"/>`)
  }
  out.push('</g>')

  if (a.stripY != null) {
    out.push(`<line x1="18" y1="${a.stripY}" x2="${W - 18}" y2="${a.stripY}" stroke="${ink.border}"/>`)
    out.push(`<text x="18" y="${a.stripY + 15}" font-size="9" letter-spacing="1.4" font-weight="600" fill="${ink.faint}">NOT LINKED YET</text>`)
  }

  // the world blooms out from the middle on first draw, then holds
  out.push(`<g transform="translate(${f1(cx)} ${f1(cy)})"><g>`)
  if (a.animate)
    out.push(`<animateTransform attributeName="transform" type="scale" values=".55;1" keyTimes="0;1" calcMode="spline" keySplines="${EASE}" dur="1.4s" fill="freeze"/>`)
  out.push(`<g transform="translate(${f1(-cx)} ${f1(-cy)})">`)

  out.push(`<g${a.animate ? ' opacity="0"' : ''}>`)
  if (a.animate) out.push(`<animate attributeName="opacity" from="0" to="1" begin=".25s" dur=".9s" fill="freeze"/>`)
  for (const e of edges) {
    const pa = pos.get(e.a)!
    const pb = pos.get(e.b)!
    const isSel = sel !== null && (e.a === sel || e.b === sel)
    const w = Math.min(2, 0.6 + e.w * 0.14)
    out.push(
      `<line class="e x${id.get(e.a)} x${id.get(e.b)}" x1="${f1(pa.x)}" y1="${f1(pa.y)}" x2="${f1(pb.x)}" y2="${f1(pb.y)}" stroke="${isSel ? ink.accent : ink.isLight ? '#a9a3b8' : '#5d5c72'}" stroke-opacity="${sel === null ? (e.kind === 'code' ? 0.85 : 0.7) : isSel ? 0.95 : 0.2}" stroke-width="${f1(isSel ? Math.max(1.2, w) : w)}" stroke-linecap="round"/>`,
    )
  }
  out.push('</g>')

  // signals: a few lights travelling the links that matter now
  const live = (sel ? edges.filter(e => e.a === sel || e.b === sel) : Object.keys(touched).length ? edges.filter(e => touched[e.a] || touched[e.b]) : [...edges].sort((x, y) => y.w - x.w)).slice(0, 8)
  out.push(`<g fill="${ink.accent}">`)
  live.forEach((e, i) => {
    const pa = pos.get(e.a)!
    const pb = pos.get(e.b)!
    const [s, t] = hash(`${e.a}${e.b}`) > 0.5 ? [pa, pb] : [pb, pa]
    const dur = 2.4 + hash(`${e.b}${i}`) * 2.2
    out.push(
      `<circle r="1.9" opacity="0"><animateMotion path="M${f1(s.x)} ${f1(s.y)}L${f1(t.x)} ${f1(t.y)}" dur="${f1(dur)}s" begin="${f1(1.2 + hash(`${i}b`) * 2)}s" repeatCount="indefinite"/>` +
        `<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.15;.8;1" dur="${f1(dur)}s" begin="${f1(1.2 + hash(`${i}b`) * 2)}s" repeatCount="indefinite"/></circle>`,
    )
  })
  out.push('</g>')

  // nodes: quiet first, lit ones on top
  const order = [...drawn].sort((p, q) => Number(labelled.has(p) || glowing.has(p)) - Number(labelled.has(q) || glowing.has(q)))
  for (const p of order) {
    const n = g.nodes.get(p)!
    const q = pos.get(p)!
    const i = id.get(p)!
    const r = rad(p)
    const c = colors.get(n.layer) ?? ink.muted
    const t = touched[p]
    const dim = sel !== null && p !== sel && !near.has(p)
    const cls = ['n', ...[...nbr.get(p)!].map(j => `x${j}`), labelled.has(p) ? 'l' : ''].join(' ').trim()
    const tip = `${p}\n${n.layer} · ${n.deg} link${n.deg === 1 ? '' : 's'}${n.headings.length ? ` · ${n.headings.length} headings` : ''}${n.symbols ? ` · ${n.symbols} symbols` : ''}${t ? `\n${t === 'edit' ? 'edited' : 'read'} this session` : ''}`
    const delay = a.animate ? 0.15 + hash(p) * 0.9 : 0
    out.push(`<g id="n${i}" class="${cls}"${dim ? ' opacity=".25"' : a.animate ? ' opacity="0"' : ''}><title>${esc(tip)}</title>`)
    if (a.animate && !dim) out.push(`<animate attributeName="opacity" from="0" to="1" begin="${f1(delay)}s" dur=".7s" fill="freeze"/>`)
    if (glowing.has(p)) out.push(`<circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r * 1.9)}" fill="${t === 'edit' ? ink.hot : p === sel ? ink.accent : c}" opacity=".42" filter="url(#glow)"/>`)
    if (t) out.push(`<circle class="halo" cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r + 2)}" fill="none" stroke="${t === 'edit' ? ink.hot : ink.good}" stroke-width="1.2"/>`)
    if (p === sel) out.push(`<circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r + 4)}" fill="none" stroke="${ink.accent}" stroke-width="1.6"/>`)
    out.push(`<circle class="dot" cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r)}" fill="${c}"/>`)
    if (a.labels !== false) out.push(
      `<text class="lab" x="${f1(q.x)}" y="${f1(q.y + r + 12)}" text-anchor="middle" font-size="${p === sel ? 11.5 : 10}" font-weight="${p === sel ? 650 : 500}" fill="${ink.fg}" paint-order="stroke" stroke="${ink.bg}" stroke-width="3" stroke-linejoin="round">${esc(short(base(p), 24))}</text>`,
    )
    out.push('</g>')
  }
  out.push('</g></g></g>')
  out.push('</svg>')
  return out.join('')
}

// ---- constellation ----------------------------------------------------------------------------

type TNode = { key: string; depth: number; parent: TNode | null; kids: TNode[]; leaf: string | null; a: number; r: number }

// d3's curveBasis: a uniform cubic B-spline through the control points.
export function basis(pts: { x: number; y: number }[]): string {
  if (pts.length < 3) return pts.map((p, i) => `${i ? 'L' : 'M'}${f1(p.x)} ${f1(p.y)}`).join('')
  let d = ''
  let x0 = 0
  let y0 = 0
  let x1 = 0
  let y1 = 0
  const bez = (x: number, y: number) => {
    d += `C${f1((2 * x0 + x1) / 3)} ${f1((2 * y0 + y1) / 3)} ${f1((x0 + 2 * x1) / 3)} ${f1((y0 + 2 * y1) / 3)} ${f1((x0 + 4 * x1 + x) / 6)} ${f1((y0 + 4 * y1 + y) / 6)}`
  }
  pts.forEach((p, i) => {
    if (i === 0) d += `M${f1(p.x)} ${f1(p.y)}`
    else if (i === 2) {
      d += `L${f1((5 * x0 + x1) / 6)} ${f1((5 * y0 + y1) / 6)}`
      bez(p.x, p.y)
    } else if (i > 2) bez(p.x, p.y)
    x0 = x1
    x1 = p.x
    y0 = y1
    y1 = p.y
  })
  bez(x1, y1)
  d += `L${f1(x1)} ${f1(y1)}`
  return d
}

export function drawConstellation(a: DrawArgs & { maxLinks?: number }): string {
  const { g, W, ink, colors, sel, touched } = a
  const H = W
  const files = [...a.pos.keys()].filter(p => g.nodes.has(p)).sort()
  const N = files.length
  const showLabels = a.labels !== false && N <= 110
  const R = W / 2 - (showLabels ? Math.min(128, W * 0.25) : 26)
  const cx = W / 2
  const cy = H / 2
  const MAXD = 3

  // the folder tree, capped at three folder levels
  const root: TNode = { key: '', depth: 0, parent: null, kids: [], leaf: null, a: 0, r: 0 }
  const index = new Map<string, TNode>([['', root]])
  const leafOf = new Map<string, TNode>()
  for (const f of files) {
    const parts = f.split('/')
    const dirs = parts.slice(0, -1).slice(0, MAXD)
    let cur = root
    dirs.forEach((d, i) => {
      const key = dirs.slice(0, i + 1).join('/')
      let n = index.get(key)
      if (!n) {
        n = { key, depth: i + 1, parent: cur, kids: [], leaf: null, a: 0, r: 0 }
        index.set(key, n)
        cur.kids.push(n)
      }
      cur = n
    })
    const leaf: TNode = { key: f, depth: cur.depth + 1, parent: cur, kids: [], leaf: f, a: 0, r: R }
    cur.kids.push(leaf)
    leafOf.set(f, leaf)
  }
  const D = Math.max(1, ...[...index.values()].map(n => n.depth)) + 1

  // leaves round the rim in tree order, a gap between top-level folders
  const order: TNode[] = []
  const walk = (n: TNode) => (n.leaf ? order.push(n) : [...n.kids].sort((x, y) => Number(!!x.leaf) - Number(!!y.leaf) || x.key.localeCompare(y.key)).forEach(walk))
  walk(root)
  // root-level files share one group, so no gap opens between README.md and CLAUDE.md
  const topOf = (n: TNode) => {
    let t = n
    while (t.parent && t.parent !== root) t = t.parent
    return t.leaf ? root : t
  }
  const gapU = root.kids.length > 1 ? Math.max(0.8, order.length * 0.015) : 0
  let u = 0
  let lastTop: TNode | null = null
  for (const leaf of order) {
    const t = topOf(leaf)
    if (lastTop && t !== lastTop) u += gapU
    lastTop = t
    leaf.a = u
    u += 1
  }
  const total = Math.max(1, u + gapU)
  for (const l of order) l.a = ((l.a + gapU / 2) / total) * Math.PI * 2
  const place = (n: TNode): number[] => {
    if (n.leaf) return [n.a]
    const as = n.kids.flatMap(place)
    n.a = as.reduce((s, x) => s + x, 0) / Math.max(1, as.length)
    n.r = (R * n.depth) / D
    return as
  }
  place(root)
  const xy = (n: { a: number; r: number }) => ({ x: cx + n.r * Math.sin(n.a), y: cy - n.r * Math.cos(n.a) })
  const colorOf = (p: string) => colors.get(layerOf(p)) ?? ink.muted

  const id = new Map(files.map((p, i) => [p, i]))
  const edges = g.edges
    .filter(e => id.has(e.a) && id.has(e.b))
    .sort((x, y) => y.w - x.w)
    .slice(0, a.maxLinks ?? 280)
  const nbr = new Map<string, Set<number>>(files.map(p => [p, new Set()]))
  for (const e of edges) {
    nbr.get(e.a)!.add(id.get(e.b)!)
    nbr.get(e.b)!.add(id.get(e.a)!)
  }
  const maxDeg = Math.max(1, ...files.map(p => g.nodes.get(p)!.deg))
  const selNear = new Set(sel ? neighbours(g, sel).map(n => n.path) : [])

  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, `<style>${hoverCss([...id.values()], ink)}</style>`, ground(W, H, ink, 'c')]

  // guide rings, the folder arcs at the rim, the tree's branches
  out.push(`<g fill="none" stroke="${ink.border}">`)
  for (let d = 1; d < D; d++) out.push(`<circle cx="${cx}" cy="${cy}" r="${f1((R * d) / D)}" stroke-opacity=".55" stroke-dasharray="1 5"/>`)
  out.push(`<circle cx="${cx}" cy="${cy}" r="${f1(R + 14)}" stroke-opacity=".5"/>`)
  out.push('</g>')
  // one arc per folder run along the rim, in the folder's colour
  const runs: { layer: string; a0: number; a1: number }[] = []
  for (const l of order) {
    const layer = layerOf(l.key)
    const last = runs[runs.length - 1]
    if (last && last.layer === layer) last.a1 = l.a
    else runs.push({ layer, a0: l.a, a1: l.a })
  }
  for (const run of runs) {
    const a0 = run.a0 - 0.014
    const a1 = run.a1 + 0.014
    const p0 = xy({ a: a0, r: R + 14 })
    const p1 = xy({ a: a1, r: R + 14 })
    out.push(`<path d="M${f1(p0.x)} ${f1(p0.y)}A${f1(R + 14)} ${f1(R + 14)} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${f1(p1.x)} ${f1(p1.y)}" fill="none" stroke="${colors.get(run.layer) ?? ink.muted}" stroke-width="2.6" stroke-linecap="round" opacity=".9"/>`)
  }
  out.push(`<g fill="none" stroke="${ink.isLight ? '#cfcad8' : '#3a3946'}" stroke-width=".8">`)
  for (const n of index.values()) {
    for (const kid of n.kids) {
      const r0 = n.r
      const r1 = kid.r
      const m = (r0 + r1) / 2
      const p0 = xy({ a: n === root ? kid.a : n.a, r: r0 })
      const c1 = xy({ a: n === root ? kid.a : n.a, r: m })
      const c2 = xy({ a: kid.a, r: m })
      const p1 = xy({ a: kid.a, r: r1 })
      out.push(`<path d="M${f1(p0.x)} ${f1(p0.y)}C${f1(c1.x)} ${f1(c1.y)} ${f1(c2.x)} ${f1(c2.y)} ${f1(p1.x)} ${f1(p1.y)}"/>`)
    }
  }
  out.push('</g>')

  // bundled links: leaf → up to the shared folder → down to the other leaf, pulled 85% toward their path
  const BETA = 0.85
  const curves: { d: string; e: (typeof edges)[number]; len: number }[] = []
  for (const e of edges) {
    const la = leafOf.get(e.a)!
    const lb = leafOf.get(e.b)!
    const up: TNode[] = []
    const seen = new Set<TNode>()
    for (let n: TNode | null = la; n; n = n.parent) seen.add(n)
    let lca: TNode = root
    for (let n: TNode | null = lb; n; n = n.parent)
      if (seen.has(n)) {
        lca = n
        break
      }
    for (let n: TNode | null = la; n && n !== lca; n = n.parent) up.push(n)
    const down: TNode[] = []
    for (let n: TNode | null = lb; n && n !== lca; n = n.parent) down.push(n)
    const path = [...up, lca, ...down.reverse()].map(xy)
    const p0 = path[0]!
    const pn = path[path.length - 1]!
    const m = path.length - 1
    const pts = path.map((p, i) => ({ x: BETA * p.x + (1 - BETA) * (p0.x + ((pn.x - p0.x) * i) / Math.max(1, m)), y: BETA * p.y + (1 - BETA) * (p0.y + ((pn.y - p0.y) * i) / Math.max(1, m)) }))
    let len = 0
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y)
    curves.push({ d: basis(pts), e, len: Math.ceil(len * 1.08) + 4 })
  }
  out.push('<g fill="none" stroke-linecap="round">')
  curves.forEach((c, i) => {
    const isSel = sel !== null && (c.e.a === sel || c.e.b === sel)
    const lit = touched[c.e.a] || touched[c.e.b]
    const op = sel === null ? (lit ? 0.75 : 0.42) : isSel ? 0.95 : 0.08
    const dash = a.animate ? ` stroke-dasharray="${c.len}" stroke-dashoffset="${c.len}"` : ''
    out.push(`<path class="e x${id.get(c.e.a)} x${id.get(c.e.b)}" d="${c.d}" stroke="${isSel ? ink.accent : colorOf(c.e.a)}" stroke-opacity="${op}" stroke-width="${f1(Math.min(2.2, 0.75 + c.e.w * 0.12))}"${dash}>`)
    if (a.animate) out.push(`<animate attributeName="stroke-dashoffset" from="${c.len}" to="0" begin="${f1(0.55 + (i / Math.max(1, curves.length)) * 0.9)}s" dur="1.1s" calcMode="spline" keyTimes="0;1" keySplines="${EASE}" fill="freeze"/>`)
    out.push('</path>')
  })
  out.push('</g>')

  // signals riding the bundles
  const live = (sel ? curves.filter(c => c.e.a === sel || c.e.b === sel) : curves.filter(c => touched[c.e.a] || touched[c.e.b]).concat(curves)).slice(0, 8)
  out.push(`<g fill="${ink.fg}">`)
  live.forEach((c, i) => {
    const dur = 3 + hash(`${c.e.a}${i}`) * 2.5
    const begin = 2 + hash(`s${i}`) * 3
    out.push(`<circle r="1.6" opacity="0"><animateMotion path="${c.d}" dur="${f1(dur)}s" begin="${f1(begin)}s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;.95;.95;0" keyTimes="0;.12;.85;1" dur="${f1(dur)}s" begin="${f1(begin)}s" repeatCount="indefinite"/></circle>`)
  })
  out.push('</g>')

  // a radar sweep on first draw; the stars light as it passes
  if (a.animate) {
    out.push(
      `<g opacity="0"><animate attributeName="opacity" values="0;.9;.9;0" keyTimes="0;.1;.8;1" dur="1.3s" fill="freeze"/>` +
        `<line x1="${cx}" y1="${cy}" x2="${cx}" y2="${f1(cy - R - 14)}" stroke="${ink.accent}" stroke-width="1.4" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 ${cx} ${cy}" to="360 ${cx} ${cy}" dur="1.3s" fill="freeze"/></line></g>`,
    )
  }

  // the folder joints and the core
  out.push(`<g fill="${ink.faint}">`)
  for (const n of index.values()) if (n !== root) { const p = xy(n); out.push(`<circle cx="${f1(p.x)}" cy="${f1(p.y)}" r="${n.depth === 1 ? 2.4 : 1.6}"/>`) }
  out.push('</g>')
  out.push(`<circle cx="${cx}" cy="${cy}" r="9" fill="${ink.accent}" opacity=".35" filter="url(#glow)"/><circle cx="${cx}" cy="${cy}" r="3.6" fill="${ink.accent}"/>`)
  if (a.labels !== false) out.push(`<text x="${cx}" y="${f1(cy + 20)}" text-anchor="middle" font-size="9" letter-spacing="1.6" font-weight="600" fill="${ink.faint}">${esc(a.project.toUpperCase())}</text>`)

  // the stars: files on the rim, labels pointing outward
  for (const p of files) {
    const leaf = leafOf.get(p)!
    const q = xy(leaf)
    const i = id.get(p)!
    const n = g.nodes.get(p)!
    const r = 1.8 + 3.2 * Math.sqrt(n.deg / maxDeg)
    const c = colorOf(p)
    const t = touched[p]
    const deg = (leaf.a * 180) / Math.PI
    const flip = leaf.a > Math.PI
    const lp = xy({ a: leaf.a, r: R + 22 })
    const cls = ['n', ...[...nbr.get(p)!].map(j => `x${j}`), showLabels ? 'l' : ''].join(' ').trim()
    const dim = sel !== null && p !== sel && !selNear.has(p)
    const tip = `${p}\n${n.layer} · ${n.deg} link${n.deg === 1 ? '' : 's'}${t ? `\n${t === 'edit' ? 'edited' : 'read'} this session` : ''}`
    out.push(`<g id="n${i}" class="${cls}"${dim ? ' opacity=".3"' : a.animate ? ' opacity="0"' : ''}><title>${esc(tip)}</title>`)
    if (a.animate && !dim) out.push(`<animate attributeName="opacity" from="0" to="1" begin="${f1((leaf.a / (Math.PI * 2)) * 1.3)}s" dur=".35s" fill="freeze"/>`)
    if (t || p === sel) out.push(`<circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r * 2.2)}" fill="${t === 'edit' ? ink.hot : p === sel ? ink.accent : ink.good}" opacity=".5" filter="url(#glow)"/>`)
    if (t) out.push(`<circle class="halo" cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r + 2)}" fill="none" stroke="${t === 'edit' ? ink.hot : ink.good}" stroke-width="1.1"/>`)
    out.push(`<circle class="dot" cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r)}" fill="${c}"/>`)
    out.push(
      `<text class="lab" transform="translate(${f1(lp.x)} ${f1(lp.y)}) rotate(${f1(flip ? deg + 90 : deg - 90)})" text-anchor="${flip ? 'end' : 'start'}" dominant-baseline="middle" font-size="${p === sel ? 10.5 : 9}" font-weight="${p === sel || t ? 650 : 450}" fill="${p === sel ? ink.accent : t === 'edit' ? ink.hot : ink.fg}">${esc(short(base(p), 19))}</text>`,
    )
    out.push('</g>')
  }
  out.push('</svg>')
  return out.join('')
}
