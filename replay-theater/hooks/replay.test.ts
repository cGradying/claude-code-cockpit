import { expect, test } from 'claude-code/testing'

test('the replay row and page draw in the Monokai look', async ($, on) => {
  on('command.register', () => ({ value: { command: 'replay' } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('config.list', () => ({ value: [] }) as never)
  on('fs.exists', () => ({ value: false }) as never)
  on('fs.read', () => ({ value: '' }) as never)
  on('session.root', () => ({ value: '/p' }) as never)
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.start', () => ({ turnId: 't1' }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.invalidate', () => ({ value: undefined }) as never)
  on('clock.sleep', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: 1_000 }) as never)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return Text({ children: 'below' }) as never
  })
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true } as never)
  await $.turn.start({ turnId: 't1' } as never).catch(() => undefined)
  await $.tool.call({ tool: 'Write', file_path: '/p/hooks/band.tsx', content: 'a\nb\n' } as never)
  await $.turn.complete({ turnId: 't1', answer: '' } as never).catch(() => undefined)

  const band = await $.ui.mount({ plugin: 'replay-theater', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never })
  const tree = JSON.stringify(await band.drawn())
  expect(tree).toContain('1 edit to replay')
  expect(tree).toContain('band.tsx')
  expect(tree).toContain('#a6e22e')
  await band.press({ key: 'open-replay' })

  const pane = await $.ui.mount({ plugin: 'replay-theater', surface: 'desktop', component: 'Pane', requestId: 'replay-theater', props: { title: 'Replay', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never })
  const page = JSON.stringify(await pane.drawn())
  expect(page).toContain('step 1 of 1')
  expect(page).toContain('+2')
})
