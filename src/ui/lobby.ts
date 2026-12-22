import { FACTIONS, FACTION_IDS } from '../sim/defs';
import { PLAYER_COLORS } from '../sim/colors';
import {
  applyTeamPreset,
  defaultSlotName,
  defaultSlots,
  validateConfig,
} from '../sim/match';
import type { MatchConfig, Slot, SlotKind } from '../sim/match';
import { MAX_PLAYERS } from '../sim/types';
import type { FactionId, PlayerId } from '../sim/types';
import type { MapType } from '../sim/mapgen';
import type { AiDifficulty } from '../sim/ai';
import type { PeerConnection } from '../net/peer';

/**
 * Lobby handshake, sent once per guest before the match starts.
 *
 * The host is the single source of truth for the roster and the seed. A guest
 * never decides any of it — if the two sides disagreed about the map seed or
 * who is on which team, they would generate different worlds and every
 * subsequent tick would diverge.
 */
export interface StartMessage {
  t: 'start';
  config: Omit<MatchConfig, 'localPid'>;
  /** Which slot the receiving guest drives. */
  yourPid: PlayerId;
}

export interface LobbyHooks {
  /** Called on the host when the match is ready to begin. */
  onHostStart(config: MatchConfig, peers: Map<PlayerId, PeerConnection>): void;
  /** Called on a guest once the host's roster arrives. */
  onGuestStart(config: MatchConfig, peer: PeerConnection, hostPid: PlayerId): void;
}

const HOST_PID: PlayerId = 1;

/** Dropdown value standing in for "let the game choose". Never a real faction. */
const RANDOM_FACTION = 'random';

function rollFaction(): FactionId {
  return FACTION_IDS[Math.floor(Math.random() * FACTION_IDS.length)];
}

/**
 * The host's side of the lobby: an eight-row roster, plus one manual WebRTC
 * handshake per human slot.
 *
 * The manual code exchange is the price of having no signalling server — the
 * game is a static site, so there is nowhere to run one. It scales poorly
 * (seven exchanges for a full table), which is exactly why open slots default
 * to AI: a large game should be playable without anyone copying a code.
 */
export class HostLobby {
  private slots: Slot[] = defaultSlots();
  private peers = new Map<PlayerId, PeerConnection>();
  /**
   * Slots whose faction is rolled at launch. The roll happens once, here on
   * the host, and the resolved roster is what goes out in the start message —
   * if each peer rolled for itself they would build different worlds.
   */
  private randomSlots = new Set<PlayerId>();
  private connecting: { pid: PlayerId; peer: PeerConnection } | null = null;

  constructor(
    private readonly el: {
      slots: HTMLElement;
      invite: HTMLElement;
      inviteWho: HTMLElement;
      offer: HTMLTextAreaElement;
      answer: HTMLTextAreaElement;
      connect: HTMLElement;
      status: HTMLElement;
      start: HTMLElement;
    },
    private readonly hooks: LobbyHooks,
    private readonly settings: () => { mapType: MapType; diff: AiDifficulty },
  ) {
    // Slot 1 is always the host.
    this.slots[0] = {
      ...this.slots[0],
      kind: 'human',
      name: `You (${PLAYER_COLORS[HOST_PID].name})`,
    };
    this.render();
    el.connect.addEventListener('click', () => void this.acceptAnswer());
    el.start.addEventListener('click', () => this.start());
  }

  /** Human slots other than the host that still need a connection. */
  private pendingInvites(): Slot[] {
    return this.slots.filter(
      (s) => s.kind === 'human' && s.id !== HOST_PID && !this.peers.has(s.id),
    );
  }

