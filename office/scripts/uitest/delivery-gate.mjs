/**
 * بوابة التسليم: بتشغّل الفحوص اللي بتغطي اللي بيوصل للمستخدم، وبتطبع جدول
 * PASS/FAIL سطر لكل فحص مع دليله. أي فحص أحمر بيخلّي الأمر يفشل.
 *
 * الاستخدام: node scripts/uitest/delivery-gate.mjs
 */
import { execFileSync } from 'node:child_process';

const SUITES = [
  { name: 'قبول ٨ أجهزة (٣٩ خلية)', file: 'scripts/uitest/eight-device-acceptance.mjs', ok: /EIGHT_DEVICE_ACCEPTANCE_OK/ },
  { name: 'مسح بوابة أدوار التليفون', file: 'scripts/uitest/phone-role-gate-sweep.mjs', ok: /PHONE_ROLE_SWEEP_OK/ },
  { name: 'مصادقة المزامنة', file: 'scripts/uitest/sync-auth-proof.mjs', ok: /SYNC_AUTH_OK/ },
  { name: 'سلسلة الاعتماد', file: 'scripts/uitest/approvals-chain-e2e.mjs', ok: /APPROVALS_CHAIN_OK/ },
  { name: 'نقل الملفات الوارد', file: 'scripts/uitest/file-transfer-inbound-e2e.mjs', ok: /FILE_TRANSFER_INBOUND_OK/ },
  { name: 'شواهد الحذف', file: 'scripts/uitest/deletion-tombstone-e2e.mjs', ok: /DELETION_TOMBSTONE_OK/ },
  { name: 'دورة الحذف', file: 'scripts/uitest/delete-roundtrip-e2e.mjs', ok: /DELETE_ROUNDTRIP_OK/ },
  { name: 'مصروف ميداني بالاسم البديل', file: 'scripts/uitest/field-expense-alias-roundtrip.mjs', ok: /FIELD_EXPENSE_ALIAS_ROUNDTRIP_OK/ },
  { name: 'مصفوفة الصلاحيات', file: 'scripts/uitest/permission-matrix-proof.mjs', ok: /PERMISSION_MATRIX_OK/ },
  { name: 'أول تشغيل للذكاء المحلي', file: 'scripts/uitest/ai-first-run.mjs', ok: /AI_FIRST_RUN_OK/ },
  { name: 'صدى المزامنة', file: 'scripts/uitest/sync-echo-proof.mjs', ok: /SYNC_ECHO_OK/ },
  { name: 'ترقيم القنوات', file: 'scripts/uitest/channel-numbering-proof.mjs', ok: /CHANNEL_NUMBERING_OK/ },
];

const rows = [];
let failed = 0;
for (const s of SUITES) {
  let out = '';
  let code = 0;
  try {
    out = execFileSync('node', [s.file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 });
  } catch (err) {
    out = String(err.stdout || '') + String(err.stderr || '');
    code = err.status ?? 1;
  }
  const passed = s.ok.test(out);
  const known = !passed && s.known && s.known.pattern.test(out);
  if (!passed && !known) failed += 1;
  const tail = (out.trim().split('\n').pop() || '').slice(0, 90);
  rows.push({ name: s.name, state: passed ? 'PASS' : known ? 'KNOWN-RED' : 'FAIL', detail: known ? s.known.why : tail, code });
}

const width = Math.max(...rows.map((r) => r.name.length));
console.log('\n=== بوابة التسليم ===');
for (const r of rows) {
  console.log(`${r.state.padEnd(9)} ${r.name.padEnd(width)}  ${r.detail}`);
}
console.log(failed === 0 ? '\nDELIVERY_GATE_OK' : `\nDELIVERY_GATE_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
