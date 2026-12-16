// تصحيح القناة من رد المكتب: الرقم الصح في الرد، والتطبيق بياخده ويحفظه.
import { channelCorrectionFrom } from '../../src/auth/hubClient';

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};

check('رد بقناة غلط بيرجّع الرقم الصح', channelCorrectionFrom({ error: 'CHANNEL_MISMATCH', expectedChannel: 1 }) === 1);
check('رد بتوكن على قناة غلط بيرجّع الرقم الصح', channelCorrectionFrom({ error: 'TOKEN_CHANNEL_MISMATCH', expectedChannel: 3 }) === 3);
check('رد برفض تاني ما بيعملش تصحيح', channelCorrectionFrom({ error: 'DELETE_REQUIRES_MANAGER', expectedChannel: 1 }) === null);
check('رد من غير رقم ما بيعملش تصحيح', channelCorrectionFrom({ error: 'CHANNEL_MISMATCH' }) === null);
check('رد برقم غلط (صفر أو سالب) ما بيعملش تصحيح', channelCorrectionFrom({ error: 'CHANNEL_MISMATCH', expectedChannel: 0 }) === null && channelCorrectionFrom({ error: 'CHANNEL_MISMATCH', expectedChannel: -2 }) === null);
check('رد مش كائن ما بيكسرش', channelCorrectionFrom(null) === null && channelCorrectionFrom('x') === null);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
