# Ashfall

An original real-time strategy game built with TypeScript and a 2D canvas.
Each faction has a hand-painted-style unit roster with player-colored armor.

Mine scrap and lumen, raise a base, build an army, and level the enemy
headquarters before they level yours.

> **Ashfall is an original game.** Its factions, units, structures, map,
> economy and art are its own. It is not a clone of, nor affiliated with, any
> existing commercial RTS.

---

## Play

```bash
npm install
npm run dev
```

Then open the URL Vite prints (usually `http://localhost:5173`).

To produce a static build you can host anywhere:

```bash
npm run build
npm run preview
```

---

## Accounts

Playing never needs an account. **Sign in** (top of the main menu) to keep
your campaign progress and match stats on every device: create an account
with a username and password, no email. You get a one-time **recovery code**
for a forgotten password, so write it down. Signed-in players show up by
name in multiplayer lobbies.

The password never leaves the browser: it is stretched with PBKDF2 and only
the result is sent to the server (`server/src/account.js`), which stores a
salted hash of it. Ten wrong passwords lock an account for 15 minutes.

## Playing online

Pick **Multiplayer → Host a game**. You get a five-letter room code and an
invite link: friends pick **Join a game** and type the code, or just open the
link. Each player who joins takes the next open seat; empty seats can stay AI.
Press **Start match** when everyone is in.

No one to play with? Tick **Let anyone join** in your lobby and the game shows
up under **Open games** on everyone's Join screen; **Quick match** drops a
player straight into the open game that has waited longest — and if nothing is
open, it hosts a listed game for you, so the next player to press it joins you. It is off by
default, and the listing disappears when the match starts or the host leaves.

The room code only introduces the browsers to each other, through a tiny
relay in `server/` (a Cloudflare Worker: `cd server && npx wrangler deploy`).
The game itself runs directly between the players. If the relay cannot be
reached, set a seat to Human and use its **Invite** button to swap connection
codes by hand.

## Controls

