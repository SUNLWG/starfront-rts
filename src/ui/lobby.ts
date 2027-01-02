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
import { RoomError, RoomLink, inviteLink, makeRoomCode, type OpenGameInfo } from '../net/room';
import { GAME_VERSION, canPlayTogether } from '../version';
import { NAME_RULE, account } from '../net/account';

/** A name from the wire, if it is a valid account name. */
function cleanName(n: unknown): string | null {
  return typeof n === 'string' && NAME_RULE.test(n) ? n : null;
}

/**
 * The handshake as it travels through the room relay. `v` is the sender's
 * game version: different versions would simulate differently, so they are
 * turned away before they connect.
 */
type RoomData =
  | { k: 'offer'; code: string; v?: string }
  | { k: 'answer'; code: string; v?: string; name?: string }
  | { k: 'full' }
  | { k: 'version'; v: string };

function isRoomData(d: unknown): d is RoomData {
  const k = (d as RoomData | null)?.k;
  if (k === 'version') return typeof (d as { v?: unknown }).v === 'string';
  return k === 'full' || ((k === 'offer' || k === 'answer') && typeof (d as { code?: unknown }).code === 'string');
}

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
  /** The room-code relay, while the lobby is open. */
  private room: RoomLink | null = null;
  /** Guests met through the room, by relay id, until their channel opens. */
  private arriving = new Map<string, { pid: PlayerId; peer: PeerConnection; was: Slot }>();
  /** Room guests by relay id once connected, so a lobby leaver frees the slot. */
  private arrived = new Map<PlayerId, Slot>();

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
      roomCode: HTMLElement | null;
      roomNote: HTMLElement | null;
      roomCopy: HTMLElement | null;
      roomShare: HTMLElement | null;
      /** "Let anyone join": lists the room for Quick match. */
      listPublic?: HTMLInputElement | null;
      mapLabel?: (map: MapType) => string;
    },
    private readonly hooks: LobbyHooks,
    private readonly settings: () => { mapType: MapType; diff: AiDifficulty },
  ) {
    // Slot 1 is always the host.
    this.slots[0] = {
      ...this.slots[0],
      kind: 'human',
      name: account.name ?? `You (${PLAYER_COLORS[HOST_PID].name})`,
    };
    this.render();
    el.connect.addEventListener('click', () => void this.acceptAnswer());
    el.start.addEventListener('click', () => this.start());
    void this.openRoom();
    el.listPublic?.addEventListener('change', () => this.publish());
    // The map is picked outside the lobby, so look again now and then.
    this.publishTimer = setInterval(() => this.publish(), 4000);
  }

  private publishTimer: ReturnType<typeof setInterval> | null = null;
  /** What the board shows now, as sent; '' when not listed. */
  private lastListed = '';

  /**
   * Lists this lobby for Quick match (ticks "Let anyone join"), e.g. when
   * Quick match found nothing and hosts a game instead.
   */
  listPublicly(note?: string): void {
    const box = this.el.listPublic;
    if (box) box.checked = true;
    if (note) {
      this.quickNote = note;
      if (this.room && this.el.roomNote) this.el.roomNote.textContent = note;
    }
    this.publish();
  }

  /** Shown under the room code instead of the usual line, once the room opens. */
  private quickNote: string | null = null;
  private titleFlash: ReturnType<typeof setInterval> | null = null;
  private titleBase = '';

  /** A player connected: make sure a host waiting in another tab notices. */
  private someoneArrived(): void {
    if (typeof document === 'undefined' || !document.hidden || this.titleFlash) return;
    const base = document.title;
    this.titleBase = base;
    let on = false;
    this.titleFlash = setInterval(() => {
      on = !on;
      document.title = on ? '▶ Player joined!' : base;
    }, 900);
    const stop = (): void => {
      if (document.hidden) return;
      if (this.titleFlash) clearInterval(this.titleFlash);
      this.titleFlash = null;
      document.title = base;
      document.removeEventListener('visibilitychange', stop);
    };
    document.addEventListener('visibilitychange', stop);
  }

  /** Seats a stranger could still take (the same ones greet() would give). */
  private freeSeats(): number {
    const reserved = new Set([...this.arriving.values()].map((a) => a.pid));
    return this.slots.filter((s) => s.id !== HOST_PID && !this.peers.has(s.id) && !reserved.has(s.id)).length;
  }

  /** Puts the room on the open-games board, keeps it current, or takes it off. */
  private publish(): void {
    const room = this.room;
    const box = this.el.listPublic;
    if (!room || !box || this.started) return;
    let info: OpenGameInfo | null = null;
    const free = this.freeSeats();
    if (box.checked && free > 0) {
      const map = this.settings().mapType;
      info = { name: account.name ?? '', free, map: this.el.mapLabel?.(map) ?? map, v: GAME_VERSION };
    }
    const key = info ? JSON.stringify(info) : '';
    if (key === this.lastListed) return;
    this.lastListed = key;
    room.announce(info);
  }

  // -- room codes ------------------------------------------------------------

  private async openRoom(): Promise<void> {
    const { roomCode, roomNote, roomCopy, roomShare } = this.el;
    if (roomCode) roomCode.textContent = '· · · · ·';
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeRoomCode();
      try {
        this.room = await RoomLink.open(code, 'host');
      } catch (err) {
        if (err instanceof RoomError && err.reason === 'taken') continue;
        break;
      }
      if (roomCode) roomCode.textContent = code;
      if (roomNote) {
        roomNote.textContent =
          this.quickNote ?? 'Friends pick Join a game and type this code, or open your invite link.';
      }
      const link = inviteLink(code);
      roomCopy?.classList.remove('hidden');
      roomCopy?.addEventListener('click', () => {
        void navigator.clipboard?.writeText(link).then(
          () => (roomCopy.textContent = 'Link copied ✓'),
          () => (roomCopy.textContent = link),
        );
      });
      if (roomShare && typeof navigator.share === 'function') {
        roomShare.classList.remove('hidden');
        roomShare.addEventListener('click', () => {
          void navigator.share({ title: 'Ashfall', text: `Join my Ashfall game — room ${code}`, url: link }).catch(() => {});
        });
      }
      this.room.onJoined = (id) => void this.greet(id);
      this.room.onLeft = (id) => this.forget(id);
      this.room.onMessage = (data, from) => void this.fromRoom(data, from);
      if (this.el.listPublic) this.el.listPublic.disabled = false;
      this.publish();
      this.room.onClosed = () => {
        this.room = null;
        this.lastListed = '';
        if (this.el.listPublic) this.el.listPublic.disabled = true;
        if (roomNote) roomNote.textContent = 'Lost the room server. Players already in stay in; invite others with the Invite buttons.';
      };
      return;
    }
    if (roomCode) roomCode.textContent = '—';
    if (roomNote) {
      roomNote.textContent =
        'Room codes are unavailable on this network right now. Set a slot to Human and use its Invite button to swap codes by hand.';
    }
  }

  /**
   * A guest arrived through the room: give them a seat and start the
   * handshake. Seats fill in order: an empty Human slot first, then an AI
   * slot, then a closed one, so the host never has to prepare anything.
   */
  private async greet(id: string): Promise<void> {
    const reserved = new Set([...this.arriving.values()].map((a) => a.pid));
    const free = (s: Slot) => s.id !== HOST_PID && !this.peers.has(s.id) && !reserved.has(s.id);
    const seat =
      this.slots.find((s) => free(s) && s.kind === 'human') ??
      this.slots.find((s) => free(s) && s.kind === 'ai') ??
      this.slots.find((s) => free(s) && s.kind === 'closed');
    if (!seat) {
      this.room?.send({ k: 'full' }, id);
      return;
    }
    const was = { ...seat };
    seat.kind = 'human';
    seat.name = `Player ${seat.id}`;
    const { PeerConnection } = await import('../net/peer');
    const peer = new PeerConnection('host');
    this.arriving.set(id, { pid: seat.id, peer, was });
    this.render();
    peer.onConnected = () => {
      this.arriving.delete(id);
      this.peers.set(seat.id, peer);
      this.arrived.set(seat.id, was);
      this.render();
      this.someoneArrived();
    };
    // Someone who leaves before the match starts gives their seat back.
    peer.onDisconnected = () => this.vacate(seat.id);
    try {
      const code = await peer.createOffer();
      this.room?.send({ k: 'offer', code, v: GAME_VERSION }, id);
    } catch (err) {
      this.forget(id);
      this.say(String(err), true);
    }
  }

  private async fromRoom(data: unknown, from?: string): Promise<void> {
    if (!from || !isRoomData(data)) return;
    const a = this.arriving.get(from);
    if (!a) return;
    // A guest on another version refused our offer and said which it has.
    if (data.k === 'version') {
      this.forget(from);
      this.say(`A player tried to join with version ${data.v} (you have ${GAME_VERSION}). You both need to refresh the page.`, true);
      return;
    }
    if (data.k !== 'answer') return;
    // A signed-in guest is shown by their account name.
    const guestName = cleanName(data.name);
    const seat = this.slots.find((s) => s.id === a.pid);
    if (guestName && seat) {
      seat.name = guestName;
      this.render();
    }
    try {
      await a.peer.acceptAnswer(data.code);
    } catch {
      this.forget(from);
    }
  }

  /** A room guest left before their connection finished. */
  private forget(id: string): void {
    const a = this.arriving.get(id);
    if (!a) return;
    this.arriving.delete(id);
    a.peer.close();
    this.restore(a.pid, a.was);
  }

  /** A connected guest dropped while still in the lobby. */
  private vacate(pid: PlayerId): void {
    if (this.started || !this.peers.has(pid)) return;
    this.peers.delete(pid);
    const was = this.arrived.get(pid);
    this.arrived.delete(pid);
    if (was) this.restore(pid, was);
    else this.render();
  }

  private restore(pid: PlayerId, was: Slot): void {
    const s = this.slots.find((x) => x.id === pid);
    if (s) {
      s.kind = was.kind;
      s.name = was.name;
    }
    this.render();
  }

  private started = false;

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
      label.textContent =
        s.id === HOST_PID
          ? account.name ?? 'You'
          : s.kind === 'human' && cleanName(s.name)
            ? s.name
            : `Slot ${s.id}`;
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
          const joining = [...this.arriving.values()].some((a) => a.pid === s.id);
          tag.className = `mp-tag ${joined ? 'ok' : ''}`;
          tag.textContent = joined ? 'connected' : joining ? 'joining…' : 'not connected';
          row.appendChild(tag);

          if (!joined && !joining) {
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
    this.publish();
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
        this.arrived.delete(s.id);
      }
      for (const [id, a] of this.arriving) {
        if (a.pid === s.id && kind !== 'human') {
          a.peer.close();
          this.arriving.delete(id);
        }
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
    } else if (this.peers.size > 0) {
      const n = this.peers.size;
      this.say(`${n} player${n === 1 ? '' : 's'} joined — press Start match when you're ready.`);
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
    this.started = true;
    if (this.titleFlash) {
      clearInterval(this.titleFlash);
      this.titleFlash = null;
      document.title = this.titleBase;
    }
    if (this.publishTimer) clearInterval(this.publishTimer);
    this.publishTimer = null;
    // No one else can join once the match is under way.
    this.room?.close();
    this.room = null;
    for (const a of this.arriving.values()) a.peer.close();
    this.arriving.clear();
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
  private room: RoomLink | null = null;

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

  /** Drops any half-made connection (the player went to host instead). */
  leave(): void {
    this.room?.close();
    this.room = null;
    this.peer?.close();
    this.peer = null;
    this.say('');
  }

  /** Joins by room code: the relay carries the handshake, nothing to copy. */
  async joinRoom(code: string): Promise<void> {
    this.room?.close();
    this.peer?.close();
    this.say(`Looking for room ${code}…`);
    let room: RoomLink;
    try {
      room = await RoomLink.open(code, 'guest');
    } catch (err) {
      const why = err instanceof RoomError ? err.reason : 'unreachable';
      this.say(
        why === 'nohost'
          ? `No game is open under ${code}. Check the code with the host.`
          : why === 'full'
            ? 'That game is full.'
            : 'Could not reach the room server. Ask the host for a long code instead (below).',
        true,
      );
      return;
    }
    this.room = room;
    this.say('Found it — connecting to the host…');
    room.onClosed = () => {
      this.room = null;
      if (!this.peer || this.peer.state !== 'connected') this.say('The host closed the game.', true);
    };
    room.onMessage = async (data) => {
      if (!isRoomData(data)) return;
      if (data.k === 'full') {
        this.say('That game is full.', true);
        room.close();
        return;
      }
      if (data.k !== 'offer') return;
      if (!canPlayTogether(data.v, GAME_VERSION)) {
        room.send({ k: 'version', v: GAME_VERSION });
        this.say(
          `The host has ${data.v ? 'version ' + data.v : 'an older version'} and you have ${GAME_VERSION}. Both of you: refresh the page (or close and reopen it), then try again.`,
          true,
        );
        room.close();
        return;
      }
      const { PeerConnection } = await import('../net/peer');
      const peer = new PeerConnection('guest');
      this.peer = peer;
      peer.onMessage = (d) => this.handle(d);
      peer.onConnected = () => this.say('Connected! Waiting for the host to start…');
      peer.onDisconnected = () => this.say('Lost the connection to the host.', true);
      try {
        const answer = await peer.acceptOffer(data.code);
        room.send({ k: 'answer', code: answer, v: GAME_VERSION, ...(account.name ? { name: account.name } : {}) });
      } catch (err) {
        this.say(String(err), true);
      }
    };
  }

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
    this.room?.close();
    this.room = null;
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
