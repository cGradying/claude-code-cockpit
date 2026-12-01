import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'atlas',
  component: 'Pane',
  requestId: 'atlas',
  props: { title: 'Atlas', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const files = ['docs/core/a.md', 'docs/core/b.md', 'docs/specs/c.md', 'docs/specs/d.md', 'README.md', 'src/x.ts']
const GRAPH = {
  nodes: files.flatMap((f, i) => [
    { id: `p${i}`, label: f, source_file: f, node_kind: 'page' },
    { id: `h${i}`, label: `Heading ${i}`, source_file: f, node_kind: 'heading' },
  ]),
  links: [
    { source: 'p0', target: 'p1' },
    { source: 'p0', target: 'p2' },
    { source: 'p2', target: 'p3' },
    { source: 'p4', target: 'p0' },
    { source: 'p4', target: 'p3' },
  ],
  built_at_commit: 'abc',
}

test('atlas draws the graph and the constellation without a refusal', async ($, on) => {
  on('command.register', () => ({ value: { command: 'atlas' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.root', () => ({ value: '/p' }))
  on('config.list', () => ({ value: [] }))
  on('fs.exists', (_, e) => ({ value: e.path.endsWith('graph.json') }))
  on('fs.read', () => ({ value: JSON.stringify(GRAPH) }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'atlas', args: '' } as never)

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await term.find({ type: 'Text', text: /6 files/ }))?.text).toContain('6 files')
  await term.unmount()
  for (const surface of ['desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /6 files/ }))?.text).toContain('6 files')
    await ui.press({ key: 'v:stars' })
    expect((await ui.find({ type: 'Text', text: /Atlas/ }))?.text).toBe('Atlas')
    await ui.press({ key: 'b:hub:docs/core/a.md' })
    expect((await ui.find({ type: 'Text', text: /docs\/core\/a.md/ }))?.text).toContain('a.md')
    await ui.press({ key: 'v:graph' })
    await ui.unmount()
  }
})

test('atlas draws a compact glance as a floating widget', async ($, on) => {
  on('command.register', () => ({ value: { command: 'atlas' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.root', () => ({ value: '/p' }))
  on('config.list', () => ({ value: [] }))
  on('fs.exists', (_, e) => ({ value: e.path.endsWith('graph.json') }))
  on('fs.read', () => ({ value: JSON.stringify(GRAPH) }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'atlas', args: 'float' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect((await ui.find({ type: 'Text', text: /6 files/ }))?.text).toContain('6 files')
  expect(await ui.find({ type: 'Button', key: 'v:graph' })).toBeFalsy()
  await ui.unmount()
})
