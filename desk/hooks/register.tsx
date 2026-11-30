import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { decisions, headline, sections, specs } from './parse'
import type { Decision, Section, Spec } from './parse'

const PANE = 'desk'
const TITLE = 'Desk'
const OPEN_Q = 'docs/core/open-questions.md'
const DECISIONS = 'docs/core/decisions.md'

const version = atom({ plugin: 'desk', key: 'version' } as const, 0)
const open = atom({ plugin: 'desk', key: 'open' } as const, {})

let data: { root: string; specs: Spec[]; sections: Section[]; decisions: Decision[]; found: boolean } | null = null

async function load($: EngineInterface) {
  const root = (await $.session.root()).replace(/\/\.claude\/worktrees\/[^/]+$/, '')
  const get = async (p: string) => ((await $.fs.exists(`${root}/${p}`)) ? String(await $.fs.read(`${root}/${p}`)) : null)
  const q = await get(OPEN_Q)
  const d = await get(DECISIONS)
  data = { root, specs: q ? specs(q) : [], sections: q ? sections(q) : [], decisions: d ? decisions(d) : [], found: q !== null }
  await update($, version, v => v + 1)
}

// A press's own work ends with the press, so prompts go out from a timer.
let lastSent = { text: '', at: 0 }
const ask = ($: EngineInterface, text: string) =>
  void $.clock.after(1, async () => {
    const now = await $.clock.now()
    if (lastSent.text === text && now - lastSent.at < 10_000) return
    lastSent = { text, at: now }
    await $.prompt.submit({ text, asUser: true })
  })

const LOOK = {
  dark: { accent: '#a6e22e', info: '#66d9ef', warn: '#e6db74', hot: '#f92672', muted: '#75715e' },
  light: { accent: '#4d7c0f', info: '#0b7285', warn: '#8a6d00', hot: '#c2185b', muted: '#75715e' },
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'desk', description: 'Open Desk: spec status, open questions and latest decisions' })
    return next(e)
  })

  on('command.run', { command: 'desk' }, async $ => {
    await load($)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: data?.found ? 'Desk opened in the side panel.' : `Desk opened; no ${OPEN_Q} in this project.` }
  })

  // Re-read when Claude edits either file.
  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    const f = (e as { file_path?: unknown }).file_path
    if (data && typeof f === 'string' && (f.endsWith(OPEN_Q) || f.endsWith(DECISIONS))) void $.clock.after(1, () => load($))
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, version)
    const { Box, Text, Button } = $.ui.resolve(e)
    const isLight = String((await $.config.list().catch(() => [])).find(r => r.key === 'theme')?.value ?? 'dark').includes('light')
    const c = isLight ? LOOK.light : LOOK.dark
    const shown = await read($, open)

    if (!data) {
      void $.clock.after(1, () => load($))
      return (
        <Box paddingX={2} paddingY={1}>
          <Text dimColor>Reading the docs…</Text>
        </Box>
      )
    }
    const d = data
    const btn = (key: string, label: string, onPress: () => void, isMain = false) => (
      <Button key={key} plain onPress={onPress}>
        <Text bold={isMain} color={isMain ? c.accent : undefined}>{`[ ${label} ]`}</Text>
      </Button>
    )
    const title = (s: string) => <Text bold color={c.muted}>{s}</Text>

    if (!d.found)
      return (
        <Box flexDirection="column" paddingX={2} paddingY={1} gap={1}>
          <Text bold color={c.accent}>desk</Text>
          <Text dimColor wrap="wrap">{`This project has no ${OPEN_Q}. Desk reads a docs-first layout: open questions and a dated decision log under docs/core/.`}</Text>
          {btn('refresh', 'Look again', () => void load($))}
        </Box>
      )

    const openCount = d.sections.reduce((a, s) => a + s.items.length, 0)
    const current = d.specs.find(s => s.tone === 'current')
    const glyph = { done: '●', current: '◐', wait: '○' } as const
    const tone = { done: c.accent, current: c.info, wait: c.muted } as const

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1}>
        <Box flexDirection="column">
          <Text>
            <Text bold color={c.accent}>desk</Text>
            <Text dimColor>{`  ${openCount} open · ${d.decisions.length} decision rounds`}</Text>
          </Text>
          {current && (
            <Text wrap="wrap">
              <Text color={c.info}>{'◐ now  '}</Text>
              <Text bold>{`${current.num} ${current.name}`}</Text>
              <Text dimColor>{` — ${current.status}`}</Text>
            </Text>
          )}
        </Box>

        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {btn('next', 'Next round', () => ask($, 'Next round: run the next grilling round for the current spec. Numbered questions, each with your recommendation, worded so yes accepts it, and written into docs/core/open-questions.md this same turn.'), true)}
          {btn('status', 'Where are we?', () => ask($, 'Where are we? In under 15 lines: the current spec, what is open, what waits on me, and the next step.'))}
          {btn('refresh', 'Refresh', () => void load($))}
        </Box>

        {d.specs.length > 0 && (
          <Box flexDirection="column">
            {title('Specs')}
            {d.specs.map(s => (
              <Button key={`spec:${s.num}`} plain onPress={() => s.link && void $.process.run(['open', '--', `${d.root}/docs/core/${s.link}`], { timeoutMs: 10_000 })}>
                <Text wrap="truncate-end">
                  <Text color={tone[s.tone]}>{`${glyph[s.tone]} `}</Text>
                  <Text dimColor>{`${s.num} `}</Text>
                  <Text bold={s.tone === 'current'}>{s.name}</Text>
                  <Text dimColor>{`  ${s.status}`}</Text>
                </Text>
              </Button>
            ))}
          </Box>
        )}

        {d.sections.map(s => {
          const isOpen = shown[s.title] ?? s.title === d.sections[0]?.title
          const recs = s.items.filter(i => i.rec).length
          return (
            <Box key={`sec:${s.title}`} flexDirection="column">
              <Button plain onPress={() => void update($, open, o => ({ ...o, [s.title]: !isOpen }))}>
                <Text>
                  <Text color={c.muted}>{isOpen ? '▾ ' : '▸ '}</Text>
                  <Text bold>{s.title}</Text>
                  <Text dimColor>{`  ${s.items.length}`}</Text>
                </Text>
              </Button>
              {isOpen && (
                <Box flexDirection="column" paddingLeft={2}>
                  {s.items.map((i, n) => (
                    <Text key={`i:${n}`} wrap="wrap">
                      <Text color={c.muted}>{'· '}</Text>
                      {headline(i.text)}
                      {i.rec && <Text color={c.accent}>{`  → ${i.rec}`}</Text>}
                    </Text>
                  ))}
                  <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
                    {btn(`talk:${s.title}`, 'Discuss', () => ask($, `Let's go through "${s.title}" in ${OPEN_Q}, one question at a time, with your recommendation for each.`))}
                    {recs > 0 &&
                      btn(`yes:${s.title}`, `Yes to ${recs} rec${recs === 1 ? '' : 's'}`, () =>
                        ask($, `Yes to every recommendation in "${s.title}" (${OPEN_Q}). Log them: a dated entry in decisions.md, the affected specs and context updated, the items removed from open-questions, then commit.`),
                      )}
                  </Box>
                </Box>
              )}
            </Box>
          )
        })}

        {d.decisions.length > 0 && (
          <Box flexDirection="column">
            {title('Latest decisions')}
            {d.decisions.slice(0, 5).map((x, n) => (
              <Text key={`d:${n}`} wrap="truncate-end">
                <Text color={c.accent}>{'✓ '}</Text>
                {x.title}
                <Text dimColor>{`  ${x.bullets}`}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
