/**
 * إثبات مسار المسح كما هو على التليفون: نفس الـpayload اللي المكتب طبعه فعلاً
 * بيدخل pairingFieldsFromScan (الدالة اللي شاشة الربط بتستخدمها) وبنشوف الحقول
 * اللي بتتحط في الخانة: العنوان لازم يفضل بالبورت، والكود لازم يطابق حرف بحرف.
 */
import { pairingFieldsFromScan } from '../../src/lib/pairingFill';

let pass = 0;
const fail: string[] = [];
const check = (label: string, ok: boolean, detail?: string) => {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${label}`);
  } else {
    fail.push(label);
    console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// الـpayload الحقيقي من جهاز المكتب (نفس اللي المستخدم مسحه)
const REAL_PAYLOAD = JSON.stringify({
  proto: 'legalai-pair-v1',
  hub: 'http://100.105.114.40:3000',
  lan: '192.168.8.117:3000',
  tailscale: '100.105.114.40:3000',
  officeId: 'office_302e684b0e85',
  hubCandidates: ['http://100.105.114.40:3000', 'http://192.168.8.117:3000'],
  token: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  code: 'VN7-ZKH',
  role: 'general_manager',
  branchId: 'main',
  name: 'mohamed atia',
  expiresAt: '2026-12-16T18:46:39.519Z',
});

const now = Date.parse('2026-12-16T17:00:00.000Z');
const result = pairingFieldsFromScan(REAL_PAYLOAD, { now });

if (!result.ok) {
  console.log(`FAIL  الكود الحقيقي اترفض: ${result.error} — ${result.message}`);
  process.exit(1);
}

check('العنوان محتفظ بالبورت', result.fields.address === '100.105.114.40:3000', result.fields.address);
check('الكود مطابق حرف بحرف', result.fields.code === 'VN7-ZKH', result.fields.code);
check('طول الكود 7 زي ما المكتب بيصدره', result.fields.code.length === 7, String(result.fields.code.length));
check(
  'العناوين اللي التليفون هيجرّبها بالترتيب ومن غير تكرار',
  JSON.stringify(result.fields.candidates) ===
    JSON.stringify(['http://100.105.114.40:3000', 'http://192.168.8.117:3000']),
  JSON.stringify(result.fields.candidates)
);
check('الدور جاي من الكود', result.fields.role === 'general_manager', result.fields.role);

// مسح كود مش على شكله (زي قراءة ناقصة) لازم يترفض بالاسم قبل ما يتملا
const badShape = JSON.stringify({ ...JSON.parse(REAL_PAYLOAD), code: '8FA-Y3]' });
const bad = pairingFieldsFromScan(badShape, { now });
check('كود مش على شكله بيترفض بالاسم', bad.ok === false && bad.error === 'BAD_CODE_SHAPE', bad.ok ? 'اتقبل' : bad.error);

// كود منتهي
const expired = pairingFieldsFromScan(REAL_PAYLOAD, { now: Date.parse('2026-12-16T19:00:00.000Z') });
check('كود منتهي بيترفض بالاسم', expired.ok === false && expired.error === 'EXPIRED', expired.ok ? 'اتقبل' : expired.error);

// نص مش JSON خالص
const garbage = pairingFieldsFromScan('192.168.8.117:3000', { now });
check('نص مش كود ربط بيترفض بالاسم', garbage.ok === false && garbage.error === 'NOT_A_PAIRING_CODE', garbage.ok ? 'اتقبل' : garbage.error);

if (fail.length) {
  console.log(`\n${fail.length} فشل من ${pass + fail.length}`);
  process.exit(1);
}
console.log(`\nALL PASS  ${pass} فحص`);
