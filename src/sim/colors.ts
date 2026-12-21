import type { Owner } from './types';

export interface PlayerPalette {
  body: string;
  edge: string;
  glow: string;
  dim: string;
}

/**
 * Player colours are deliberately independent of faction, so a mirror match
 * is still readable at a glance.
 */
export const PLAYER_COLORS: Record<1 | 2, PlayerPalette> = {
  1: { body: '#4fd1a5', edge: '#bdf5e0', glow: '#7ef0c4', dim: '#1d5f4a' },
  2: { body: '#ef5f52', edge: '#ffc9bf', glow: '#ff8d7d', dim: '#6b2219' },
};

export const NEUTRAL_PALETTE: PlayerPalette = {
  body: '#8e8778',
  edge: '#d6cdb9',
  glow: '#bfb49b',
  dim: '#413d35',
};

export function paletteFor(owner: Owner): PlayerPalette {
  return owner === 0 ? NEUTRAL_PALETTE : PLAYER_COLORS[owner];
}

export const SCRAP_COLOR = '#c9a86a';
export const SCRAP_EDGE = '#f0d9a6';
export const LUMEN_COLOR = '#5fd8ef';
export const LUMEN_EDGE = '#c8f6ff';
