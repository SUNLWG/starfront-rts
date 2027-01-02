import { version } from '../package.json';

/**
 * The game's version, shown on the menu and compared in the multiplayer
 * handshake. Versioning rule:
 *   - patch (0.3.0 → 0.3.1): text, looks, menus. Still plays with 0.3.x.
 *   - minor (0.3 → 0.4): anything that changes the simulation, the rules or
 *     the wire format. Players on different minors are told to refresh.
 */
export const GAME_VERSION: string = version;

/** Whether two versions can share a match: same major and minor. */
export function canPlayTogether(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const [am, an] = a.split('.');
  const [bm, bn] = b.split('.');
  return am === bm && an === bn;
}