| Input | Action |
| --- | --- |
| `Left-drag` | Box-select units |
| `Left-click` | Select one unit or structure |
| `Double-click` | Select every visible unit of that type |
| `Right-click` | Contextual order — move, attack, mine, assist construction |
| `Shift` + click | Add to / remove from selection |
| Arrows / middle-drag / screen edge | Pan the camera |
| `Mouse wheel` | Zoom |
| `A` | Attack-move (then right-click a destination) |
| `A` then click your own or an ally's unit, or `Ctrl` + right-click it | Friendly fire: attack your own team |
| `S` | Stop · `H` Hold position |
| `E` `F` `C` `B` | Build supply / military / tech / turret |
| `Q` `W` | Train, with a structure selected |
| `M` | Pause menu (Resume / Restart / Quit) |
| `F1` or `?` | Full control reference, in game |
| `Ctrl` + `1`–`9` | Assign control group |
| `1`–`9` | Recall control group |
| `F2` | Select whole army |
| `` ` `` | Jump to an idle worker |
| `Space` | Pause |
| `Esc` | Cancel placement / clear selection |

With a worker selected, the command card shows build options. Pick one, then
click the map to place it. With a production structure selected, the card
shows what it can train; click a queued item to cancel and refund it.

### On a phone or tablet

| Touch | Action |
| --- | --- |
| One-finger drag | Box-select units |
| Tap / double-tap | Select one / every visible unit of that type |
| Long-press (hold ½ s) | Contextual order — move, attack, mine, assist |
| Attack button, then tap your own unit | Friendly fire: attack your own team |
| Two-finger drag | Pan the camera |
| Pinch | Zoom |
| Drag on the minimap | Move the camera |
| Placing a structure | Drag the outline into place, lift to build |
| Corner button (top left) | Fullscreen — the first tap in a match also goes fullscreen |

On an iPhone, Safari has no fullscreen for web pages: use **Share → Add to
Home Screen** and open Ashfall from there to play without browser bars.

---

## The two factions

Both play by the same rules but pull in different directions.

### Vanguard Concord — sturdy, cheap, industrial

| Unit | Role | Cost | Notes |
| --- | --- | --- | --- |
| Drone | Worker | 50 scrap | Mines and builds |
| Lancer | Line infantry | 75 scrap | Cheap ranged body, wins on numbers |
| Scorcher | Breacher | 110 scrap, 15 lumen | 230 HP, 2 armour, short range |
| Warden | Siege | 140 scrap, 90 lumen | 8.5-tile splash, fragile up close |

Structures: **Depot** (HQ) · **Habitat** (supply) · **Forge** (military) ·
**Arsenal** (tech) · **Bulwark** (turret)

### Tessellate — fast, fragile, crystalline

| Unit | Role | Cost | Notes |
| --- | --- | --- | --- |
| Mote | Worker | 50 scrap | Slightly faster, slightly frailer |
| Shard | Line infantry | 80 scrap | Outranges a Lancer, dies faster |
| Prism | Breacher | 115 scrap, 15 lumen | Fast flanker, less armour |
| Obelisk | Siege | 145 scrap, 90 lumen | Widest splash, slowest mover |

Structures: **Seedcore** (HQ) · **Strata** (supply) · **Crucible** (military) ·
**Conflux** (tech) · **Spike** (turret)

Player colour is independent of faction, so a mirror match stays readable.

---

## Economy

Two resources, both carried back to a drop-off by hand:

- **Scrap** — the volume currency. Everything costs it.
- **Lumen** — gates the tech tier. Slower per trip, worth more per unit.

Supply comes from the HQ (+10) and supply structures (+8), capped at 120.
Production stalls at the cap rather than silently overflowing it.

---

## How it is put together

```
src/
  engine/     Reusable, game-agnostic pieces
    math.ts         Vectors, interpolation, seeded PRNG (mulberry32)
    grid.ts         Tile map, terrain, passability, footprint blocking
    pathfind.ts     Grid A* with a binary heap + line-of-sight smoothing
    spatial.ts      Uniform spatial hash, rebuilt each tick
  sim/        The simulation — no DOM, no rendering
    types.ts        Entity/player/order shapes
    defs.ts         All unit and structure data, in one place
    colors.ts       Player palettes
    world.ts        World state, spawning, damage, supply
    units.ts        Orders, movement, separation, mining, construction
    combat.ts       Targeting, projectiles, splash, turrets
    production.ts   Build queues, placement validation, refunds
    fog.ts          Per-player visibility
    ai.ts           Scripted opponent
    mapgen.ts       Symmetric two-player map generation
    step.ts         One tick, in order
  render/     Drawing only — reads the sim, never writes it
    camera.ts       Pan, zoom, screen/world transforms
    shapes.ts       Procedural unit and structure silhouettes
    renderer.ts     Terrain cache, entities, fog overlay
    minimap.ts      Minimap with fog and viewport box
  ui/
    hud.ts          DOM command card, selection panel, resource bar
  main.ts     Loop, input, selection, order issuing
```

A few decisions worth knowing about:

**Fixed timestep, interpolated rendering.** The simulation runs at exactly 30
ticks per second and nothing in `sim/` reads wall-clock time. The renderer
interpolates between the previous and current tick, so motion stays smooth at
any frame rate. Catch-up is capped at five ticks so a backgrounded tab does
not freeze on resume.

**Soft collision.** Units push each other apart instead of blocking. Hard
collision on a grid this size deadlocks the moment a crowd meets a chokepoint.

**Lazy repathing.** Paths are recomputed only when the goal drifts, the
waypoints run out, or a unit stops making progress — not every tick.

**Partial paths.** When a destination is unreachable, A* returns a route to
the closest tile it did reach, so units advance on a walled-off target instead
of refusing to move.

**Stamped A* scratch arrays.** Score arrays are tagged with a search id rather
than cleared, so a search costs time proportional to the nodes it expands, not
to the size of the map.

**Terrain rasterised once.** The static map is drawn into an offscreen canvas
at load and blitted each frame.

**Fog at tile resolution.** Visibility is rasterised one pixel per tile into a
small canvas and scaled up with smoothing, which gives soft edges for free.
Structures are remembered on explored ground; enemy units are only drawn while
actually visible.

**Seeded and deterministic.** All randomness comes from one `Rng` instance per
world, so a seed reproduces a match exactly.

---

## Testing

```bash
npm test        # vitest
npm run typecheck
```

The simulation has no DOM dependencies, so it can be stepped headlessly in a
test — see `tests/`.

---

## Roadmap

- [ ] Unit upgrades and a real tech tree
- [ ] Multi-building rally chains and worker re-assignment UI
- [ ] Replays via recorded order streams (the sim is already deterministic)
- [ ] Networked 1v1 with lockstep input
- [ ] Sound
- [ ] More maps, and 3–4 player layouts

---

## Licence

MIT — see [LICENSE](LICENSE).
