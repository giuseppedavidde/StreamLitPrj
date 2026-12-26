/** Chart colors for the dark and the light theme. CSS colors are in media/styles.css. */

export type ThemeKind = 'dark' | 'light';

export interface Palette {
  text: string;
  muted: string;
  grid: string;
  zero: string;
  spike: string;
  hoverBg: string;
  hoverBorder: string;
  refLine: string;
  blue: string;
  green: string;
  red: string;
  yellow: string;
  purple: string;
  grey: string;
  blueFill: string;
  greenFill: string;
  redFill: string;
  purpleFill: string;
  forecastBand: string;
  forecastArea: string;
  selectedLine: string;
  targetLine: string;
  donutBorder: string;
  sliceText: string;
  gaugeBorder: string;
  gaugeNegative: string;
  gaugeLow: string;
  gaugeGood: string;
  /** Heatmap stops from low spend (green) to high spend (red). */
  heatScale: [number, string][];
}

export const DARK: Palette = {
  text: '#e6edf3',
  muted: '#8b98a9',
  grid: 'rgba(255,255,255,0.07)',
  zero: 'rgba(255,255,255,0.2)',
  spike: 'rgba(230,237,243,0.25)',
  hoverBg: '#1b222c',
  hoverBorder: '#3d4757',
  refLine: 'rgba(255,255,255,0.3)',
  blue: '#3498db',
  green: '#2ecc71',
  red: '#e74c3c',
  yellow: '#f1c40f',
  purple: '#9b59b6',
  grey: '#95a5a6',
  blueFill: 'rgba(52, 152, 219, 0.15)',
  greenFill: 'rgba(46, 204, 113, 0.1)',
  redFill: 'rgba(231, 76, 60, 0.1)',
  purpleFill: 'rgba(155, 89, 182, 0.15)',
  forecastBand: 'rgba(52, 152, 219, 0.12)',
  forecastArea: 'rgba(241, 196, 15, 0.06)',
  selectedLine: 'rgba(241,196,15,0.45)',
  targetLine: 'rgba(46, 204, 113, 0.5)',
  donutBorder: '#161b22',
  sliceText: '#ffffff',
  gaugeBorder: '#2b333f',
  gaugeNegative: '#550000',
  gaugeLow: '#555500',
  gaugeGood: '#005500',
  heatScale: [
    [0, '#1e6b45'],
    [0.35, '#4f8a3c'],
    [0.55, '#b39b2a'],
    [0.75, '#c96f2d'],
    [1, '#c0392b'],
  ],
};

export const LIGHT: Palette = {
  text: '#1f2328',
  muted: '#57606a',
  grid: 'rgba(0,0,0,0.08)',
  zero: 'rgba(0,0,0,0.25)',
  spike: 'rgba(31,35,40,0.25)',
  hoverBg: '#ffffff',
  hoverBorder: '#c8ccd1',
  refLine: 'rgba(0,0,0,0.3)',
  blue: '#1f6fb2',
  green: '#1e8e4f',
  red: '#c0392b',
  yellow: '#a87b00',
  purple: '#7d3c98',
  grey: '#7f8c8d',
  blueFill: 'rgba(31, 111, 178, 0.14)',
  greenFill: 'rgba(30, 142, 79, 0.1)',
  redFill: 'rgba(192, 57, 43, 0.1)',
  purpleFill: 'rgba(125, 60, 152, 0.14)',
  forecastBand: 'rgba(31, 111, 178, 0.12)',
  forecastArea: 'rgba(168, 123, 0, 0.08)',
  selectedLine: 'rgba(168,123,0,0.6)',
  targetLine: 'rgba(30, 142, 79, 0.6)',
  donutBorder: '#ffffff',
  sliceText: '#ffffff',
  gaugeBorder: '#d0d4d9',
  gaugeNegative: '#f5c6c0',
  gaugeLow: '#f7e8b0',
  gaugeGood: '#c4e8d1',
  heatScale: [
    [0, '#a8ddb5'],
    [0.35, '#d5e89a'],
    [0.55, '#fbe08a'],
    [0.75, '#f5a66b'],
    [1, '#e4604f'],
  ],
};

export function themeKind(): ThemeKind {
  if (typeof document === 'undefined') return 'dark';
  const classes = document.body.classList;
  return classes.contains('vscode-light') || classes.contains('vscode-high-contrast-light')
    ? 'light'
    : 'dark';
}

export function readPalette(): Palette {
  return themeKind() === 'light' ? LIGHT : DARK;
}
