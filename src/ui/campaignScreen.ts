import {
  CAMPAIGN,
  completedMissions,
  isUnlocked,
  resetCampaign,
} from '../sim/campaign';
import type { Mission } from '../sim/campaign';
import { FACTIONS } from '../sim/defs';
import type { MatchConfig, Slot } from '../sim/match';
import { defaultSlotName, defaultSlots } from '../sim/match';
import type { PlayerId } from '../sim/types';

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

/**
 * Turns a mission into a playable roster.
 *
 * The player is always slot 1 so the rest of the game — camera, HUD, fog —
 * needs no special case for campaign play. Enemies take the slots after, each
 * on its own team, which is what makes a two-rival mission a genuine
 * three-way rather than the player against a coalition.
 */
export function missionToConfig(m: Mission): MatchConfig {
  const slots: Slot[] = defaultSlots().map((s) => ({ ...s, kind: 'closed' as const }));
  slots[0] = {
    ...slots[0],
    kind: 'human',
    faction: m.faction,
    team: 1,
    name: 'You',
  };
  m.enemies.forEach((e, i) => {
    const id = (i + 2) as PlayerId;
    slots[i + 1] = {
      ...slots[i + 1],
      id,
      kind: 'ai',
      faction: e.faction,
      team: i + 2,
      aiDifficulty: e.difficulty,
      name: defaultSlotName(id, 'ai', e.difficulty),
    };
  });

  return {
    seed: m.seed,
    mapType: m.mapType,
    localPid: 1,
    slots,
    missionId: m.id,
  };
}

export interface CampaignScreenHooks {
  onLaunch(config: MatchConfig): void;
}

/** The mission list and briefing panel. */
export class CampaignScreen {
  private selected = 0;
  /** Set once the player clicks a mission, so auto-advance stops overriding them. */
  private userPicked = false;

  constructor(
    private readonly list: HTMLElement,
    private readonly briefing: HTMLElement,
    resetBtn: HTMLElement | null,
    private readonly hooks: CampaignScreenHooks,
  ) {
    resetBtn?.addEventListener('click', () => {
      resetCampaign();
      this.selected = 0;
      this.userPicked = false;
      this.render();
    });
  }

  /** Re-reads saved progress and repaints. Call every time the screen opens. */
  render(): void {
    const done = completedMissions();

    // Until the player picks a mission themselves, follow their progress:
    // open on the first one they have not finished. Without this, returning
    // from a win leaves the briefing sitting on the mission just completed.
    if (!this.userPicked) {
      const next = CAMPAIGN.findIndex((m) => !done.has(m.id));
      this.selected = next >= 0 ? next : CAMPAIGN.length - 1;
    }

    this.list.innerHTML = '';
    CAMPAIGN.forEach((m, i) => {
      const unlocked = isUnlocked(i, done);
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
        <span class="m-state">${complete ? '✓' : unlocked ? '' : '🔒'}</span>
      `;
      btn.addEventListener('click', () => {
        this.selected = i;
        this.userPicked = true;
        this.render();
      });
      li.append(btn);
      this.list.append(li);
    });

    this.renderBriefing(done);
  }

  private renderBriefing(done: Set<string>): void {
    const m = CAMPAIGN[this.selected];
    if (!m) return;
    const unlocked = isUnlocked(this.selected, done);
    const faction = FACTIONS[m.faction];

    this.briefing.innerHTML = `
      <div class="b-faction ${m.faction}">${escapeHtml(faction.name)}</div>
      <h3>${escapeHtml(m.name)}</h3>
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
        <span>Rivals · ${m.enemies.length}</span>
      </div>
      <button id="launch" class="launch"${unlocked ? '' : ' disabled'}>
        ${unlocked ? 'Launch mission →' : 'Finish the mission before this one'}
      </button>
    `;

    this.briefing.querySelector('#launch')?.addEventListener('click', () => {
      if (!unlocked) return;
      this.hooks.onLaunch(missionToConfig(m));
    });
  }
}
