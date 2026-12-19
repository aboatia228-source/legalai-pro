import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'CI fixture only');
assert.ok(process.env.RUNNER_TEMP && process.env.TAURI_EXE);
for (const [i, reason] of ['port', 'legacy'].entries()) {
  const appData = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-guard-'));
  const root = path.join(appData, 'LegalAIPro-Main');
  fs.mkdirSync(root);
  const target = path.join(root, '.office_sync_db.json');
  const before = '{"clients":[{"id":"synthetic-original"}]}';
  fs.writeFileSync(target, before, 'utf8');
  let listener, browser, app;
  try {
    if (reason === 'port') {
      listener = net.createServer(socket => socket.destroy());
      await new Promise((resolve, reject) => listener.once('error', reject).listen(3000, '127.0.0.1', resolve));
    } else {
      const legacy = path.join(root, 'LegalAIPro_MasterStorage');
      fs.mkdirSync(legacy);
      fs.writeFileSync(path.join(legacy, 'legal_office_database.json'), 'synthetic fixture; must stay untouched');
    }
    const debugPort = String(9232 + i);
    app = spawn(process.env.TAURI_EXE, [], { env: { ...process.env, APPDATA: appData, LEGALAI_TAURI_DEBUG_PORT: debugPort }, stdio: 'ignore' });
    const base = `http://127.0.0.1:${debugPort}`;
    for (let attempt = 0; attempt < 160 && !browser; attempt++) {
      try {
        const tabs = await fetch(`${base}/json/list`).then(r => r.json());
        if (tabs.some(t => t.type === 'page')) browser = await chromium.connectOverCDP(base);
      } catch {}
      if (!browser) await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(browser, 'startup window did not appear');
    const page = browser.contexts()[0].pages()[0];
    await page.getByText(reason === 'port' ? /منفذ المكتب مشغول/ : /لقت قاعدة بيانات قديمة/).waitFor({ timeout: 8000 });
    assert.equal(fs.readFileSync(target, 'utf8'), before);
    const log = fs.readFileSync(path.join(root, 'hub.log'), 'utf8');
    assert.ok(log.includes('startup blocked:'));
    assert.ok(!log.includes('starting hub from'));
    await page.screenshot({ path: path.join(process.env.RUNNER_TEMP, `tauri-startup-blocked-${reason}.png`) });
    console.log(`TAURI_STARTUP_GUARD_OK reason=${reason} store_unchanged=yes hub_not_started=yes`);
  } finally {
    await browser?.close().catch(() => {});
    if (app?.pid) { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }
    if (listener) await new Promise(resolve => listener.close(resolve));
  }
}
