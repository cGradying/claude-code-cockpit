import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'desk',
  component: 'Pane',
  requestId: 'desk',
  props: { title: 'Desk', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const OPEN_Q = `# Open Questions

## Spec order and status

| # | Spec | Status |
|---|---|---|
| 00 | [setup](../specs/00.md) | Done |
| 01 | [offers](../specs/01.md) | **Approved** |
| 04 | [messaging guide](../specs/04.md) | **Current** — round 3 open |
| 07 | build | Not started |

## 04 Messaging — round 3

1. **Home hook:** "Built by pals." [yes]
2. **Tagline** stays. [yes]

## Later

- Domain: a .com variant
`
const DECISIONS = `# Decisions

## 2026-12-01 — Part 04, round 2

- one
- two
`

test('desk draws the track, the current spec and the open questions on every surface', async ($, on) => {
  on('command.register', () => ({ value: { command: 'desk' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.root', () => ({ value: '/p' }))
  on('config.list', () => ({ value: [] }))
  on('fs.exists', (_, e) => ({ value: !e.path.endsWith('NEXT.md') }))
  on('fs.read', (_, e) => ({ value: e.path.endsWith('open-questions.md') ? OPEN_Q : DECISIONS }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'desk', args: '' } as never)

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /messaging guide/ }))?.text).toContain('messaging guide')
    expect((await ui.find({ type: 'Text', text: /Home hook/ }))?.text).toContain('Home hook')
    await ui.unmount()
  }
})

test('desk widget placement draws a compact glance without buttons', async ($, on) => {
  on('command.register', () => ({ value: { command: 'desk' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.root', () => ({ value: '/p' }))
  on('config.list', () => ({ value: [] }))
  on('fs.exists', (_, e) => ({ value: !e.path.endsWith('NEXT.md') }))
  on('fs.read', (_, e) => ({ value: e.path.endsWith('open-questions.md') ? OPEN_Q : DECISIONS }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'desk', args: 'float' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect((await ui.find({ type: 'Text', text: /messaging guide/ }))?.text).toContain('messaging guide')
  expect(await ui.find({ type: 'Text', text: /Next round/ })).toBeFalsy()
  await ui.unmount()
})
