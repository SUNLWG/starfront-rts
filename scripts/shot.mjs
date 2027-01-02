// Headless Chrome screenshot helper for checking the game visually.
//
//   node scripts/shot.mjs <url> <out.png> [js-to-run] [waitMs] [width] [height]
//
// Needs the dev server running (npx vite --port 5199 --strictPort). The JS
// runs in the page after load; if it returns a promise the shot waits for it,
// then waits `waitMs` more. Whatever the JS returns is printed as JSON, along
// with any console errors. Set PROFILE=<file.cpuprofile> to record a CPU
// profile while the JS runs. In dev builds `window.__ashfall` is the live Game.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url = 'http://localhost:5199/', out = 'shot.png', js = '', waitMs = '1500', width = '1440', height = '900'] =
  process.argv.slice(2);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'ashfall-shot-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  `--window-size=${width},${height}`, '--hide-scrollbars', '--mute-audio', '--no-first-run',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 80 && !target; i++) {
  await sleep(150);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    target = list.find((t) => t.type === 'page');
  } catch {}
}
if (!target) { console.error('chrome did not start'); chrome.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description ?? 'exception');
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')
    errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: +width, height: +height, deviceScaleFactor: +(process.env.DPR||1), mobile: false });
  // TOUCH=1 emulates a phone's touch screen, so (pointer: coarse) matches.
  if (process.env.TOUCH) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url });
  await sleep(2000);
  if (process.env.PROFILE) {
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 200 });
    await send('Profiler.start');
  }
  if (js) {
    const res = await send('Runtime.evaluate', { expression: `(async () => { ${js} })()`, awaitPromise: true, returnByValue: true, timeout: 600000 });
    if (res.result?.exceptionDetails) errors.push(res.result.exceptionDetails.exception?.description ?? 'eval error');
    else console.log(JSON.stringify(res.result?.result?.value ?? null));
  }
  if (process.env.PROFILE) {
    const prof = await send('Profiler.stop');
    writeFileSync(process.env.PROFILE, JSON.stringify(prof.result.profile));
    console.log('profile', process.env.PROFILE);
  }
  await sleep(+waitMs);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('saved', out);
  if (errors.length) console.log('page errors:', JSON.stringify(errors.slice(0, 10)));
} finally {
  ws.close();
  chrome.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
