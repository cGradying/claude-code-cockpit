// The shared look of the janvin mods: graphite ground, one violet accent, soft pastels for categories.
// Each mod ships its own copy of this file (mods install alone), so keep the copies identical.

export type Ink = {
  isLight: boolean
  bg: string // the pane's ground
  surface: string // a card
  raised: string // a hovered row
  border: string
  fg: string
  muted: string
  faint: string
  accent: string
  good: string
  warn: string
  hot: string
  info: string
  cats: string[] // categorical, in order
}

export const DARK: Ink = {
  isLight: false,
  bg: '#1b1b20',
  surface: '#222228',
  raised: '#2a2a32',
  border: '#33333c',
  fg: '#e2e1ea',
  muted: '#a09fae',
  faint: '#6c6b7a',
  accent: '#a78bfa',
  good: '#7dd3a8',
  warn: '#f2c46d',
  hot: '#f4849a',
  info: '#7cc4f5',
  cats: ['#a78bfa', '#7cc4f5', '#7dd3a8', '#f2c46d', '#f49b6c', '#f4849a', '#c4b5fd', '#67e8f9', '#bef264', '#e9a6f5', '#a3a3b8'],
}

export const LIGHT: Ink = {
  isLight: true,
  bg: '#fbfaf8',
  surface: '#f3f1ee',
  raised: '#ebe8e3',
  border: '#dedad3',
  fg: '#25232c',
  muted: '#625f6e',
  faint: '#9a96a3',
  accent: '#6d4fd8',
  good: '#1f8a5b',
  warn: '#9a6400',
  hot: '#c2345a',
  info: '#1f6fb2',
  cats: ['#6d4fd8', '#1f6fb2', '#1f8a5b', '#9a6400', '#c2570c', '#c2345a', '#8b5cf6', '#0e7490', '#4d7c0f', '#a21caf', '#57534e'],
}

export const pickInk = (rows: { key: string; value?: unknown }[]) => (String(rows.find(r => r.key === 'theme')?.value ?? 'dark').includes('light') ? LIGHT : DARK)

export const FONT = "-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, sans-serif"

// Icons: 16×16, 1.5 stroke, round caps, drawn here so they match each other.
const PATHS = {
  graph: '<circle cx="4" cy="4" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="7" cy="12" r="2"/><path d="M5.8 4.3 10 4.8M5 5.8l1.4 4.4M10.8 6.6 8.2 10.4"/>',
  orbit: '<circle cx="8" cy="8" r="1.6"/><circle cx="8" cy="8" r="4.2" stroke-dasharray="1.6 2.2"/><circle cx="8" cy="8" r="6.6"/><circle cx="14.6" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
  gauge: '<path d="M2.5 11.5a5.5 5.5 0 1 1 11 0"/><path d="M8 11.5 10.8 6.8"/><circle cx="8" cy="11.5" r="1"/>',
  desk: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>',
  cpu: '<rect x="4" y="4" width="8" height="8" rx="1.5"/><path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2"/>',
  bolt: '<path d="M9 1.8 3.8 9h4l-1 5.2L12.2 7h-4z"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/>',
  spark: '<path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12"/>',
  check: '<path d="M3.5 8.5 6.5 11.5 12.5 4.5"/>',
  dot: '<circle cx="8" cy="8" r="3.2" fill="currentColor" stroke="none"/>',
  ring: '<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.8" fill="currentColor" stroke="none"/>',
  hollow: '<circle cx="8" cy="8" r="4.2"/>',
  file: '<path d="M4 1.8h5l3 3v9.4H4z"/><path d="M9 1.8v3h3"/>',
  link: '<path d="M6.6 9.4 9.4 6.6"/><path d="M7.4 4.6 8.6 3.4a2.4 2.4 0 0 1 3.4 3.4L10.8 8M5.2 8 4 9.2a2.4 2.4 0 0 0 3.4 3.4l1.2-1.2"/>',
  layers: '<path d="M8 2 14 5 8 8 2 5z"/><path d="M2 8l6 3 6-3M2 11l6 3 6-3"/>',
  list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.6" cy="4" r=".7" fill="currentColor"/><circle cx="2.6" cy="8" r=".7" fill="currentColor"/><circle cx="2.6" cy="12" r=".7" fill="currentColor"/>',
  warn: '<path d="M8 2.2 14.2 13H1.8z"/><path d="M8 6.5v3"/><circle cx="8" cy="11.3" r=".6" fill="currentColor"/>',
  mods: '<rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><circle cx="11.5" cy="11.5" r="2.6"/>',
} satisfies Record<string, string>

export type IconName = keyof typeof PATHS

export const iconSvg = (name: IconName, color: string, size = 16) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="${color}" color="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`

export const dotSvg = (color: string, size = 10) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3.6" fill="${color}"/></svg>`

// "1.2M", "48k", "3.4k", "820"
export const tokens = (n: number) =>
  n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
