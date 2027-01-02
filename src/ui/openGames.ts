/**
 * The Join screen's open-games list and Quick match button.
 *
 * Hosts who tick "Let anyone join" show up here (see server/src/lobby.js).
 * The list refreshes every few seconds while the Join screen is on screen and
 * stops by itself once it is not. Only games this build can play with (same
 * major.minor version) are offered.
 */
import { fetchOpenGames, type OpenGame } from '../net/room';
import { GAME_VERSION, canPlayTogether } from '../version';

const REFRESH_MS = 5000;

/** Oldest first: the host who has waited longest gets the next player. */
export function pickQuickMatch(games: OpenGame[], version = GAME_VERSION): OpenGame | null {
  const ok = games.filter((g) => g.free > 0 && canPlayTogether(g.v, version));
  ok.sort((a, b) => a.since - b.since);
  return ok[0] ?? null;
}

function waited(since: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - since) / 1000));
  if (s < 60) return 'just opened';
  const m = Math.round(s / 60);
  return m < 60 ? `waiting ${m} min` : 'waiting a while';
}

export class OpenGamesList {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private games: OpenGame[] = [];
  private loading = false;

  constructor(
    private readonly el: { root: HTMLElement; list: HTMLElement; quick: HTMLButtonElement; status: HTMLElement | null },
    private readonly join: (code: string) => void,
    /** Quick match found nothing: host an open game instead. */
    private readonly hostInstead?: () => void,
  ) {
    el.quick.addEventListener('click', () => void this.quickMatch());
  }

  /** Starts refreshing (safe to call again). */
  start(): void {
    if (this.timer) return;
    void this.refresh();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private visible(): boolean {
    return this.el.root.isConnected && this.el.root.getClientRects().length > 0;
  }

  private async refresh(): Promise<void> {
    this.timer = null;
    if (!this.visible()) return;
    this.loading = true;
    try {
      this.games = await fetchOpenGames();
      this.draw(null);
    } catch {
      this.games = [];
      this.draw('Could not reach the game list. You can still join by code.');
    } finally {
      this.loading = false;
    }
    if (this.visible()) this.timer = setTimeout(() => void this.refresh(), REFRESH_MS);
  }

  private draw(problem: string | null): void {
    const { list } = this.el;
    list.innerHTML = '';
    const mine = this.games.filter((g) => g.free > 0 && canPlayTogether(g.v, GAME_VERSION));
    if (problem || mine.length === 0) {
      const li = document.createElement('li');
      li.className = 'mp-open-empty';
      li.textContent =
        problem ??
        (this.hostInstead
          ? 'No open games right now. Press Quick match to open one — the next player to press it joins you.'
          : 'No open games right now. Host one and tick “Let anyone join”, or join a friend by code.');
      list.appendChild(li);
      return;
    }
    const now = Date.now();
    for (const g of mine.sort((a, b) => a.since - b.since).slice(0, 8)) {
      const li = document.createElement('li');
      const text = document.createElement('span');
      const who = document.createElement('b');
      who.textContent = g.name || 'Open game';
      const meta = document.createElement('small');
      meta.textContent = `${g.map} · ${g.free} seat${g.free === 1 ? '' : 's'} free · ${waited(g.since, now)}`;
      text.append(who, meta);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mp-mini';
      btn.textContent = 'Join';
      btn.addEventListener('click', () => this.go(g.code));
      li.append(text, btn);
      list.appendChild(li);
    }
  }

  private go(code: string): void {
    // Keep refreshing: if that game filled up meanwhile, the list is ready
    // for another pick. It stops by itself once the match starts.
    this.join(code);
  }

  private async quickMatch(): Promise<void> {
    const { quick, status } = this.el;
    quick.disabled = true;
    try {
      let pick = pickQuickMatch(this.games);
      if (!pick || this.loading) {
        // Look again right now: the list may be a few seconds old.
        try {
          this.games = await fetchOpenGames();
          this.draw(null);
        } catch {
          this.games = [];
        }
        pick = pickQuickMatch(this.games);
      }
      if (pick) {
        this.go(pick.code);
      } else if (this.hostInstead) {
        this.stop();
        this.hostInstead();
      } else if (status) {
        status.textContent = 'No open games right now. Host one and tick “Let anyone join” — others will find it here.';
        status.className = 'mp-status';
      }
    } finally {
      quick.disabled = false;
    }
  }
}
