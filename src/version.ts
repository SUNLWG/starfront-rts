import { version } from '../package.json';

/**
 * The game's version, shown on the menu and compared in the multiplayer
 * handshake: two different versions simulate differently, so they must not
 * play each other. Raise it in package.json whenever a release changes the
 * simulation, the wire format or the rules.
 */
export const GAME_VERSION: string = version;