  private render(): void {
    this.el.slots.innerHTML = '';
    for (const s of this.slots) {
      const row = document.createElement('div');
      row.className = 'mp-slot';

      const swatch = document.createElement('i');
      swatch.className = 'mp-swatch';
      swatch.style.background = PLAYER_COLORS[s.id].body;
      row.appendChild(swatch);

      const label = document.createElement('span');
      label.className = 'mp-slot-name';
      label.textContent = s.id === HOST_PID ? 'You' : `Slot ${s.id}`;
      row.appendChild(label);

      if (s.id === HOST_PID) {
        row.appendChild(this.factionSelect(s));
        row.appendChild(this.teamSelect(s));
        const tag = document.createElement('span');
        tag.className = 'mp-tag ok';
        tag.textContent = 'host';
        row.appendChild(tag);
      } else {
        row.appendChild(this.kindSelect(s));
        row.appendChild(this.factionSelect(s));
        row.appendChild(this.teamSelect(s));

        if (s.kind === 'human') {
          const tag = document.createElement('span');
          const joined = this.peers.has(s.id);
          tag.className = `mp-tag ${joined ? 'ok' : ''}`;
          tag.textContent = joined ? 'connected' : 'not connected';
          row.appendChild(tag);

          if (!joined) {
            const invite = document.createElement('button');
            invite.className = 'mp-mini';
            invite.textContent = 'Invite';
            invite.addEventListener('click', () => void this.invite(s.id));
            row.appendChild(invite);
          }
        }
      }
      this.el.slots.appendChild(row);
    }
    this.refreshStart();
  }

  private kindSelect(s: Slot): HTMLSelectElement {
    const sel = document.createElement('select');
    sel.className = 'mp-mini-sel';
    for (const [v, label] of [
      ['closed', 'Closed'],
      ['ai', 'AI'],
      ['human', 'Human'],
    ] as Array<[SlotKind, string]>) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      if (s.kind === v) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      const kind = sel.value as SlotKind;
      s.kind = kind;
      s.name = kind === 'ai' ? defaultSlotName(s.id, 'ai', this.settings().diff) : `Player ${s.id}`;
      // Dropping a slot that someone had already joined must also hang up on
      // them, or the host would start a match expecting input that is coming
      // from a connection it no longer tracks.
      if (kind !== 'human' && this.peers.has(s.id)) {
        this.peers.get(s.id)?.close();
        this.peers.delete(s.id);
      }
      this.render();
    });
    return sel;
  }

  private factionSelect(s: Slot): HTMLSelectElement {
    const sel = document.createElement('select');
    sel.className = 'mp-mini-sel';
    const rolling = this.randomSlots.has(s.id);

    const rnd = document.createElement('option');
    rnd.value = RANDOM_FACTION;
    rnd.textContent = 'Random';
    rnd.selected = rolling;
    sel.appendChild(rnd);

    for (const id of FACTION_IDS) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = FACTIONS[id].name;
      if (!rolling && s.faction === id) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      if (sel.value === RANDOM_FACTION) {
        this.randomSlots.add(s.id);
      } else {
        this.randomSlots.delete(s.id);
        s.faction = sel.value as Slot['faction'];
      }
    });
    return sel;
  }

  private teamSelect(s: Slot): HTMLSelectElement {
    const sel = document.createElement('select');
    sel.className = 'mp-mini-sel';
    for (let t = 1; t <= MAX_PLAYERS; t++) {
      const o = document.createElement('option');
      o.value = String(t);
      o.textContent = `Team ${t}`;
      if (s.team === t) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      s.team = Number(sel.value);
      // Team is the one field that can make a roster illegal (everyone on the
      // same side), so the Start button has to be re-checked here. Without
      // this the status line keeps showing the previous verdict.
      this.refreshStart();
    });
    return sel;
  }

  private refreshStart(): void {
    const waiting = this.pendingInvites();
    const cfg = this.config();
    const problem = validateConfig(cfg);
    const blocked = waiting.length > 0 || problem !== null;
    (this.el.start as HTMLButtonElement).disabled = blocked;
    if (waiting.length > 0) {
      this.say(`Waiting for ${waiting.length} player${waiting.length > 1 ? 's' : ''} to join.`);
    } else if (problem) {
      this.say(problem, true);
    } else {
      this.say('Ready.');
    }
  }

  private say(text: string, bad = false): void {
    this.el.status.textContent = text;
    this.el.status.className = `mp-status${bad ? ' err' : ''}`;
  }

  private config(): MatchConfig {
    return {
      seed: (Math.random() * 0xffffffff) >>> 0,
      mapType: this.settings().mapType,
      localPid: HOST_PID,
      slots: this.slots.map((s) =>
        this.randomSlots.has(s.id) ? { ...s, faction: rollFaction() } : { ...s },
      ),
    };
  }

  /** Generates an offer code for one slot. */
  private async invite(pid: PlayerId): Promise<void> {
    this.el.invite.classList.remove('hidden');
    this.el.inviteWho.textContent = `Slot ${pid} (${PLAYER_COLORS[pid].name})`;
    this.el.offer.value = 'Generating…';
    this.el.answer.value = '';

    const { PeerConnection } = await import('../net/peer');
    const peer = new PeerConnection('host');
    this.connecting = { pid, peer };
    peer.onConnected = () => {
      this.peers.set(pid, peer);
      this.connecting = null;
      this.el.invite.classList.add('hidden');
      this.render();
    };
    try {
      this.el.offer.value = await peer.createOffer();
    } catch (err) {
      this.say(String(err), true);
    }
  }

  private async acceptAnswer(): Promise<void> {
    const code = this.el.answer.value.trim();
    if (!code || !this.connecting) return;
    try {
      await this.connecting.peer.acceptAnswer(code);
      this.say('Connecting…');
    } catch (err) {
      this.say(String(err), true);
    }
  }

  /** Sends the roster to every guest, then starts the host's own match. */
  private start(): void {
    const cfg = this.config();
    const problem = validateConfig(cfg);
    if (problem) {
      this.say(problem, true);
      return;
    }
    const { localPid: _ignored, ...shared } = cfg;
    for (const [pid, peer] of this.peers) {
      const msg: StartMessage = { t: 'start', config: shared, yourPid: pid };
      peer.send(JSON.stringify(msg));
    }
    this.hooks.onHostStart(cfg, this.peers);
  }
}

