// Gauge's pictures as SVG strings. Pure: no `$`, plain to test.
import type { SessionContextBreakdown } from 'claude-code'

import type { Sample } from '../types'
import type { Ink } from './ink'
import { FONT, esc, tokens } from './ink'

const EASE = '0.16 1 0.3 1'
const f1 = (n: number) => n.toFixed(1)

// One colour per used category, in the order /context lists them.
export function catColors(b: SessionContextBreakdown, ink: Ink) {
  const m = new Map<string, string>()
  let i = 0
  for (const c of b.categories) {
    if (c.kind === 'free') m.set(c.name, ink.border)
    else if (c.kind === 'buffer') m.set(c.name, ink.faint)
    else m.set(c.name, ink.cats[i++ % ink.cats.length] ?? ink.fg)
  }
  return m
}

// The window as a ring: each category an arc, free space the track, a tick where compaction runs.
// Draws itself in once (stroke-dashoffset) when `animate`.
export function ringSvg(o: { b: SessionContextBreakdown; colors: Map<string, string>; ink: Ink; W: number; tokensNow: number; window: number; pct: number; animate: boolean; tone: string; mini?: boolean }) {
  const { b, colors, ink, W } = o
  const mini = o.mini === true
  const H = mini ? 96 : 196
  const cx = W / 2
  const cy = H / 2 + (mini ? 0 : 2)
  const r = mini ? 38 : 78
  const sw = mini ? 10 : 14
  const C = 2 * Math.PI * r
  const used = b.categories.filter(c => c.kind !== 'free' && c.tokens > 0)
  const total = Math.max(1, b.rawMaxTokens)
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<style>text{font-family:${FONT}}.arc{transition:stroke-width .2s ease}.arc:hover{stroke-width:${sw + 6}}</style>`,
    `<defs><filter id="gl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter></defs>`,
    `<circle cx="${cx}" cy="${cy}" r="${r - 16}" fill="${o.tone}" opacity=".08" filter="url(#gl)"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ink.border}" stroke-width="${sw}"/>`,
  ]
  let at = 0
  used.forEach((c, i) => {
    const len = (c.tokens / total) * C
    const gap = len > 4 ? 1.6 : 0
    const dash = Math.max(0.5, len - gap)
    out.push(
      `<circle class="arc" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colors.get(c.name) ?? ink.muted}" stroke-width="${sw}" stroke-dasharray="${o.animate ? `0 ${f1(C)}` : `${f1(dash)} ${f1(C)}`}" stroke-dashoffset="${f1(-at)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(`${c.name}: ${tokens(c.tokens)} (${((c.tokens / total) * 100).toFixed(1)}%)${c.isDeferred ? ', deferred' : ''}`)}</title>` +
        (o.animate ? `<animate attributeName="stroke-dasharray" values="0 ${f1(C)};${f1(dash)} ${f1(C)}" begin="${f1(0.1 + i * 0.08)}s" dur=".8s" calcMode="spline" keyTimes="0;1" keySplines="${EASE}" fill="freeze"/>` : '') +
        `</circle>`,
    )
    at += len
  })
  if (b.autoCompactThreshold) {
    const a = (b.autoCompactThreshold / total) * Math.PI * 2 - Math.PI / 2
    const x1 = cx + Math.cos(a) * (r - sw * 0.8)
    const y1 = cy + Math.sin(a) * (r - sw * 0.8)
    const x2 = cx + Math.cos(a) * (r + sw * 0.8)
    const y2 = cy + Math.sin(a) * (r + sw * 0.8)
    out.push(`<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${ink.warn}" stroke-width="2" stroke-linecap="round"><title>Auto-compaction at ${tokens(b.autoCompactThreshold)}</title></line>`)
  }
  if (!mini) out.push(`<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="30" font-weight="650" letter-spacing="-.5" fill="${ink.fg}">${tokens(o.tokensNow)}</text>`)
  if (!mini) out.push(`<text x="${cx}" y="${cy + 18}" text-anchor="middle" font-size="12" fill="${ink.muted}">of ${tokens(o.window)} · <tspan fill="${o.tone}" font-weight="600">${o.pct}%</tspan></text>`)
  out.push('</svg>')
  return { svg: out.join(''), H }
}

