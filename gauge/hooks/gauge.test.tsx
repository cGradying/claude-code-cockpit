import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'gauge',
  component: 'Pane',
  requestId: 'gauge',
  props: { title: 'Gauge', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const breakdown: never = {
  categories: [
    { name: 'System prompt', tokens: 9000, color: 'x', isDeferred: false, kind: 'used' },
    { name: 'MCP tools', tokens: 30000, color: 'x', isDeferred: false, kind: 'used' },
    { name: 'Messages', tokens: 120000, color: 'x', isDeferred: false, kind: 'used' },
    { name: 'Free space', tokens: 800000, color: 'x', isDeferred: false, kind: 'free' },
  ],
  totalTokens: 159000,
  maxTokens: 1000000,
  rawMaxTokens: 1000000,
  autocompactSource: 'model',
  percentage: 16,
  gridRows: [],
  model: 'claude-opus-5-5',
  memoryFiles: [{ path: '/Users/x/CLAUDE.md', type: 'Project', tokens: 9000 }],
  mcpTools: [{ name: 't', serverName: 'figma', tokens: 30000, isLoaded: true }],
  agents: [{ agentType: 'npal-panday', source: 'project', tokens: 400 }],
  autoCompactThreshold: 500000,
  isAutoCompactEnabled: true,
  apiUsage: null,
} as never

test('gauge draws the ring, the advice and the usage card', async ($, on) => {
  on('command.register', () => ({ value: { command: 'gauge' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('config.list', () => ({ value: [] }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.after', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 159000, window: 1000000, percent: 16, breakdown }, rateLimits: [{ kind: 'five_hour', percentUsed: 42, source: 'x' }], cost: { usd: 3.2 } },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'gauge', args: '' } as never)

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /MCP tools take/ }))?.text).toContain('figma')
    expect((await ui.find({ type: 'Text', text: /5-hour/ }))?.text).toContain('5-hour')
    await ui.unmount()
  }
})

test('widget placement is a compact glance', async ($, on) => {
  on('command.register', () => ({ value: { command: 'gauge' } }))
  on('config.list', () => ({ value: [] }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.after', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 159000, window: 1000000, percent: 16, breakdown }, rateLimits: [], cost: { usd: 3.2 } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'gauge', args: 'float' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } } as never)
  expect(await ui.find({ type: 'Text', text: /16%/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Worth doing/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', text: /Exact count/ })).toBeFalsy()
  await ui.unmount()
})