/**
 * The guest's side: one connection to the host, then wait to be told what
 * match to run. The guest contributes nothing to the roster on purpose.
 */
export class GuestLobby {
  private peer: PeerConnection | null = null;

  constructor(
    private readonly el: {
      offer: HTMLTextAreaElement;
      answer: HTMLTextAreaElement;
      step2: HTMLElement | null;
      copy: HTMLElement | null;
      status: HTMLElement;
    },
    private readonly hooks: LobbyHooks,
  ) {}

  async join(): Promise<void> {
    const offerCode = this.el.offer.value.trim();
    if (!offerCode) return;
    this.say('Processing…');

    const { PeerConnection } = await import('../net/peer');
    const peer = new PeerConnection('guest');
    this.peer = peer;

    peer.onMessage = (data) => this.handle(data);
    peer.onConnected = () => this.say('Connected — waiting for the host to start…');

    try {
      const answer = await peer.acceptOffer(offerCode);
      this.el.answer.value = answer;
      this.el.answer.classList.remove('hidden');
      this.el.copy?.classList.remove('hidden');
      if (this.el.step2) this.el.step2.style.display = '';
      this.say('Answer generated — send it back to the host.');
    } catch (err) {
      this.say(String(err), true);
    }
  }

  private handle(data: string): void {
    let msg: StartMessage;
    try {
      msg = JSON.parse(data) as StartMessage;
    } catch {
      return;
    }
    if (msg.t !== 'start' || !this.peer) return;
    // The host's roster is adopted wholesale; only localPid differs per client.
    const cfg: MatchConfig = { ...msg.config, localPid: msg.yourPid };
    this.hooks.onGuestStart(cfg, this.peer, HOST_PID);
  }

  private say(text: string, bad = false): void {
    this.el.status.textContent = text;
    this.el.status.className = `mp-status${bad ? ' err' : ''}`;
  }
}

export { applyTeamPreset };
