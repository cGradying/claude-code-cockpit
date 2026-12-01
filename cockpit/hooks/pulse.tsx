import { atom, read } from 'claude-code'
import type { On } from 'claude-code'

import { PULSE_PANEL, TTL_MS, cacheTone } from './shared'
import { iconSvg, pickInk } from './ink'

// Same plugin and keys as the band, so the same state.
const lastAt = atom({ plugin: 'cockpit', key: 'lastAt' } as const, null)
const tick = atom({ plugin: 'cockpit', key: 'tick' } as const, 0)
const git = atom({ plugin: 'cockpit', key: 'git' } as const, null)

// A small floating glance: branch, checks, prompt cache, context. The /pulse command is registered by the band.
export function register(on: On) {
  on('command.run', { command: 'pulse' }, async $ => {
    const opened = await $.ui.open({ id: PULSE_PANEL, title: 'Pulse', placement: 'widget' })
    return { text: opened.isPlaced ? 'Pulse opened.' : `The panel waits: ${opened.reason}` }
  })

  on('ui.render', { component: 'Pane', requestId: PULSE_PANEL }, async ($, e, nextHook) => {
    if (e.requestId !== PULSE_PANEL) return nextHook(e)
    await read($, tick)
    const g = await read($, git)
    const at = await read($, lastAt)
    const usage = await $.session.usage()
    const now = await $.clock.now()
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const ink = pickInk(await $.config.list().catch(() => []))
    const cache = cacheTone({ isWorking: false, left: at === null ? null : TTL_MS - (now - at) })
    const cacheColor = cache.color === 'hot' ? ink.hot : cache.color === 'warn' ? ink.warn : ink.good
    const pct = usage.context.percent ?? 0
    const ctxColor = pct >= 85 ? ink.hot : pct >= 70 ? ink.warn : ink.good
    const pr = g?.prs?.find(p => p.head === g.branch) ?? null
    const ci = pr ? pr.checks : null
    const ciColor = ci === 'pass' ? ink.good : ci === 'fail' ? ink.hot : ci === 'pending' ? ink.warn : ink.faint
    const dirty = g ? g.staged + g.changed + g.untracked : 0

    const dot = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="${color}"/></svg>`
    const C = 2 * Math.PI * 7
    const ring =
      `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">` +
      `<circle cx="10" cy="10" r="7" fill="none" stroke="${ink.border}" stroke-width="2.5"/>` +
      `<circle cx="10" cy="10" r="7" fill="none" stroke="${cacheColor}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(Math.max(0.02, cache.frac) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 10 10)"/>` +
      `</svg>`
    const W = 120
    const fillW = Math.max(pct > 0 ? 8 : 0, ((W - 4) * Math.min(100, pct)) / 100)
    const capsule =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="14" viewBox="0 0 ${W} 14">` +
      `<rect x=".5" y=".5" width="${W - 1}" height="13" rx="6.5" fill="${ink.surface}" stroke="${ink.border}"/>` +
      `<rect x="2" y="2" width="${fillW.toFixed(1)}" height="10" rx="5" fill="${ctxColor}" opacity=".9"/></svg>`

    return (
      <Box flexDirection="column" gap={1} paddingX={2} paddingY={1} flexGrow={1} backgroundColor={ink.bg}>
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          {Svg && <Svg source={iconSvg('link', ink.accent, 14)} alt="" width={14} height={14} />}
          <Text size="footnote" weight="semibold" color={ink.fg}>{g && g.error === null && g.branch ? g.branch : 'no git'}</Text>
          {g && (g.ahead > 0 || g.behind > 0) && <Text size="footnote" color={ink.muted} tabular>{`↑${g.ahead} ↓${g.behind}`}</Text>}
          {dirty > 0 && <Text size="footnote" color={ink.warn} tabular>{`±${dirty}`}</Text>}
        </Box>
        {pr && (
          <Box flexDirection="row" gap={1} alignItems="center">
            {Svg ? <Svg source={dot(ciColor)} alt={`checks ${ci}`} width={10} height={10} /> : <Text color={ciColor}>●</Text>}
            <Text size="footnote" color={ink.muted}>{`#${pr.number} checks ${ci ?? 'unknown'}`}</Text>
          </Box>
        )}
        <Box flexDirection="row" gap={1} alignItems="center">
          {Svg ? <Svg source={ring} alt={`Prompt cache: ${cache.label}`} width={20} height={20} /> : <Text color={cacheColor}>{cache.glyph}</Text>}
          <Text size="footnote" weight="semibold" color={cacheColor}>{`cache ${cache.label}`}</Text>
        </Box>
        <Box flexDirection="row" gap={1} alignItems="center">
          {Svg && <Svg source={capsule} alt={`Context ${pct}% used`} width={W} height={14} />}
          <Text size="footnote" color={ctxColor} tabular>{`ctx ${pct}%`}</Text>
        </Box>
        {e.props.placement !== 'widget' && (
          <Text size="footnote" color={ink.faint} wrap="wrap">Pulse is meant to float: run /pulse on the desktop app to pin it as a small widget over the chat.</Text>
        )}
      </Box>
    )
  })
}
