import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { FONT, dotSvg, esc, iconSvg, pickInk } from './ink'
import type { Ink, IconName } from './ink'
import { decisions, headline, sections, specs } from './parse'
import type { Decision, Section, Spec } from './parse'

const PANE = 'desk'
const TITLE = 'Desk'
const OPEN_Q = 'docs/core/open-questions.md'
const DECISIONS = 'docs/core/decisions.md'
const NEXT = '.claude/NEXT.md'

const version = atom({ plugin: 'desk', key: 'version' } as const, 0)
const open = atom({ plugin: 'desk', key: 'open' } as const, {})

let data: { root: string; specs: Spec[]; sections: Section[]; decisions: Decision[]; next: string[]; found: boolean } | null = null
let trackDrawn = false

async function load($: EngineInterface) {
  const root = (await $.session.root()).replace(/\/\.claude\/worktrees\/[^/]+$/, '')
  const get = async (p: string) => ((await $.fs.exists(`${root}/${p}`)) ? String(await $.fs.read(`${root}/${p}`)) : null)
  const q = await get(OPEN_Q)
  const d = await get(DECISIONS)
  const n = await get(NEXT)
  data = {
    root,
    specs: q ? specs(q) : [],
    sections: q ? sections(q) : [],
    decisions: d ? decisions(d) : [],
    next: n ? n.split('\n').filter(l => /^\s*- \[ \]/.test(l)).map(l => l.replace(/^\s*- \[ \]\s*/, '')) : [],
    found: q !== null,
  }
  await update($, version, v => v + 1)
}

// A press's own work ends with the press, so prompts go out from a timer; a double press sends once.
let lastSent = { text: '', at: 0 }
const ask = ($: EngineInterface, text: string) =>
  void $.clock.after(1, async () => {
    const now = await $.clock.now()
    if (lastSent.text === text && now - lastSent.at < 10_000) return
    lastSent = { text, at: now }
    await $.prompt.submit({ text, asUser: true })
  })

