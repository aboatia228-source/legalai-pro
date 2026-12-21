#!/usr/bin/env node
/**
 * اختبار سلوك محرك الذكاء المحلي على الكود الحالي (خط الأساس قبل أي استخراج).
 *
 * بيشتغل على الملفين زي ما هما: electron/aiRuntime.cjs (المضيف) و
 * electron/aiRuntimeCli.cjs (الـCLI)، في صندوق vm معزول بـrequire مزيّف.
 * مفيش تنزيل موديل حقيقي، مفيش شبكة، مفيش لمس بيانات المستخدم، مفيش خدمة إنتاج.
 *
 * التشغيل من office/:  node scripts/tests/aiRuntimeCore.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const OFFICE = process.cwd();
const HOST_FILE = path.join(OFFICE, 'electron', 'aiRuntime.cjs');
const CLI_FILE = path.join(OFFICE, 'electron', 'aiRuntimeCli.cjs');
const realRequire = createRequire(import.meta.url);
const { MODEL, SETTINGS } = realRequire(path.join(OFFICE, 'electron', 'aiModel.cjs'));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'airuntime-test-'));
let failures = 0;
let checks = 0;
const log = [];
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failures += 1;
  log.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
const eq = (a, b) => String(a) === String(b);
const withTimeout = (p, ms = 4000) => Promise.race([p, new Promise((r) => setTimeout(() => r('TIMEOUT'), ms))]);

// ── أدوات الصندوق ───────────────────────────────────────────────────────────
const fakeHttp = (handler) => ({
  get(options, cb) {
    const req = { on() {}, destroy() {} };
    handler(options, cb, req);
    return req;
  },
});
const statusResponse = (code, body = '{"status":"ok"}') => (options, cb) => {
  const listeners = {};
  const res = {
    statusCode: code,
    resume: () => {},
    on: (ev, fn) => { listeners[ev] = fn; },
  };
  cb(res);
  if (listeners.data) listeners.data(body);
  if (listeners.end) listeners.end();
};
const okResponse = (body) => statusResponse(200, body);
const badResponse = (code) => statusResponse(code);
const errorResponse = () => (options, cb, req) => {
  setImmediate(() => req.on && req._err ? req._err() : null);
};

const makeSpawn = () => {
  const calls = [];
  const children = [];
  const spawn = (exe, args, opts) => {
    calls.push({ exe, args, opts });
    const listeners = {};
    const child = {
      stdout: { on: (ev, fn) => { listeners['out:' + ev] = fn; } },
      stderr: { on: (ev, fn) => { listeners['err:' + ev] = fn; } },
      on: (ev, fn) => { listeners[ev] = fn; },
      emit: (ev, arg) => listeners[ev] && listeners[ev](arg),
    };
    children.push(child);
    return child;
  };
  return { spawn, calls, children };
};

const loadModule = (file, { electronApp, spawn, http, downloadFile, sha256File, env, resourcesPath, appPath, statfs, timers }) => {
  const src = fs.readFileSync(file, 'utf8') + '\nmodule.exports.__t = { dataDir, runtimeRoot, modelPath, statePath, writeState, serverDir, probeHealth, waitHealth, ensureModel, spawnServer };\n';
  const fsStub = Object.assign({}, fs);
  if (statfs) fsStub.statfsSync = statfs;
  const fakeRequire = (id) => {
    if (id === 'fs') return fsStub;
    if (id === 'path') return path;
    if (id === 'os') return os;
    if (id === 'crypto') return crypto;
    if (id === 'http') return http;
    if (id === 'https') return { get: http.get };
    if (id === 'child_process') return { spawn: spawn || (() => { throw new Error('spawn not stubbed'); }) };
    if (id === 'electron') return { app: electronApp || { getPath: () => path.join(TMP, 'userData'), getAppPath: () => appPath || TMP } };
    if (id === './aiDownload.cjs') return { downloadFile: downloadFile || (async () => { throw new Error('download not stubbed'); }) };
    if (id === './fileDigest.cjs') return { sha256File: sha256File || (async () => MODEL.sha256) };
    if (id === './aiModel.cjs') return { MODEL, SETTINGS };
    return realRequire(id);
  };
  const sandbox = {
    module: { exports: {} },
    exports: {},
    require: fakeRequire,
    __filename: file,
    __dirname: path.dirname(file),
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Buffer,
    URL,
    setTimeout: (timers && timers.setTimeout) || setTimeout,
    clearTimeout: (timers && timers.clearTimeout) || clearTimeout,
    setImmediate,
    process: {
      env: env || {},
      cwd: () => OFFICE,
      resourcesPath: resourcesPath,
      platform: process.platform,
      exitCode: 0,
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(`(function(require, module, exports, __filename, __dirname){${src}\n})`, sandbox)(fakeRequire, sandbox.module, sandbox.module.exports, file, path.dirname(file));
  return { api: sandbox.module.exports.__t, sandbox };
};

// ── ١) المسارات ─────────────────────────────────────────────────────────────
const userData = path.join(TMP, 'userData');
const hostApp = { getPath: () => userData, getAppPath: () => TMP };
const host = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn, resourcesPath: path.join(TMP, 'res') }).api;
check('١ host dataDir = app.getPath(userData)', eq(host.dataDir(), userData), host.dataDir());
check('٢ host runtimeRoot = <dataDir>/ai', eq(host.runtimeRoot(), path.join(userData, 'ai')), host.runtimeRoot());
check('٣ host modelPath = <runtimeRoot>/models/<MODEL.fileName>', eq(host.modelPath(), path.join(userData, 'ai', 'models', MODEL.fileName)), host.modelPath());
check('٤ host statePath = <dataDir>/ai-runtime-state.json', eq(host.statePath(), path.join(userData, 'ai-runtime-state.json')), host.statePath());

const hostNoApp = loadModule(HOST_FILE, {
  electronApp: { getPath: () => { throw new Error('no electron'); }, getAppPath: () => TMP },
  http: fakeHttp(okResponse()),
}).api;
check('٥ host dataDir بيرجع cwd لو app.getPath رمى', eq(hostNoApp.dataDir(), OFFICE), hostNoApp.dataDir());

const cliEnv = path.join(TMP, 'cli-data');
const cli = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn }).api;
check('٦ CLI dataDir بيحترم LEGALAI_DATA_DIR', eq(cli.dataDir(), cliEnv), cli.dataDir());
check('٧ CLI runtimeRoot/modelPath/statePath بنفس صيغة المضيف',
  eq(cli.runtimeRoot(), path.join(cliEnv, 'ai')) && eq(cli.modelPath(), path.join(cliEnv, 'ai', 'models', MODEL.fileName)) && eq(cli.statePath(), path.join(cliEnv, 'ai-runtime-state.json')),
  `${cli.runtimeRoot()} | ${cli.statePath()}`);

const cliNoEnv = loadModule(CLI_FILE, { env: { LOCALAPPDATA: path.join(TMP, 'LocalAppData') }, http: fakeHttp(okResponse()) }).api;
check('٨ CLI dataDir بيرجع LOCALAPPDATA/LegalAIPro-Main لو مفيش LEGALAI_DATA_DIR', eq(cliNoEnv.dataDir(), path.join(TMP, 'LocalAppData', 'LegalAIPro-Main')), cliNoEnv.dataDir());

// ── ٢) spawnServer ──────────────────────────────────────────────────────────
const hostSpawn = makeSpawn();
const host2 = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: hostSpawn.spawn, resourcesPath: path.join(TMP, 'res') }).api;
const hostChild = host2.spawnServer('/x/llama-server.exe', ['--model', 'm'], '/x');
const hostCall = hostSpawn.calls[0] || {};
check('٩ host spawnServer بينده spawn بالمسار والوسائط والمجلد',
  eq(hostCall.exe, '/x/llama-server.exe') && eq(hostCall.args[0], '--model') && eq(hostCall.opts.cwd, '/x'),
  JSON.stringify(hostCall.opts || {}));
check('١٠ host spawnServer بيستخدم windowsHide وstdio [ignore,pipe,pipe]',
  hostCall.opts && hostCall.opts.windowsHide === true && JSON.stringify(hostCall.opts.stdio) === '["ignore","pipe","pipe"]',
  JSON.stringify(hostCall.opts && hostCall.opts.stdio));

const cliSpawn = makeSpawn();
const cli2 = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()), spawn: cliSpawn.spawn }).api;
const cliChildReturned = cli2.spawnServer('/y/llama-server.exe', ['--model', 'm'], '/y');
const cliSpawnReturned = cliSpawn.children[0];
const cliChild = cliChildReturned;
const cliCall = cliSpawn.calls[0] || {};
check('١٢ CLI spawnServer بينده spawn بنفس شكل الخيارات',
  eq(cliCall.exe, '/y/llama-server.exe') && cliCall.opts && cliCall.opts.windowsHide === true && JSON.stringify(cliCall.opts.stdio) === '["ignore","pipe","pipe"]' && Boolean(cliChild),
  JSON.stringify(cliCall.opts || {}));
check('١١ فرق سلوك: host spawnServer مش بيرجّع الـchild (بيرجّع undefined) والـCLI بيرجّعه',
  hostChild === undefined && cliChildReturned === cliSpawnReturned, `host=${String(hostChild)}`);

// ── ٣) probeHealth / waitHealth ─────────────────────────────────────────────
const host200 = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn }).api;
const host500 = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(badResponse(500)), spawn: makeSpawn().spawn }).api;
const cli200 = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()) }).api;
const cli500 = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(badResponse(500)) }).api;
check('١٣ host probeHealth = true على 200', (await withTimeout(host200.probeHealth(200))) === true);
check('١٤ host probeHealth = false على 500', (await withTimeout(host500.probeHealth(200))) === false);
check('١٥ CLI probeHealth = true على 200', (await withTimeout(cli200.probeHealth(200))) === true);
check('١٦ CLI probeHealth = false على 500', (await withTimeout(cli500.probeHealth(200))) === false);
check('١٧ host waitHealth بيرجع true أول ما الصحة تبقى 200', (await withTimeout(host200.waitHealth(1500))) === true);
check('١٨ host waitHealth بيرجع false لما الوقت يخلص', (await withTimeout(host500.waitHealth(0))) === false);
check('١٩ CLI waitHealth بيرجع false لما الوقت يخلص', (await withTimeout(cli500.waitHealth(0))) === false);

// ── ٤) writeState ───────────────────────────────────────────────────────────
const host3 = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn }).api;
const written = host3.writeState({ state: 'ready', progress: 100 });
const hostStateFile = path.join(userData, 'ai-runtime-state.json');
const hostStateOnDisk = JSON.parse(fs.readFileSync(hostStateFile, 'utf8'));
check('٢٠ host writeState بيكتب الملف في statePath', fs.existsSync(hostStateFile) && hostStateOnDisk.state === 'ready', hostStateFile);
check('٢١ host writeState بيضيف model وbaseUrl وupdatedAt',
  eq(hostStateOnDisk.model, MODEL.id) && eq(hostStateOnDisk.baseUrl, 'http://127.0.0.1:11435') && Boolean(hostStateOnDisk.updatedAt),
  `${hostStateOnDisk.model} | ${hostStateOnDisk.baseUrl}`);
const cli3 = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()) }).api;
cli3.writeState({ state: 'error', detail: 'x' });
const cliStateOnDisk = JSON.parse(fs.readFileSync(path.join(cliEnv, 'ai-runtime-state.json'), 'utf8'));
check('٢٢ CLI writeState بيكتب نفس الحقول', eq(cliStateOnDisk.state, 'error') && eq(cliStateOnDisk.model, MODEL.id) && eq(cliStateOnDisk.baseUrl, 'http://127.0.0.1:11435'),
  `${cliStateOnDisk.state} | ${cliStateOnDisk.model}`);

// ── ٥) ensureModel (بدون تنزيل حقيقي) ───────────────────────────────────────
const modelDir = path.join(userData, 'ai', 'models');
fs.mkdirSync(modelDir, { recursive: true });
const modelFile = path.join(modelDir, MODEL.fileName);
fs.writeFileSync(modelFile, '');
fs.truncateSync(modelFile, MODEL.sizeBytes); // ملف متخلخل، مش 3 جيجا على القرص
fs.writeFileSync(modelFile + '.sha256', MODEL.sha256);
let hostDownloads = 0;
const host4 = loadModule(HOST_FILE, {
  electronApp: hostApp, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn,
  downloadFile: async () => { hostDownloads += 1; },
  sha256File: async () => MODEL.sha256,
}).api;
const ensured = await host4.ensureModel();
check('٢٣ host ensureModel بيرجّع الملف لما الحجم والبصمة موجودين من غير تنزيل',
  eq(ensured, modelFile) && hostDownloads === 0, `downloads=${hostDownloads}`);

const freshEnv = path.join(TMP, 'fresh');
let cliDownloads = 0;
const cli4 = loadModule(CLI_FILE, {
  env: { LEGALAI_DATA_DIR: freshEnv }, http: fakeHttp(okResponse()),
  downloadFile: async (url, target) => { cliDownloads += 1; fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, ''); fs.truncateSync(target, MODEL.sizeBytes); },
  sha256File: async () => MODEL.sha256,
  statfs: () => ({ bavail: 100000000, bsize: 4096 }),
}).api;
const cliEnsured = await cli4.ensureModel();
check('٢٤ CLI ensureModel بينزّل مرة واحدة ويكتب علامة البصمة',
  eq(cliEnsured, path.join(freshEnv, 'ai', 'models', MODEL.fileName)) && cliDownloads === 1 && fs.existsSync(path.join(freshEnv, 'ai', 'models', MODEL.fileName + '.sha256')),
  `downloads=${cliDownloads}`);

const lowDiskEnv = path.join(TMP, 'lowdisk');
let lowDiskDownloads = 0;
const cli5 = loadModule(CLI_FILE, {
  env: { LEGALAI_DATA_DIR: lowDiskEnv }, http: fakeHttp(okResponse()),
  downloadFile: async () => { lowDiskDownloads += 1; throw new Error('must not download'); },
  sha256File: async () => MODEL.sha256,
  statfs: () => ({ bavail: 10, bsize: 4096 }),
}).api;
let lowDiskError = '';
try { await cli5.ensureModel(); } catch (err) { lowDiskError = String(err && err.message); }
check('٢٥ CLI ensureModel بيرفض لما المساحة مش كافية', eq(lowDiskError, 'NOT_ENOUGH_DISK_SPACE') && lowDiskDownloads === 0,
  `${lowDiskError || '(مفيش رفض)'} | downloads=${lowDiskDownloads}`);

// ── ٦) الفرق بين بيئة المضيف والـCLI ────────────────────────────────────────
const resDir = path.join(TMP, 'res', 'ai-runtime');
fs.mkdirSync(resDir, { recursive: true });
fs.writeFileSync(path.join(resDir, 'llama-server.exe'), '');
const host5 = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn, resourcesPath: path.join(TMP, 'res') }).api;
check('٢٦ host serverDir بيدوّر في resourcesPath', eq(host5.serverDir(), resDir), host5.serverDir() || '(مفيش)');
const cliRuntimeDir = path.join(TMP, 'cli-runtime');
fs.mkdirSync(cliRuntimeDir, { recursive: true });
fs.writeFileSync(path.join(cliRuntimeDir, 'llama-server.exe'), '');
const cli6 = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv, LEGALAI_AI_RUNTIME_DIR: cliRuntimeDir }, http: fakeHttp(okResponse()) }).api;
check('٢٧ CLI serverDir بياخد LEGALAI_AI_RUNTIME_DIR', eq(cli6.serverDir(), cliRuntimeDir), cli6.serverDir() || '(مفيش)');

const hostExitSpawn = makeSpawn();
const host6 = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: hostExitSpawn.spawn, resourcesPath: path.join(TMP, 'res') }).api;
host6.spawnServer('/x/llama-server.exe', [], '/x');
hostExitSpawn.children[0].emit('exit', 1);
const hostAfterExit = JSON.parse(fs.readFileSync(hostStateFile, 'utf8'));
const cliExitSpawn = makeSpawn();
const cli7 = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()), spawn: cliExitSpawn.spawn }).api;
cli7.spawnServer('/y/llama-server.exe', [], '/y');
cliExitSpawn.children[0].emit('exit', 1);
const cliAfterExit = JSON.parse(fs.readFileSync(path.join(cliEnv, 'ai-runtime-state.json'), 'utf8'));
check('٢٨ المضيف والـCLI بيكتبوا حالة error لما المحرك يقف',
  /محرك الذكاء وقف/.test(String(hostAfterExit.detail || '')) && /محرك الذكاء وقف/.test(String(cliAfterExit.detail || '')),
  `host=${hostAfterExit.detail || '-'} | cli=${cliAfterExit.detail || '-'}`);
const hostRestartSpawn = makeSpawn();
const hostTimers = [];
const host7 = loadModule(HOST_FILE, {
  electronApp: hostApp, http: fakeHttp(okResponse()), spawn: hostRestartSpawn.spawn,
  timers: { setTimeout: (fn, ms) => { hostTimers.push(ms); return 0; } },
}).api;
host7.spawnServer('/x/llama-server.exe', [], '/x');
hostRestartSpawn.children[0].emit('exit', 1);
const cliRestartSpawn = makeSpawn();
const cliTimers = [];
const cliRestartBox = loadModule(CLI_FILE, {
  env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()), spawn: cliRestartSpawn.spawn,
  timers: { setTimeout: (fn, ms) => { cliTimers.push(ms); return 0; } },
});
cliRestartBox.api.spawnServer('/y/llama-server.exe', [], '/y');
cliRestartSpawn.children[0].emit('exit', 1);
check('٢٩ فرق سلوك: المضيف بيجدول إعادة تشغيل بعد 20 ثانية والـCLI بيقف عند exitCode=1',
  hostTimers.length === 1 && hostTimers[0] === 20000 && cliTimers.length === 0 && cliRestartBox.sandbox.process.exitCode === 1,
  `host timers=${JSON.stringify(hostTimers)} | cli timers=${JSON.stringify(cliTimers)} | cli exitCode=${cliRestartBox.sandbox.process.exitCode}`);

// ── فروق إضافية بين المضيف والـCLI ─────────────────────────────────────────
const hostMerge = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(okResponse()), spawn: makeSpawn().spawn }).api;
hostMerge.writeState({ state: 'ready', progress: 100, detail: 'a' });
hostMerge.writeState({ state: 'error' });
const hostMerged = JSON.parse(fs.readFileSync(hostStateFile, 'utf8'));
const cliMerge = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(okResponse()) }).api;
cliMerge.writeState({ state: 'ready', progress: 100, detail: 'a' });
cliMerge.writeState({ state: 'error' });
const cliMerged = JSON.parse(fs.readFileSync(path.join(cliEnv, 'ai-runtime-state.json'), 'utf8'));
check('٣٠ فرق سلوك: host writeState بيدمج الحقول القديمة والـCLI بيكتب الحقول الجديدة بس',
  eq(hostMerged.detail, 'a') && cliMerged.detail === undefined,
  `host.detail=${hostMerged.detail || '-'} | cli.detail=${cliMerged.detail || '-'}`);

const headOnly = () => (options, cb) => {
  const listeners = {};
  const res = { statusCode: 200, resume: () => {}, on: (ev, fn) => { listeners[ev] = fn; } };
  cb(res);
  if (listeners.data) listeners.data('{"status":"ok"}');
  // مفيش end — الرد بيفضل مفتوح
};
const hostHead = loadModule(HOST_FILE, { electronApp: hostApp, http: fakeHttp(headOnly()), spawn: makeSpawn().spawn }).api;
const cliHead = loadModule(CLI_FILE, { env: { LEGALAI_DATA_DIR: cliEnv }, http: fakeHttp(headOnly()) }).api;
const hostHeadResult = await withTimeout(hostHead.probeHealth(300), 1200);
const cliHeadResult = await withTimeout(cliHead.probeHealth(300), 1200);
check('٣١ فرق سلوك: host probeHealth مستني نهاية الجسم، والـCLI بيقرر من الهيدرز',
  hostHeadResult === 'TIMEOUT' && cliHeadResult === true,
  `host=${String(hostHeadResult)} | cli=${String(cliHeadResult)}`);

// ── ٧) ترتيب فحص المساحة: statfsSync بيرمي لو المجلد مش موجود (زي الحقيقي) ───
// المجلد <dataDir>/ai مش موجود على تثبيت جديد، فلو الفحص اتعمل قبل mkdir بيرجع -1
// والشرط بيتخطى بصمت والتنزيل يمشي من غير فحص مساحة.
const realisticEnv = path.join(TMP, 'realistic');
const statfsCalls = [];
let realisticDownloads = 0;
const cli8 = loadModule(CLI_FILE, {
  env: { LEGALAI_DATA_DIR: realisticEnv }, http: fakeHttp(okResponse()),
  downloadFile: async (url, target) => { realisticDownloads += 1; fs.writeFileSync(target, ''); },
  sha256File: async () => MODEL.sha256,
  statfs: (dir) => {
    const existed = fs.existsSync(dir);
    statfsCalls.push({ dir, existed });
    if (!existed) throw new Error('ENOENT: no such file or directory');
    return { bavail: 10, bsize: 4096 };
  },
}).api;
let realisticError = '';
try { await cli8.ensureModel(); } catch (err) { realisticError = String(err && err.message); }
check('٣٢ فحص المساحة بيحصل على مجلد موجود فعلاً (statfs بيرمي لو المجلد مش موجود)',
  statfsCalls.length === 1 && statfsCalls[0].existed === true && eq(statfsCalls[0].dir, path.join(realisticEnv, 'ai')),
  JSON.stringify(statfsCalls));
check('٣٣ لما المساحة مش كافية: NOT_ENOUGH_DISK_SPACE و`download` ما بيتنداش خالص',
  eq(realisticError, 'NOT_ENOUGH_DISK_SPACE') && realisticDownloads === 0,
  `${realisticError || '(مفيش رفض)'} | downloads=${realisticDownloads}`);

// ── النتيجة ─────────────────────────────────────────────────────────────────
const reportPath = path.join(TMP, 'aiRuntimeCore-baseline.json');
fs.writeFileSync(reportPath, JSON.stringify({ checks, failures, log }, null, 2));
console.log(`\nتقرير الفحص: ${reportPath}`);
console.log(`\nعدد الفحوص: ${checks} | ناجح: ${checks - failures} | فاشل: ${failures}`);
console.log(failures === 0 ? 'AIRUNTIME_BASELINE_OK' : `AIRUNTIME_BASELINE_FAILED ${failures}`);
if (process.env.AIRUNTIME_KEEP_REPORT !== '1') {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
process.exit(failures === 0 ? 0 : 1);
