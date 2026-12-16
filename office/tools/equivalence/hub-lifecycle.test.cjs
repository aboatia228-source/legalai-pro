// إثبات حقيقي: hub قديم شغّال على بورت، والدالة بتقفله فعلاً.
const assert = require('assert');
const { spawn } = require('child_process');
const { stopStaleHub } = require('../../electron/hubLifecycle.cjs');

const PORT = 3099;
let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // 1. مفيش hub: بيرجع بهدوء من غير ما يقتل حاجة
  const none = await stopStaleHub(PORT, { timeout: 400 });
  check('nothing listening is not an error', none.stopped === false && none.reason === 'no-hub-answering', none);

  // 2. hub بتاعنا شغّال: بيتقفل فعلاً
  const child = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(), detached: true,
    env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: '/tmp/hubLifecycleData', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let up = false;
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.status === 200) { up = true; break; } } catch {}
    await sleep(250);
  }
  check('a hub is running to be found', up);
  const health = await (await fetch(`http://127.0.0.1:${PORT}/api/health`)).json();
  check('the hub reports its pid', Number(health?.hub?.pid) > 0, health?.hub);

  const stopped = await stopStaleHub(PORT, { timeout: 1500 });
  check('the stale hub is stopped', stopped.stopped === true && stopped.pid === Number(health.hub.pid), stopped);

  let alive = true;
  for (let i = 0; i < 20; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(300) }); } catch { alive = false; break; }
    await sleep(200);
  }
  check('and it really stops answering', alive === false);
  try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})();