// The specs as stations on one line: filled when done, a pulsing ring for the current one, hollow ahead.
function trackSvg(list: Spec[], ink: Ink, W: number, animate: boolean, compact = false) {
  const H = compact ? 42 : 64
  const pad = 18
  const n = list.length
  const x = (i: number) => (n === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (n - 1))
  const y = compact ? 13 : 24
  const cur = list.findIndex(s => s.tone === 'current')
  const doneTo = Math.max(cur, list.reduce((m, s, i) => (s.tone === 'done' ? i : m), -1))
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<style>text{font-family:${FONT}}@keyframes pr{0%{r:7;opacity:.6}100%{r:15;opacity:0}}.pr{animation:pr 2.2s cubic-bezier(.16,1,.3,1) infinite}@media (prefers-reduced-motion:reduce){.pr{animation:none}}</style>`,
    `<line x1="${x(0)}" y1="${y}" x2="${x(n - 1)}" y2="${y}" stroke="${ink.border}" stroke-width="3" stroke-linecap="round"/>`,
  ]
  if (doneTo > 0) {
    out.push(`<line x1="${x(0)}" y1="${y}" x2="${animate ? x(0) : x(doneTo)}" y2="${y}" stroke="${ink.accent}" stroke-width="3" stroke-linecap="round">`)
    if (animate) out.push(`<animate attributeName="x2" from="${x(0)}" to="${x(doneTo)}" dur="1s" calcMode="spline" keyTimes="0;1" keySplines="0.16 1 0.3 1" fill="freeze"/>`)
    out.push('</line>')
  }
  list.forEach((s, i) => {
    const c = s.tone === 'wait' ? ink.faint : ink.accent
    out.push(`<g><title>${esc(`${s.num} ${s.name}: ${s.status}`)}</title>`)
    if (s.tone === 'current') out.push(`<circle class="pr" cx="${x(i)}" cy="${y}" r="7" fill="none" stroke="${ink.accent}" stroke-width="1.5"/>`)
    if (s.tone === 'done') out.push(`<circle cx="${x(i)}" cy="${y}" r="5.5" fill="${c}"/>`)
    else if (s.tone === 'current') out.push(`<circle cx="${x(i)}" cy="${y}" r="7" fill="${ink.bg}" stroke="${c}" stroke-width="2.5"/><circle cx="${x(i)}" cy="${y}" r="3" fill="${c}"/>`)
    else out.push(`<circle cx="${x(i)}" cy="${y}" r="5" fill="${ink.bg}" stroke="${c}" stroke-width="1.6"/>`)
    out.push(`<text x="${x(i)}" y="${y + (compact ? 22 : 24)}" text-anchor="middle" font-size="10.5" font-weight="${s.tone === 'current' ? 700 : 500}" fill="${s.tone === 'current' ? ink.fg : s.tone === 'done' ? ink.muted : ink.faint}">${esc(s.num)}</text>`)
    out.push('</g>')
  })
  out.push('</svg>')
  return { svg: out.join(''), H }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'desk', description: 'Open Desk: spec track, open questions, decisions and next tasks' })
    return next(e)
  })

  on('command.run', { command: 'desk' }, async ($, e) => {
    await load($)
    const widget = (e as { args?: string }).args?.trim() === 'float'
    await $.ui.open(widget ? { id: PANE, title: TITLE, placement: 'widget' } : { id: PANE, title: TITLE })
    return { text: !data?.found ? `Desk opened; no ${OPEN_Q} in this project.` : widget ? 'Desk floating over the chat.' : 'Desk opened in the side panel.' }
  })

  // Re-read when Claude edits one of the files Desk shows.
  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    const f = (e as { file_path?: unknown }).file_path
    if (data && typeof f === 'string' && [OPEN_Q, DECISIONS, NEXT].some(p => f.endsWith(p))) void $.clock.after(1, () => load($))
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, version)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const ink = pickInk(await $.config.list().catch(() => []))
    const shown = await read($, open)
    const icon = (name: IconName, color = ink.faint, size = 14) => (Svg ? <Svg source={iconSvg(name, color, size)} alt="" width={size} height={size} /> : null)
    const heading = (name: IconName, label: string, extra?: string) => (
      <Box flexDirection="row" gap={1} alignItems="center">
        {icon(name)}
        <Text size="footnote" weight="semibold" color={ink.muted}>{label}</Text>
        {extra && <Text size="footnote" color={ink.faint} tabular>{extra}</Text>}
      </Box>
    )

    if (!data) {
      void $.clock.after(1, () => load($))
      return (
        <Box paddingX={2} paddingY={1} backgroundColor={ink.bg} flexGrow={1}>
          <Text color={ink.muted}>Reading the docs…</Text>
        </Box>
      )
    }
    const d = data
    const W = Math.round(Math.max(280, Math.min(640, (e.props.bodyColumns ?? 60) * 7.6 - 24)))

    if (!d.found)
      return (
        <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} backgroundColor={ink.bg} flexGrow={1}>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {icon('desk', ink.accent, 20)}
            <Text size="title" weight="semibold" color={ink.fg}>Desk</Text>
          </Box>
          <Text color={ink.muted} wrap="wrap">{`This project has no ${OPEN_Q}. Desk reads a docs-first layout: open questions and a dated decision log under docs/core/.`}</Text>
          <Box flexDirection="row" flexWrap="wrap">
            <Button key="refresh" label="Look again" variant="secondary" onPress={() => void load($)} />
          </Box>
        </Box>
      )

    const openCount = d.sections.reduce((a, s) => a + s.items.length, 0)
    const current = d.specs.find(s => s.tone === 'current')
    if (e.props.placement === 'widget') {
      const wt = d.specs.length > 1 ? trackSvg(d.specs, ink, Math.round(Math.max(200, Math.min(400, (e.props.bodyColumns ?? 40) * 7.6 - 24))), false, true) : null
      return (
        <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} backgroundColor={ink.bg}>
          {wt && Svg && <Svg source={wt.svg} alt="Spec track" width={Math.round(Math.max(200, Math.min(400, (e.props.bodyColumns ?? 40) * 7.6 - 24)))} height={wt.H} />}
          <Text size="footnote" weight="semibold" color={ink.fg} wrap="truncate-end">{current ? `Now · ${current.num} ${current.name}` : 'Now · no current spec'}</Text>
          <Text size="caption" color={ink.muted} wrap="truncate-end">{`${openCount} open${d.next[0] ? ` · next: ${d.next[0]}` : ''}`}</Text>
        </Box>
      )
    }
    const track = d.specs.length > 1 ? trackSvg(d.specs, ink, W, !trackDrawn) : null
    trackDrawn = true

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1} backgroundColor={ink.bg}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          {icon('desk', ink.accent, 20)}
          <Text size="title" weight="semibold" color={ink.fg}>Desk</Text>
          <Box flexGrow={1} />
          <Text size="caption" color={ink.faint} tabular>{`${openCount} open · ${d.decisions.length} rounds decided`}</Text>
        </Box>

        {track && Svg && <Svg source={track.svg} alt={`Specs: ${d.specs.map(s => `${s.num} ${s.tone}`).join(', ')}`} width={W} height={track.H} isInteractive />}

        {current && (
          <Box flexDirection="column" borderStyle="round" borderColor={ink.accent} backgroundColor={ink.surface} paddingX={2} paddingY={1} gap={1}>
            <Text size="caption" weight="semibold" color={ink.accent}>{`Now · spec ${current.num}`}</Text>
            <Text size="heading" weight="semibold" color={ink.fg}>{current.name}</Text>
            <Text size="footnote" color={ink.muted} wrap="wrap">{current.status}</Text>
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button key="next" label="Next round" variant="primary" onPress={() => ask($, 'Next round: run the next grilling round for the current spec. Numbered questions, each with your recommendation, worded so yes accepts it, and written into docs/core/open-questions.md this same turn.')} />
              <Button key="status" label="Where are we?" variant="secondary" onPress={() => ask($, 'Where are we? In under 15 lines: the current spec, what is open, what waits on me, and the next step.')} />
              {current.link && <Button key="spec" label="Open spec" variant="secondary" onPress={() => void $.process.run(['open', '--', `${d.root}/docs/core/${current.link}`], { timeoutMs: 10_000 })} />}
            </Box>
          </Box>
        )}

        {d.next.length > 0 && (
          <Box flexDirection="column" gap={1}>
            {heading('check', 'Next up', `${d.next.length}`)}
            {d.next.slice(0, 4).map((t, i) => (
              <Box key={`nx:${i}`} flexDirection="row" gap={1}>
                {icon('hollow', i === 0 ? ink.accent : ink.faint)}
                <Box flexShrink={1}>
                  <Text size="footnote" color={i === 0 ? ink.fg : ink.muted} wrap="wrap">{t}</Text>
                </Box>
              </Box>
            ))}
            <Box flexDirection="row" flexWrap="wrap">
              <Button key="continue" label="Continue" variant="secondary" onPress={() => ask($, `Continue with the next task: "${d.next[0]}". When it is done, check it off in ${NEXT} (- [x]) and add any follow-up tasks as "- [ ]" lines in order.`)} />
            </Box>
          </Box>
        )}

        {heading('list', 'Open questions', `${openCount}`)}
        {d.sections.map((s, si) => {
          const isOpen = shown[s.title] ?? si === 0
          const recs = s.items.filter(i => i.rec).length
          return (
            <Box key={`sec:${s.title}`} flexDirection="column" borderStyle="round" borderColor={isOpen ? ink.border : ink.surface} backgroundColor={isOpen ? ink.surface : ink.bg} paddingX={1}>
              <Box key={`hd:${s.title}`} flexDirection="row" alignItems="center" gap={1} hover={{ backgroundColor: ink.raised }}>
                <Box flexGrow={1} flexShrink={1}>
                  <Button key={`fold:${s.title}`} plain onPress={() => void update($, open, o => ({ ...o, [s.title]: !isOpen }))}>
                    <Text color={ink.faint}>{isOpen ? '−  ' : '+  '}</Text>
                    <Text weight="semibold" color={ink.fg} wrap="truncate-end">{s.title}</Text>
                  </Button>
                </Box>
                <Text size="caption" color={recs ? ink.accent : ink.faint} tabular>{recs ? `${recs}/${s.items.length} with recs` : `${s.items.length}`}</Text>
              </Box>
              {isOpen && (
                <Box flexDirection="column" gap={1} paddingX={1} paddingBottom={1}>
                  {s.items.map((it, n) => (
                    <Box key={`i:${n}`} flexDirection="row" gap={1}>
                      {Svg && <Svg source={dotSvg(it.rec ? ink.accent : ink.faint, 8)} alt="" width={8} height={8} />}
                      <Box flexShrink={1} flexDirection="column">
                        <Text size="footnote" color={ink.fg} wrap="wrap">{headline(it.text)}</Text>
                        {it.rec && <Text size="caption" color={ink.accent}>{`Recommended: ${it.rec}`}</Text>}
                      </Box>
                    </Box>
                  ))}
                  <Box flexDirection="row" gap={1} flexWrap="wrap">
                    {recs > 0 && (
                      <Button
                        key={`yes:${s.title}`}
                        label={`Yes to ${recs === s.items.length ? 'all' : recs}`}
                        variant="primary"
                        onPress={() => ask($, `Yes to every recommendation in "${s.title}" (${OPEN_Q}). Log them: a dated entry in decisions.md, the affected specs and context updated, the items removed from open-questions, then commit.`)}
                      />
                    )}
                    <Button key={`talk:${s.title}`} label="Discuss" variant="secondary" onPress={() => ask($, `Let's go through "${s.title}" in ${OPEN_Q}, one question at a time, with your recommendation for each.`)} />
                  </Box>
                </Box>
              )}
            </Box>
          )
        })}

        {d.decisions.length > 0 && (
          <Box flexDirection="column">
            {heading('check', 'Latest decisions')}
            {d.decisions.slice(0, 5).map((x, n) => (
              <Box key={`d:${n}`} flexDirection="row" gap={1} alignItems="center">
                {icon('check', ink.good, 12)}
                <Box flexGrow={1} flexShrink={1}>
                  <Text size="footnote" color={n === 0 ? ink.fg : ink.muted} wrap="truncate-end">{x.title}</Text>
                </Box>
                <Text size="caption" color={ink.faint} tabular>{`${x.bullets}`}</Text>
              </Box>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
