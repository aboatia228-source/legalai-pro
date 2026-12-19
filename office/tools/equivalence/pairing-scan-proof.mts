/**
 * إثبات مسار المسح من أوله لآخره: كل نهاية لازم تطلع باسمها.
 *
 * الـpayload الأول هو نص الـQR الحقيقي اللي على شاشة المكتب (ممسوح بقارئ
 * عادي، فيه اسم عربي)، وبنمرّره على نفس الدالة اللي شاشة الربط بتستخدمها.
 * الباقي حالات رفض: مش JSON، JSON مش كود ربط، بروتوكول تاني، منتهي، وكود
 * شكله غلط. كل واحدة لازم ترجع رسالة فيها السبب — مفيش نهاية ساكتة.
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

const NOW = Date.parse('2026-12-16T22:02:00.000Z');

const realPayload = JSON.stringify({
  proto: 'legalai-pair-v1',
  hub: 'http://100.105.114.40:3000',
  lan: '10.222.125.111:3000',
  tailscale: '100.105.114.40:3000',
  officeId: 'office_1e6d32cf6470',
  hubCandidates: ['http://100.105.114.40:3000', 'http://10.222.125.111:3000'],
  token: 'XWehBxQ2a-o1lnRqyaBZKf0T-6fEM-aA',
  code: '833-2T8',
  role: 'general_manager',
  branchId: 'main',
  name: 'أ/محمد عطية',
  expiresAt: '2026-12-16T22:57:49.984Z',
});

// 1) الـQR الحقيقي بيتقبل، والعنوان بيفضل بالبورت، والكود حرف بحرف.
const real = pairingFieldsFromScan(realPayload, { now: NOW });
check('QR المكتب الحقيقي بيتقبل', real.ok === true, real.ok ? '' : real.message);
if (real.ok) {
  check('العنوان بالبورت زي ما هو', real.fields.address === '100.105.114.40:3000', real.fields.address);
  check('الكود مطابق', real.fields.code === '833-2T8', real.fields.code);
  check(
    'عناوين المحاولة هي اللي في الـQR',
    real.fields.candidates.join(',') === 'http://100.105.114.40:3000,http://10.222.125.111:3000',
    real.fields.candidates.join(',')
  );
  check('الدور جاي من الـQR', real.fields.role === 'general_manager', real.fields.role);
}

// 2) نفس الـQR من غير الاسم (الشكل الجديد بعد ما الاسم اتشال من الحمولة).
const withoutName = JSON.stringify({ ...JSON.parse(realPayload), name: undefined });
const noName = pairingFieldsFromScan(withoutName, { now: NOW });
check('QR من غير اسم بيتقبل برضه', noName.ok === true, noName.ok ? '' : noName.message);

// 3) اسم متشوّه الترميز: مايكسرش الفك (الاسم مش هو سبب الرفض).
const mojibake = realPayload.replace('أ/محمد عطية', 'Ø£/Ù…Ø­Ù…Ø¯ Ø¹Ø·ÙŠØ©');
const moj = pairingFieldsFromScan(mojibake, { now: NOW });
check('اسم مشوّه الترميز مايمنعش الربط', moj.ok === true, moj.ok ? '' : moj.message);

// 4) نص مش JSON: الرسالة بتقول سبب الفك.
const garbage = pairingFieldsFromScan('hello world', { now: NOW });
check('نص مش JSON بيترفض بسبب مذكور', garbage.ok === false && /JSON/.test(garbage.message), garbage.ok ? 'ok' : garbage.message);

// 5) JSON صالح بس مش كود ربط.
const notPairing = pairingFieldsFromScan('{"hello":"world"}', { now: NOW });
check(
  'JSON مش كود ربط بيترفض باسمه',
  notPairing.ok === false && notPairing.error === 'UNSUPPORTED_VERSION',
  notPairing.ok ? 'ok' : notPairing.error
);

// 6) بروتوكول تاني.
const wrongProto = pairingFieldsFromScan(realPayload.replace('legalai-pair-v1', 'legalai-pair-v0'), { now: NOW });
check(
  'بروتوكول تاني بيترفض باسمه',
  wrongProto.ok === false && wrongProto.error === 'UNSUPPORTED_VERSION',
  wrongProto.ok ? 'ok' : wrongProto.error
);

// 7) كود منتهي.
const expired = pairingFieldsFromScan(realPayload, { now: Date.parse('2026-12-16T23:30:00.000Z') });
check('كود منتهي بيترفض باسمه', expired.ok === false && expired.error === 'EXPIRED', expired.ok ? 'ok' : expired.error);

// 8) كود شكله غلط (حروف صغيرة بدل الشكل 3-3).
const badShape = pairingFieldsFromScan(realPayload.replace('833-2T8', '8332T8'), { now: NOW });
check('كود شكله غلط بيترفض باسمه', badShape.ok === false && badShape.error === 'BAD_CODE_SHAPE', badShape.ok ? 'ok' : badShape.error);

// 9) QR مقروء نصه (انقطاع في القراءة): برضه بيترفض بسباب.
const truncated = pairingFieldsFromScan(realPayload.slice(0, 60), { now: NOW });
check('QR مقطوع بيترفض بسبب مذكور', truncated.ok === false && truncated.message.length > 0, truncated.ok ? 'ok' : truncated.message);

// 10) نص فاضي.
const empty = pairingFieldsFromScan('', { now: NOW });
check('نص فاضي بيترفض بسباب', empty.ok === false && empty.message.length > 0, empty.ok ? 'ok' : empty.message);

console.log('');
if (fail.length) {
  console.log(`FAILED ${fail.length} من ${pass + fail.length}`);
  process.exit(1);
}
console.log(`ALL PASS  ${pass} فحص`);
