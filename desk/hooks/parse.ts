// Reads the planning docs: plain text in, plain values out. No `$`, so it is plain to test.

export type Spec = { num: string; name: string; link: string | null; status: string; tone: 'done' | 'current' | 'wait' }
export type Item = { text: string; rec: string | null }
export type Section = { title: string; items: Item[] }
export type Decision = { title: string; bullets: number }

// "**Current** — [x](y)" -> "Current — x"
export const plain = (s: string) =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const chunks = (md: string) => {
  const out: { title: string; body: string[] }[] = []
  for (const line of md.split('\n')) {
    const m = /^## (.+)$/.exec(line)
    if (m) out.push({ title: plain(m[1] ?? ''), body: [] })
    else out[out.length - 1]?.body.push(line)
  }
  return out
}

export function specs(md: string): Spec[] {
  const sec = chunks(md).find(c => /spec/i.test(c.title) && c.body.some(l => l.startsWith('|')))
  if (!sec) return []
  return sec.body
    .filter(l => /^\|\s*\d/.test(l))
    .map(l => {
      const cells = l.split('|').slice(1, -1).map(c => c.trim())
      const link = /\]\(([^)]+)\)/.exec(cells[1] ?? '')?.[1] ?? null
      const status = plain(cells[2] ?? '')
      const tone: Spec['tone'] = /current/i.test(status) ? 'current' : /approved|done|answered/i.test(status) ? 'done' : 'wait'
      return { num: cells[0] ?? '', name: plain(cells[1] ?? ''), link, status, tone }
    })
}

// Every section but the spec table and the done pile, with its numbered or bulleted items.
// "[yes]" or "[yes; facts pending]" at the end of an item is the recommendation.
export function sections(md: string): Section[] {
  return chunks(md)
    .filter(c => !/spec order|^done/i.test(c.title))
    .map(c => ({
      title: c.title,
      items: c.body
        .filter(l => /^(\d+\.|-) /.test(l))
        .map(l => {
          const raw = l.replace(/^(\d+\.|-) /, '')
          const rec = /\[([^\]]+)\]\s*$/.exec(raw)?.[1] ?? null
          return { text: plain(rec ? raw.replace(/\[[^\]]+\]\s*$/, '') : raw), rec }
        }),
    }))
    .filter(s => s.items.length > 0)
}

export function decisions(md: string): Decision[] {
  return chunks(md).map(c => ({ title: c.title, bullets: c.body.filter(l => /^- /.test(l)).length }))
}

// "Q16 Automation starter stack: inbox tool owns…" -> "Q16 Automation starter stack"
export const headline = (text: string) => {
  const cut = text.search(/:\s/)
  return cut > 0 && cut < 90 ? text.slice(0, cut) : text.length > 90 ? `${text.slice(0, 89)}…` : text
}
