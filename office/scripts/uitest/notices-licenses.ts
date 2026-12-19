/**
 * إشعارات المكتبات اللي بتتشحن جوه البرنامج: كل مكوّن خارجي ليه إشعار
 * بترخيصه. النهارده البرنامج بيشحن ZXing (كاميرا الربط)، وllama.cpp
 * (محرّك الموديل المحلي)، وموديل Qwen3-4B. أي واحد منهم من غير إشعار
 * بيبقى مخالفة ترخيص بتتشحن في النسخة.
 */
import { THIRD_PARTY_NOTICES, THIRD_PARTY_LICENSE_TEXTS } from '../../src/legal/thirdPartyNotices';

const names = THIRD_PARTY_NOTICES.map((n) => n.name.toLowerCase()).join(' | ');

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (ok) console.log(`PASS  ${label}${detail ? ' — ' + detail : ''}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label} — ${detail}`);
  }
};

check('١ إشعار ZXing موجود', names.includes('zxing'));
check('٢ إشعار llama.cpp موجود', names.includes('llama.cpp'));
check('٣ إشعار موديل Qwen موجود', names.includes('qwen'));

for (const notice of THIRD_PARTY_NOTICES) {
  check(`٤ ترخيص «${notice.name}» ليه نص معروض`, Boolean(THIRD_PARTY_LICENSE_TEXTS[notice.license]), notice.license);
  check(`٥ «${notice.name}» ليه رابط`, /^https:\/\//.test(notice.url), notice.url);
  check(`٦ «${notice.name}» ليه سطر حقوق`, String(notice.copyright || '').trim().length > 0, notice.copyright);
}

console.log(failures === 0 ? 'NOTICES_OK zxing=yes llama=yes qwen=yes' : `NOTICES_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
