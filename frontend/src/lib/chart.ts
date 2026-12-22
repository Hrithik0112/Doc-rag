/** Match the interface surfaces while keeping chart series visually distinct. */

import type { Theme } from './theme'

const PALETTES = {
  dark: {
    chart: ['#55c5a1', '#9aa9f5', '#e9bd74'],
    // warning is the accent: an attention state, not a fourth categorical hue
    status: { good: '#6dcc98', warning: '#e9bd74', critical: '#f18b80' },
    text: '#eeefe9',
    dim: '#a4aa9c',
    hair: '#33372f',
    surface: '#191b18',
    accent: '#c1dfa4',
    tooltipBg: 'rgba(25,27,24,.97)',
    tooltipShadow: '0 12px 40px -12px rgba(0,0,0,.75)',
    barCursor: 'rgba(255,255,255,.04)',
  },
  light: {
    chart: ['#00806a', '#5264bf', '#a56d20'],
    status: { good: '#26724b', warning: '#906413', critical: '#b33932' },
    text: '#252c20',
    dim: '#656e5e',
    hair: '#e1e5da',
    surface: '#ffffff',
    accent: '#3c652b',
    tooltipBg: 'rgba(255,255,255,.97)',
    tooltipShadow: '0 12px 30px -14px rgba(26,34,51,.3)',
    barCursor: 'rgba(26,34,51,.05)',
  },
} as const

export function chartTheme(theme: Theme) {
  const p = PALETTES[theme]
  return {
    CHART: p.chart,
    STATUS: p.status,

    // recessive furniture: quieter than the data, per theme
    axis: {
      stroke: p.hair,
      tick: { fill: p.dim, fontSize: 11 },
      tickLine: false,
      axisLine: { stroke: p.hair },
    },
    grid: { stroke: p.hair, strokeDasharray: '2 5', vertical: false },
    tooltipStyle: {
      contentStyle: {
        background: p.tooltipBg,
        border: `1px solid ${p.hair}`,
        borderRadius: 6,
        fontSize: 12,
        padding: '8px 10px',
        backdropFilter: 'blur(10px)',
        boxShadow: p.tooltipShadow,
      },
      labelStyle: { color: p.text, fontWeight: 500, marginBottom: 4 },
      itemStyle: { color: p.dim, padding: 0 },
      cursor: { stroke: p.hair, strokeWidth: 1 },
    },
    barCursor: { fill: p.barCursor },
    // surface-ringed dots stay readable where a marker lands on its own line
    line: {
      strokeWidth: 2,
      dot: false,
      activeDot: { r: 4, strokeWidth: 2, stroke: p.surface },
    },
  }
}
