import {
  CAMPAIGNS,
  completedMissions,
  isUnlocked,
  missionToConfig,
  resetCampaign,
} from '../sim/campaign';
import { voices } from '../audio/voice';
import type { Mission } from '../sim/campaign';
import { FACTIONS, FACTION_IDS } from '../sim/defs';
import type { MatchConfig } from '../sim/match';
import type { FactionId } from '../sim/types';

export { missionToConfig };

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

export interface CampaignScreenHooks {
  onLaunch(config: MatchConfig): void;
}

/** Faction tabs, the chosen faction's mission list, and the briefing panel. */
export class CampaignScreen {
  private faction: FactionId = FACTION_IDS[0];
  private selected = 0;
  /** Set once the player clicks a mission, so auto-advance stops overriding them. */
  private userPicked = false;
  private readonly tabs: HTMLElement;

  constructor(
    private readonly list: HTMLElement,
    private readonly briefing: HTMLElement,
    resetBtn: HTMLElement | null,
    private readonly hooks: CampaignScreenHooks,
  ) {
    this.tabs = document.createElement('div');
    this.tabs.className = 'campaign-tabs';
    this.tabs.setAttribute('role', 'tablist');
    list.parentElement?.parentElement?.insertBefore(this.tabs, list.parentElement);

    resetBtn?.addEventListener('click', () => {
      resetCampaign();
      this.selected = 0;
      this.userPicked = false;
      this.render();
    });
  }

  /** Switches to a faction's tab (used when returning from one of its missions). */
  openFaction(f: string): void {
    if ((FACTION_IDS as string[]).includes(f)) this.faction = f as FactionId;
  }

  /** Re-reads saved progress and repaints. Call every time the screen opens. */
  render(): void {
    const done = completedMissions();
    const missions = CAMPAIGNS[this.faction];

    // Until the player picks a mission themselves, follow their progress:
    // open on the first one they have not finished. Without this, returning
    // from a win leaves the briefing sitting on the mission just completed.
    if (!this.userPicked) {
      const next = missions.findIndex((m) => !done.has(m.id));
      this.selected = next >= 0 ? next : missions.length - 1;
    }

    this.renderTabs(done);
    // The list and briefing take on the chosen faction's colour.
    this.list.parentElement?.style.setProperty('--mf', FACTIONS[this.faction].primary);

    this.list.innerHTML = '';
    missions.forEach((m, i) => {
      const unlocked = isUnlocked(m, done);
      const complete = done.has(m.id);
      const li = document.createElement('li');
      li.className = [
        'mission',
        unlocked ? '' : 'locked',
        complete ? 'done' : '',
        i === this.selected ? 'current' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const btn = document.createElement('button');
      btn.disabled = !unlocked;
      btn.innerHTML = `
        <span class="m-no">${String(i + 1).padStart(2, '0')}</span>
        <span class="m-body">
          <b>${escapeHtml(m.name)}</b>
          <small>${escapeHtml(m.tagline)}</small>
        </span>
        <span class="m-state">${
          complete
            ? '<i class="m-done" role="img" aria-label="Complete"></i>'
            : unlocked
              ? ''
              : '<i class="m-lock" role="img" aria-label="Locked"></i>'
        }</span>
      `;
      btn.addEventListener('click', () => {
        this.selected = i;
        this.userPicked = true;
        this.render();
      });
      li.append(btn);
      this.list.append(li);
    });

    this.renderBriefing(missions[this.selected], done);
  }

  private renderTabs(done: Set<string>): void {
    this.tabs.innerHTML = '';
    for (const id of FACTION_IDS) {
      const missions = CAMPAIGNS[id];
      const finished = missions.filter((m) => done.has(m.id)).length;
      const tab = document.createElement('button');
      tab.className = `campaign-tab ${id}${id === this.faction ? ' active' : ''}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(id === this.faction));
      tab.innerHTML = `
        <b>${escapeHtml(FACTIONS[id].name)}</b>
        <small>${finished} / ${missions.length} missions</small>
      `;
      tab.addEventListener('click', () => {
        if (this.faction === id) return;
        this.faction = id;
        this.userPicked = false;
        this.render();
      });
      this.tabs.append(tab);
    }
  }

  private renderBriefing(m: Mission | undefined, done: Set<string>): void {
    if (!m) {
      this.briefing.innerHTML = '';
      return;
    }
    const unlocked = isUnlocked(m, done);
    const faction = FACTIONS[m.faction];
    const sides = [
      `Rivals · ${m.enemies.length}`,
      ...(m.allies?.length ? [`Allies · ${m.allies.length}`] : []),
    ];

    // A briefing being read aloud belongs to the mission it came from.
    voices.stop();
    this.briefing.innerHTML = `
      <div class="b-faction ${m.faction}">${escapeHtml(faction.name)}</div>
      <h3>${escapeHtml(m.name)}</h3>
      ${voices.supported ? '<button id="listen" class="listen" aria-pressed="false">Listen to briefing</button>' : ''}
      ${m.briefing.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
      <div class="b-objective">
        <b>Objective</b>
        <span>${escapeHtml(m.objective.text)}</span>
      </div>
      <div class="b-objective">
        <b>${escapeHtml(faction.specialty.name)}</b>
        <span>${escapeHtml(faction.specialty.text)}</span>
      </div>
      <div class="b-meta">
        <span>Map · ${escapeHtml(m.mapType)}</span>
        ${sides.map((s) => `<span>${s}</span>`).join('')}
      </div>
      <button id="launch" class="launch"${unlocked ? '' : ' disabled'}>
        ${unlocked ? 'Launch mission →' : 'Finish the mission before this one'}
      </button>
    `;

    const listen = this.briefing.querySelector<HTMLButtonElement>('#listen');
    if (listen) {
      const set = (on: boolean) => {
        listen.textContent = on ? 'Stop' : 'Listen to briefing';
        listen.setAttribute('aria-pressed', String(on));
      };
      listen.addEventListener('click', () => {
        if (voices.busy) {
          voices.stop();
          set(false);
          return;
        }
        voices.setEnabled(true);
        voices.onTalkEnd = () => set(false);
        voices.read('Narrator', m.briefing);
        set(true);
      });
    }

    this.briefing.querySelector('#launch')?.addEventListener('click', () => {
      if (!unlocked) return;
      voices.stop();
      this.hooks.onLaunch(missionToConfig(m));
    });
  }
}
