/**
 * Chart tokens for recharts — validated with the dataviz palette checker
 * against the card surface #12151c (all six checks pass).
 *
 * Rules baked in:
 *  - categorical series use SERIES in fixed order, never cycled/generated
 *  - status colors are reserved for state, never for "series 4"
 *  - grid/axes stay recessive; text uses ink tokens, not series colors
 */

export const SERIES = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181'] as const;

export const CHART = {
  grid: '#232837',
  axis: '#383e4e',
  ink: '#f4f6fa',
  inkMuted: '#8a8f9c',
  surface: '#12151c',
  good: '#0ca30c',
  warning: '#fab219',
  critical: '#d03b3b',
} as const;

/** Common recharts prop bundles so every chart looks identical. */
export const gridProps = {
  stroke: CHART.grid,
  strokeDasharray: '0',
  vertical: false,
} as const;

export const axisProps = {
  stroke: CHART.axis,
  tick: { fill: CHART.inkMuted, fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: CHART.axis },
} as const;

export const tooltipStyle = {
  contentStyle: {
    background: '#181c26',
    border: '1px solid #232837',
    borderRadius: 12,
    fontSize: 12,
    color: CHART.ink,
  },
  labelStyle: { color: CHART.inkMuted, fontSize: 11 },
  cursor: { fill: 'rgba(34, 211, 238, 0.05)' },
} as const;