// Context after each turn: an area with the compaction line across and the latest point lit.
export function paceSvg(h: Sample[], window: number, compactAt: number | undefined, ink: Ink, W: number) {
  const H = 92
  const pad = { l: 6, r: 6, t: 10, b: 16 }
  const pts = h.slice(-40)
  const top = Math.max(compactAt ?? 0, ...pts.map(p => p.tokens)) * 1.12 || window
  const y = (t: number) => pad.t + (1 - Math.min(t, top) / top) * (H - pad.t - pad.b)
  const step = pts.length > 1 ? (W - pad.l - pad.r) / (pts.length - 1) : 0
  const x = (i: number) => pad.l + i * step
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${f1(x(i))} ${f1(y(p.tokens))}`).join('')
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<style>text{font-family:${FONT}}</style>`,
    `<defs><linearGradient id="fa" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ink.accent}" stop-opacity=".32"/><stop offset="1" stop-color="${ink.accent}" stop-opacity="0"/></linearGradient></defs>`,
  ]
  for (let i = 1; i <= 3; i++) out.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${f1(pad.t + ((H - pad.t - pad.b) * i) / 4)}" y2="${f1(pad.t + ((H - pad.t - pad.b) * i) / 4)}" stroke="${ink.border}" stroke-opacity=".6"/>`)
  if (compactAt) {
    out.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${f1(y(compactAt))}" y2="${f1(y(compactAt))}" stroke="${ink.warn}" stroke-dasharray="4 4" stroke-opacity=".8"/>`)
    out.push(`<text x="${W - pad.r}" y="${f1(y(compactAt) - 4)}" text-anchor="end" font-size="9.5" fill="${ink.warn}">compacts at ${tokens(compactAt)}</text>`)
  }
  if (pts.length > 1) {
    out.push(`<path d="${line}L${f1(x(pts.length - 1))} ${H - pad.b}L${pad.l} ${H - pad.b}Z" fill="url(#fa)"/>`)
    out.push(`<path d="${line}" fill="none" stroke="${ink.accent}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`)
    const last = pts[pts.length - 1]!
    out.push(`<circle cx="${f1(x(pts.length - 1))}" cy="${f1(y(last.tokens))}" r="6" fill="${ink.accent}" opacity=".25"><animate attributeName="r" values="4;8;4" dur="2.4s" repeatCount="indefinite"/></circle>`)
    out.push(`<circle cx="${f1(x(pts.length - 1))}" cy="${f1(y(last.tokens))}" r="3" fill="${ink.accent}"/>`)
  }
  out.push(`<text x="${pad.l}" y="${H - 3}" font-size="9.5" fill="${ink.faint}">${pts.length} turns</text>`)
  out.push(`<text x="${W - pad.r}" y="${H - 3}" text-anchor="end" font-size="9.5" fill="${ink.faint}">now</text>`)
  out.push('</svg>')
  return { svg: out.join(''), H }
}

// The prompt cache's hour as a small ring that empties.
export function cacheSvg(frac: number, color: string, ink: Ink) {
  const r = 9
  const C = 2 * Math.PI * r
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="${r}" fill="none" stroke="${ink.border}" stroke-width="3"/><circle cx="12" cy="12" r="${r}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${f1(Math.max(0, Math.min(1, frac)) * C)} ${f1(C)}" transform="rotate(-90 12 12)"/></svg>`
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
  if (mcp > 12_000 && top) out.push({ text: `MCP tools take ${tokens(mcp)} every turn; the biggest is ${top[0]} at ${tokens(top[1])}. Turn off connectors this project doesn't use.`, weight: mcp })
  const mem = b.memoryFiles.reduce((a, f) => a + f.tokens, 0)
  if (mem > 8_000) out.push({ text: `CLAUDE.md and memory take ${tokens(mem)}. Trim the biggest file or compress it.`, weight: mem })
  if (b.skills && b.skills.tokens > 6_000) out.push({ text: `${b.skills.includedSkills} skills are listed for ${tokens(b.skills.tokens)}. Turn off plugins whose skills you never call.`, weight: b.skills.tokens })
  const agents = b.agents.reduce((a, x) => a + x.tokens, 0)
  if (agents > 5_000) out.push({ text: `${b.agents.length} agent descriptions take ${tokens(agents)}. Keep each to a line or two.`, weight: agents })
  if (b.percentage >= 60) out.push({ text: `${b.percentage}% used. Compact soon, keeping the plan and open questions.`, weight: 1e9 })
  return out.sort((a, c) => c.weight - a.weight).map(t => t.text)
}

// "2h 10m", "3d 4h", "40m"
export function until(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m >= 2880) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${m}m`
}
