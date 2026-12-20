/**
 * صدى المزامنة: هل السجل اللي رجع من المكتب بيتختم له وقت جديد؟
 *
 * لو الدمج بيدّي السجل وقت جديد، السجل يبان «متغيّر» كل دورة، يترفع تاني،
 * يرجع تاني — وده اللي بيخلي سجلات ترجع بعد الحذف وتتكرر. الفحص ده بيثبت
 * إن الوقت اللي المكتب بعته هو اللي بيفضل، وإن سجل بنفس الوقت مش بيتعدّ
 * تغيير.
 */
import { normalizeClientRecord, normalizeCaseRecord, mergeSortedLists } from '../../src/utils/syncNormalizer';

let failures = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

const SERVER_TIME = '2026-12-20T20:00:00.000Z';

// ١) السجل القادم من المكتب بيفضل بوقت المكتب، مش وقت الدمج.
const client = normalizeClientRecord({ id: 'c1', name: 'موكل', updated_at: SERVER_TIME });
check('وقت الموكل اللي جاي من المكتب محفوظ', client.updated_at === SERVER_TIME, String(client.updated_at));
const kase = normalizeCaseRecord({ id: 'k1', case_number: '1', updated_at: SERVER_TIME });
check('وقت القضية اللي جاي من المكتب محفوظ', kase.updated_at === SERVER_TIME, String(kase.updated_at));

// ٢) سجل بنفس وقت المكتب مش بيتعدّ تغيير، فما بيتحطش في طابور الدفع.
const same = mergeSortedLists(
  [{ id: 'c1', updated_at: SERVER_TIME } as any],
  [{ id: 'c1', name: 'موكل', updated_at: SERVER_TIME }],
  normalizeClientRecord
);
check('سجل بنفس الوقت مش تغيير', same.hasChanges === false, `added=${same.addedCount} updated=${same.updatedCount}`);
check('وقت السجل ما اتغيّرش بعد الدمج', same.merged[0].updated_at === SERVER_TIME, String(same.merged[0].updated_at));

// ٣) نسخة أقدم من اللي على الجهاز ما بتغطيهوش.
const older = mergeSortedLists(
  [{ id: 'c1', updated_at: SERVER_TIME } as any],
  [{ id: 'c1', name: 'قديم', updated_at: '2026-12-19T00:00:00.000Z' }],
  normalizeClientRecord
);
check('نسخة أقدم مش بتغطي الأحدث', older.hasChanges === false);

// ٤) الحذف بيشيل السجل، ومحاولة رجوعه بنفس الوقت مش بترجّعه.
const deleted = mergeSortedLists(
  [{ id: 'c1', updated_at: SERVER_TIME } as any],
  [{ id: 'c1', isDeleted: true, updated_at: '2026-12-20T21:00:00.000Z' }],
  normalizeClientRecord
);
check('الحذف بيشيل السجل', deleted.merged.length === 0, `left=${deleted.merged.length}`);

// ٥) الثقب المعروف: سجل من غير وقت خالص بياخد وقت الجهاز. لو ده اتغيّر
// لازم الفحص ده يتحدّث، لأنه معناه إن المكتب بقى يبعت سجلات بلا وقت.
const noTime = normalizeClientRecord({ id: 'c2', name: 'بلا وقت' });
check('سجل بلا وقت بياخد وقت الجهاز (حالة معروفة)', noTime.updated_at !== SERVER_TIME && Boolean(noTime.updated_at));

if (failures > 0) {
  console.log(`SYNC_ECHO_FAILED ${failures}`);
  process.exit(1);
}
console.log('SYNC_ECHO_OK');
