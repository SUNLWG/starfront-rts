import { AccountFailure, NAME_RULE, account, explain, localStats } from '../net/account';
import { completedMissions } from '../sim/campaign';

/**
 * The account panel on the main menu: sign in, create an account, reset a
 * forgotten password with the recovery code, and (signed in) see your stats,
 * sign out or delete the account.
 */
type Mode = 'login' | 'register' | 'reset';

export function bootAccount(): void {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
  const chip = $('btn-account');
  const panel = $('acct-panel');
  const form = $<HTMLFormElement>('acct-form');
  const nameIn = $<HTMLInputElement>('acct-name');
  const passIn = $<HTMLInputElement>('acct-pass');
  const pass2In = $<HTMLInputElement>('acct-pass2');
  const codeIn = $<HTMLInputElement>('acct-code');
  const go = $<HTMLButtonElement>('acct-go');
  const status = $('acct-status');
  const recovery = $('acct-recovery');
  const home = $('acct-home');
  if (!chip || !panel || !form || !nameIn || !passIn || !pass2In || !codeIn || !go || !status || !recovery || !home) return;

  let mode: Mode = 'login';
  let busy = false;

  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.className = `mp-status${bad ? ' err' : ''}`;
  };

  const setMode = (m: Mode) => {
    mode = m;
    for (const b of form.querySelectorAll<HTMLButtonElement>('.acct-tabs button')) {
      b.classList.toggle('on', b.dataset.mode === m);
    }
    $('acct-code-row')?.classList.toggle('hidden', m !== 'reset');
    $('acct-pass2-row')?.classList.toggle('hidden', m === 'login');
    const passLabel = $('acct-pass-label');
    if (passLabel) passLabel.textContent = m === 'reset' ? 'New password' : 'Password';
    passIn.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    go.textContent = m === 'login' ? 'Sign in' : m === 'register' ? 'Create account' : 'Set new password';
    const hint = $('acct-hint');
    if (hint) {
      hint.textContent =
        m === 'login'
          ? 'Sign in to keep your campaign progress and stats on every device. No email needed.'
          : m === 'register'
            ? 'Pick a username (3–16 letters, numbers or _) and a password of at least 6 characters. Your progress on this device comes with you.'
            : 'Type your username, the recovery code you saved when you made the account, and a new password.';
    }
    say('');
  };

  const showStats = () => {
    const s = localStats();
    const done = completedMissions().size;
    const rows: Array<[string, number]> = [
      ['Matches', s.games],
      ['Wins', s.wins],
      ['Losses', s.losses],
      ['Online wins', s.onlineWins],
      ['Missions', done],
    ];
    const dl = $('acct-stats');
    if (dl) dl.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const sync = $('acct-sync');
    if (sync) {
      const st = account.syncState;
      sync.textContent =
        st === 'saving' ? 'Saving…' : st === 'saved' ? 'Saved to your account ✓' : st === 'offline' ? 'Not saved yet — will retry when the server can be reached.' : '';
      sync.className = `mp-status${st === 'offline' ? ' err' : ''}`;
    }
  };

  const render = () => {
    const name = account.name;
    chip.textContent = name ? `👤 ${name}` : 'Sign in';
    chip.classList.toggle('in', !!name);
    const showingCode = !recovery.classList.contains('hidden');
    form.classList.toggle('hidden', !!name || showingCode);
    home.classList.toggle('hidden', !name || showingCode);
    const me = $('acct-me');
    if (me) me.textContent = name ?? '';
    if (name) showStats();
    else {
      const sync = $('acct-sync');
      if (sync) sync.textContent = '';
    }
  };

  const open = () => {
    panel.classList.remove('hidden');
    render();
    if (!account.signedIn) nameIn.focus();
    else void account.sync();
  };
  const close = () => {
    panel.classList.add('hidden');
    passIn.value = '';
    pass2In.value = '';
    codeIn.value = '';
  };

  const showCode = (code: string) => {
    const box = $('acct-recovery-code');
    if (box) box.textContent = code;
    recovery.classList.remove('hidden');
    render();
  };

  chip.addEventListener('click', open);
  $('acct-close')?.addEventListener('click', close);
  panel.addEventListener('click', (e) => {
    if (e.target === panel) close();
  });
  for (const b of form.querySelectorAll<HTMLButtonElement>('.acct-tabs button')) {
    b.addEventListener('click', () => setMode(b.dataset.mode as Mode));
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const name = nameIn.value.trim();
    const pass = passIn.value;
    if (!NAME_RULE.test(name)) return say('Usernames are 3 to 16 letters, numbers or _.', true);
    if (mode !== 'login' && pass.length < 6) return say('Use a password of at least 6 characters.', true);
    if (mode === 'login' && !pass) return say('Type your password.', true);
    if (mode !== 'login' && pass !== pass2In.value) return say('The two passwords are not the same.', true);
    if (mode === 'reset' && codeIn.value.replace(/[^A-Za-z0-9]/g, '').length !== 15) {
      return say('The recovery code has 15 letters and numbers, like ABCDE-FGHJK-MNPQR.', true);
    }
    busy = true;
    go.disabled = true;
    say(mode === 'register' ? 'Creating your account…' : 'Signing in…');
    const job =
      mode === 'login'
        ? account.login(name, pass).then(() => null)
        : mode === 'register'
          ? account.register(name, pass)
          : account.reset(name, codeIn.value, pass);
    job
      .then((code) => {
        passIn.value = '';
        pass2In.value = '';
        codeIn.value = '';
        say('');
        if (code) showCode(code);
        else render();
      })
      .catch((err) => say(err instanceof AccountFailure ? explain(err.reason) : explain('server'), true))
      .finally(() => {
        busy = false;
        go.disabled = false;
      });
  });

  $('acct-recovery-copy')?.addEventListener('click', () => {
    const code = $('acct-recovery-code')?.textContent ?? '';
    const btn = $('acct-recovery-copy');
    void navigator.clipboard?.writeText(code).then(() => {
      if (btn) btn.textContent = 'Copied ✓';
    });
  });
  $('acct-recovery-ok')?.addEventListener('click', () => {
    recovery.classList.add('hidden');
    render();
  });

  $('acct-logout')?.addEventListener('click', () => {
    // The panel resets at once; telling the server can finish in the
    // background, so signing straight back in is never clobbered by it.
    setMode('login');
    void account.logout();
    render();
  });
  $('acct-delete')?.addEventListener('click', () => {
    const name = account.name;
    if (!name) return;
    const typed = prompt(`This deletes the account "${name}" from the server for good. Your progress stays on this device.\n\nType the username to confirm:`);
    if (typed === null || typed.trim().toLowerCase() !== name.toLowerCase()) return;
    account
      .deleteAccount()
      .then(() => {
        setMode('login');
        render();
        say('Account deleted.');
      })
      .catch((err) => {
        const sync = $('acct-sync');
        if (sync) {
          sync.textContent = err instanceof AccountFailure ? explain(err.reason) : explain('server');
          sync.className = 'mp-status err';
        }
      });
  });

  account.onChange(render);
  setMode('login');
  render();
  // Pick up anything earned on another device since the last visit.
  if (account.signedIn) void account.sync();
}
