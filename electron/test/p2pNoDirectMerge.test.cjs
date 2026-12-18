// إثبات: دفع جهاز ما بيتدمجش مباشرة أبدًا — حتى لو الإعداد المخزّن على الجهاز
// بيقول requireApproval: false (ده اللي كان الإعداد القديم بيسيبه في الملف).
const assert = require('node:assert');
const { P2pServer } = require('../p2p/p2pServer.cjs');

let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const proto = P2pServer.prototype;

function server(db) {
  const s = Object.create(proto);
  s.db = db;
  s._notifyWindow = () => {};
  s._ingestSyncData = () => { throw new Error('DIRECT MERGE CALLED'); };
  return s;
}
const push = { clients: [{ id: 'c1', name: 'موكل' }], cases: [{ id: 'k1', title: 'قضية' }] };

// 1) الإعداد القديم بيقول false — لازم يفضل طلب اعتماد
let enqueued = null;
const s1 = server({
  getMeshConfig: () => ({ requireApproval: false }),
  enqueuePendingSubmission: (data, ctx) => { enqueued = ctx; return { queuedCount: 2, acceptedIds: ['c1', 'k1'], deduplicatedCount: 0, queuedItems: [] }; },
});
const r1 = s1._processIncomingDataCore(push, { deviceId: 'dev-1', lawyerName: 'المحامي' });
check('a device push is a proposal even when the old flag says otherwise', r1.mode === 'pending_review', r1.mode);
check('and it is queued with the device that sent it', enqueued && enqueued.deviceId === 'dev-1', enqueued);
check('and nothing is merged', r1.stats.clientsMerged === 0 && r1.stats.casesMerged === 0, r1.stats);

// 2) مفيش مكان يسجل الطلبات: يرفض بسبب مسمّى، وما يدمجش
const s2 = server({ getMeshConfig: () => ({ requireApproval: false }) });
let refused = null;
try { s2._processIncomingDataCore(push, { deviceId: 'dev-1' }); } catch (e) { refused = e.message; }
check('with no approval store the push is refused, not merged', /مخزن طلبات المكتب/.test(String(refused)), refused);

// 3) دفع فاضي: مفيش اعتماد بيتسجل ومفيش دمج
const s3 = server({ getMeshConfig: () => ({ requireApproval: false }), enqueuePendingSubmission: () => { throw new Error('should not queue'); } });
const r3 = s3._processIncomingDataCore({ clients: [], cases: [] }, { deviceId: 'dev-1' });
check('an empty push queues nothing and merges nothing', r3.mode === 'nothing_to_review' && r3.queuedCount === 0, r3.mode);

// 4) إعدادات المكتب بترجع الاعتماد دايمًا مطلوب مهما كان المحفوظ
const { getDatabaseEngine } = require('../p2p/db.cjs');
const engine = getDatabaseEngine();
if (engine && typeof engine.getMeshConfig === 'function') {
  const cfg = engine.getMeshConfig();
  check('the stored config reports approval as required', cfg.requireApproval === true, cfg.requireApproval);
} else {
  console.log('SKIP  database engine not available in this process');
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
