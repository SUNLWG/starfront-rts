import type { Owner, PlayerId } from './types';

export interface PlayerPalette {
  body: string;
  edge: string;
  glow: string;
  dim: string;
  /** Short label used in the lobby and score panel. */
  name: string;
}

/**
 * Player colours are deliberately independent of faction, so a mirror match
 * is still readable at a glance. Eight hues, spaced far enough apart to stay
 * distinguishable at minimap scale.
 */
export const PLAYER_COLORS: Record<PlayerId, PlayerPalette> = {
  1: { body: '#4fd1a5', edge: '#bdf5e0', glow: '#7ef0c4', dim: '#1d5f4a', name: 'Teal' },
  2: { body: '#ef5f52', edge: '#ffc9bf', glow: '#ff8d7d', dim: '#6b2219', name: 'Red' },
  3: { body: '#4a9fe8', edge: '#c2e2ff', glow: '#7cc3ff', dim: '#1a4870', name: 'Blue' },
  4: { body: '#a86fe0', edge: '#e0c9ff', glow: '#c49cff', dim: '#4a2a6b', name: 'Violet' },
  5: { body: '#f0943c', edge: '#ffdcb0', glow: '#ffb870', dim: '#70430f', name: 'Amber' },
  6: { body: '#d9c53f', edge: '#fdf4b8', glow: '#f5e878', dim: '#665806', name: 'Gold' },
  7: { body: '#f06bb0', edge: '#ffc8e4', glow: '#ff9ccb', dim: '#6e2049', name: 'Rose' },
  8: { body: '#9aa8b8', edge: '#e2e9f0', glow: '#c0cdda', dim: '#3c454f', name: 'Ash' },
};

export const NEUTRAL_PALETTE: PlayerPalette = {
  body: '#8e8778',
  edge: '#d6cdb9',
  glow: '#bfb49b',
  dim: '#413d35',
  name: 'Neutral',
};

export function paletteFor(owner: Owner): PlayerPalette {
  return owner === 0 ? NEUTRAL_PALETTE : PLAYER_COLORS[owner];
}

/** Team banner colours, used for the lobby and allied-vision chrome. */
export const TEAM_COLORS: string[] = [
  '#6fd3ff',
  '#ffb36f',
  '#9cf06f',
  '#ff6fd3',
  '#d36fff',
  '#f0e86f',
  '#6ffcd3',
  '#ff8f6f',
];

export function teamColor(team: number): string {
  return TEAM_COLORS[(team - 1 + TEAM_COLORS.length) % TEAM_COLORS.length];
}

export const SCRAP_COLOR = '#c9a86a';
export const SCRAP_EDGE = '#f0d9a6';
export const LUMEN_COLOR = '#5fd8ef';
export const LUMEN_EDGE = '#c8f6ff';
