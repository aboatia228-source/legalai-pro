/**
 * إثبات أول تشغيل لنسخة التوزيع، على جهاز نضيف من الصفر:
 *  1) تنصيب جديد: البرنامج بيفتح شاشة الإعداد، والهب مش شغال، ومفيش مكتب اتسجل.
 *  2) الحفظ: مكتب مستقل باسمه، في مجلد بتاعه، على منفذ اختاره هو (3001 لأن 3000 مشغول)،
 *     وبهوية مكتب مولّدة مرة واحدة.
 *  3) إعادة التشغيل: بيفتح نفس المكتب على طول، من غير ما يسأل تاني، وبنفس المنفذ.
 *  4) الإلغاء: مفيش مكتب اتفتح ومفيش أي ملف اتحفظ، والبرنامج بيقفل.
 *
 * ما بيلمسش أي بيانات حقيقية: كل خطوة بتشتغل على APPDATA مؤقت فاضي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'CI fixture only');
assert.ok(process.env.RUNNER_TEMP && process.env.TAURI_EXE, 'RUNNER_TEMP and TAURI_EXE are required');

const EXE = process.env.TAURI_EXE;
const OFFICE_NAME = 'مكتب النيل للمحاماة';
const OUT = process.env.RUNNER_TEMP;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, timeout: 4000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(body) }); }
        catch { resolve({ status: res.statusCode, body: null, raw: body }); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function portListening(port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = value => { socket.destroy(); resolve(value); };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    setTimeout(() => done(false), 1200);
  });
}

function killTree(pid) {
  if (!pid) return;
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

async function connect(debugPort) {
  const base = `http://127.0.0.1:${debugPort}`;
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      const tabs = await fetch(`${base}/json/list`).then(r => r.json());
      if (tabs.some(tab => tab.type === 'page')) return await chromium.connectOverCDP(base);
    } catch {}
    await sleep(200);
  }
  throw new Error(`no window appeared on debug port ${debugPort}`);
}

function officeDirs(appData) {
  const root = path.join(appData, 'LegalAIPro-Offices');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root)
    .filter(name => fs.existsSync(path.join(root, name, '.office_setup.json')))
    .map(name => path.join(root, name));
}

async function launch(appData, debugPort) {
  const app = spawn(EXE, [], {
    env: { ...process.env, APPDATA: appData, LEGALAI_TAURI_DEBUG_PORT: String(debugPort) },
    stdio: 'ignore',
  });
  const browser = await connect(debugPort);
  return { app, browser };
}

async function dumpTargets(debugPort) {
  try {
    const tabs = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(r => r.json());
    console.log('DUMP_TARGETS', JSON.stringify(tabs.map(t => ({ type: t.type, url: t.url, title: t.title }))));
  } catch (error) {
    console.log('DUMP_TARGETS_ERROR', String(error && error.message));
  }
}

function dumpState(browser, appData) {
  const pages = browser.contexts().flatMap(context => context.pages()).map(page => page.url());
  console.log('DUMP_PAGES', JSON.stringify(pages));
  const root = path.join(appData, 'LegalAIPro-Offices');
  const dirs = fs.existsSync(root) ? fs.readdirSync(root) : [];
  for (const name of dirs) {
    const dir = path.join(root, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const log = path.join(dir, 'hub.log');
    if (fs.existsSync(log)) console.log('DUMP_HUBLOG ' + name + ':\n' + fs.readFileSync(log, 'utf8').split('\n').slice(-25).join('\n'));
    const setup = path.join(dir, '.office_setup.json');
    if (fs.existsSync(setup)) console.log('DUMP_SETUP ' + name + ': ' + fs.readFileSync(setup, 'utf8').replace(/\s+/g, ' '));
  }
}

async function findPage(browser, predicate, label, attempts = 100) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    for (const page of browser.contexts().flatMap(context => context.pages())) {
      const matched = await Promise.resolve(predicate(page)).catch(() => false);
      if (matched) return page;
    }
    await sleep(200);
  }
  await dumpTargets(Number(process.env.__PROOF_DEBUG_PORT || 0));
  dumpState(browser, process.env.__PROOF_APPDATA || '');
  const rootLog = path.join(process.env.__PROOF_APPDATA || '', 'LegalAIPro-Offices', 'hub.log');
  if (fs.existsSync(rootLog)) console.log('DUMP_ROOTLOG:\n' + fs.readFileSync(rootLog, 'utf8').split('\n').slice(-15).join('\n'));
  throw new Error(`page not found: ${label}`);
}

const isSetupPage = page => page.getByRole('heading', { name: 'إعداد مكتبك' }).isVisible();

async function main() {
  // ---------- 1) أول تشغيل: شاشة الإعداد قبل أي هب ----------
  const appData = fs.mkdtempSync(path.join(OUT, 'distribution-fresh-'));
  process.env.__PROOF_APPDATA = appData;
  // منفذ 3000 مشغول بمستمع وهمي: المكتب لازم يختار منفذ تاني بنفسه.
  const squatter = net.createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => squatter.once('error', reject).listen(3000, '127.0.0.1', resolve));

  let first;
  try {
    process.env.__PROOF_DEBUG_PORT = '9251';
    first = await launch(appData, 9251);
    const setupPage = await findPage(first.browser, isSetupPage, 'setup window');
    for (const field of ['office-name', 'branch', 'phone', 'address']) {
      assert.equal(await setupPage.locator(`#${field}`).inputValue(), '', `${field} must start empty`);
    }
    assert.equal(officeDirs(appData).length, 0, 'no office may exist before setup');
    assert.ok(!(await portListening(3001)), 'the office hub must not be running before setup');
    await setupPage.screenshot({ path: path.join(OUT, 'distribution-fresh-setup.png') });
    console.log('FRESH_SETUP_SCREEN_OK fields_empty=yes office_count=0 hub_started=no');

    // ---------- 2) الحفظ: مكتب مستقل بمنفذه ومجلده وهويته ----------
    await setupPage.locator('#office-name').fill(OFFICE_NAME);
    await setupPage.locator('#phone').fill('01000000000');
    await setupPage.getByRole('button', { name: 'حفظ وفتح المكتب' }).click();

    const dirs = [];
    for (let attempt = 0; attempt < 100 && dirs.length === 0; attempt++) {
      dirs.push(...officeDirs(appData));
      if (!dirs.length) await sleep(300);
    }
    assert.equal(dirs.length, 1, 'exactly one office folder must be created');
    const officeDir = dirs[0];
    const record = JSON.parse(fs.readFileSync(path.join(officeDir, '.office_setup.json'), 'utf8'));
    assert.equal(record.officeName, OFFICE_NAME);
    assert.equal(record.hubPort, 3001, 'setup must pick a free port, not the busy 3000');
    assert.ok(!fs.existsSync(path.join(appData, 'LegalAIPro-Main')), 'the shared legacy path must stay untouched');

    // أول تشغيل للهب على مخزن جديد بياخد وقت (تحميل الموارد والتهيئة)، فبنستنى
    // أطول من نافذة الإعداد: دقيقة ونص.
    const officePage = await findPage(
      first.browser,
      page => page.url().includes(':3001'),
      'office window on the chosen port',
      500,
    );
    await officePage.waitForLoadState('domcontentloaded').catch(() => {});
    const ping = await getJson(record.hubPort, '/api/mesh/ping');
    assert.equal(ping.status, 200);
    assert.equal(ping.body.office_name, OFFICE_NAME, 'the running office must report the setup name');
    assert.ok(ping.body.office_id && ping.body.office_id.startsWith('office_'), 'the office must have its own identity');
    assert.notEqual(ping.body.office_id, 'legalai_master_office', 'no shared master identity');
    const store = JSON.parse(fs.readFileSync(path.join(officeDir, '.office_sync_db.json'), 'utf8'));
    assert.equal(store.officeId, ping.body.office_id, 'identity on disk must match the one served');
    assert.equal(store.meshConfig.officeName, OFFICE_NAME);
    await officePage.screenshot({ path: path.join(OUT, 'distribution-fresh-office.png') });
    console.log(`FRESH_SETUP_SAVED_OK dir=${path.basename(officeDir)} port=${record.hubPort} identity=${ping.body.office_id} name_from_setup=yes`);

    killTree(first.app.pid);
    first = null;
    await sleep(4000);
  } finally {
    if (first) {
      await first.browser.close().catch(() => {});
      killTree(first.app.pid);
    }
    await new Promise(resolve => squatter.close(resolve));
  }

  // ---------- 3) إعادة التشغيل: نفس المكتب من غير سؤال ----------
  let second;
  try {
    second = await launch(appData, 9252);
    const officePage = await findPage(
      second.browser,
      page => page.url().includes(':3001'),
      'office window after relaunch',
    );
    const pages = second.browser.contexts().flatMap(context => context.pages());
    for (const page of pages) {
      assert.ok(!(await isSetupPage(page).catch(() => false)), 'setup must not be asked again');
    }
    await officePage.screenshot({ path: path.join(OUT, 'distribution-relaunch-office.png') });
    const ping = await getJson(3001, '/api/mesh/ping');
    assert.equal(ping.body.office_name, OFFICE_NAME);
    console.log('FRESH_RELAUNCH_OK setup_asked_again=no port_reused=3001');
  } finally {
    if (second) {
      await second.browser.close().catch(() => {});
      killTree(second.app.pid);
    }
  }

  // ---------- 4) الإلغاء: مفيش مكتب ومفيش ملف ----------
  const cancelAppData = fs.mkdtempSync(path.join(OUT, 'distribution-cancel-'));
  let third;
  try {
    third = await launch(cancelAppData, 9253);
    const setupPage = await findPage(third.browser, isSetupPage, 'setup window for cancel');
    await setupPage.locator('#office-name').fill('مكتب مش هيتفتح');
    await setupPage.getByRole('button', { name: 'إلغاء' }).click();
    await setupPage.getByText(/مفيش مكتب اتفتح/).waitFor({ timeout: 8000 });
    await setupPage.screenshot({ path: path.join(OUT, 'distribution-fresh-cancel.png') });
    for (let attempt = 0; attempt < 60 && third.app.exitCode === null; attempt++) await sleep(500);
    assert.notEqual(third.app.exitCode, null, 'the app must close when setup is cancelled');
    assert.equal(officeDirs(cancelAppData).length, 0, 'cancelled setup must leave no office');
    assert.ok(!fs.existsSync(path.join(cancelAppData, 'LegalAIPro-Offices', 'active-office')), 'no active office pointer');
    console.log('FRESH_CANCEL_OK office_created=no app_exited=yes');
  } finally {
    if (third) {
      await third.browser.close().catch(() => {});
      killTree(third.app.pid);
    }
  }

  console.log('DISTRIBUTION_FIRST_RUN_PROOF_OK');
}

main().then(() => process.exit(0)).catch(error => {
  console.error(error);
  process.exit(1);
});
