/**
 * قاعدة قائمة الاعتماد (كلام المستخدم 11:47 و11:52):
 * - تعديل الجهاز ما بيرجعش مرفوض ومش بيختفي: بيبقى مرشح في بند اعتماد مفتوح.
 * - المكتب بيفضل بيخدم نسخته الحالية لحد ما المدير يقرر، ومفيش رجوع لقاعدة.
 * - تعديل المكتب بيتطبق فورًا، لكنه ما بيقفلش البند: المرشح بيفضل ظاهر.
 * - الوقت مش الحكم: تعديل جهاز أقدم من تعديل المكتب بيفضل ظاهر ومستني قرار.
 * - الاعتماد بيطبّق نسخة الجهاز زي ما هي، والرفض بيرجّع النسخة المكتبية.
 */
import assert from 'node:assert/strict';
import { mergeStore, decideReview } from '../../src/core/authority/merge';

const base = { id: 'case1', caseType: 'مدني', title: 'قضية', version: 1, updatedAt: 1000 };

// 1) المكتب عدّل النوع، والجهاز عدّل نفس الحقل من نفس القاعدة
const officeStep = mergeStore({ cases: [base] }, { cases: [{ ...base, caseType: 'تجاري', version: 2, updatedAt: 2000 }] }, { deviceId: 'office', isOffice: true, at: '2026-12-18T20:00:00Z' });
assert.equal(officeStep.store.cases[0].caseType, 'تجاري', 'تعديل المكتب بيتطبق فورًا');
// تعديل المكتب بيتطبق فورًا وبيتسجّل في القائمة كبند «اتعتمد» باسم صاحبه ووقته.
const officeItem = (officeStep.store.reviews || [])[0];
assert.ok(officeItem, 'تعديل المكتب لازم يبان في القائمة');
assert.equal(officeItem.status, 'approved', 'تعديل المكتب بيتسجّل معتمد مش مستني');
assert.equal(officeItem.decidedDeviceId, 'office');
assert.ok(officeItem.decidedAt, 'وقت الاعتماد متسجل');
assert.equal(officeItem.candidates[0].authorName, 'المكتب');

const deviceStep = mergeStore(
  officeStep.store,
  { cases: [{ ...base, caseType: 'جنائي', version: 2, updatedAt: 1500 }] }, // أقدم من تعديل المكتب
  { deviceId: 'ph_hussam', deviceName: 'موبايل حسام', authorUid: 'u_hussam', authorName: 'حسام', isOffice: false, at: '2026-12-18T21:00:00Z' },
);
assert.equal(deviceStep.store.cases[0].caseType, 'تجاري', 'المكتب بيفضل بيخدم نسخته');
assert.equal(deviceStep.report.applied.length, 0, 'تعديل الجهاز ما اتطبقش لوحده');
assert.equal(deviceStep.report.underReview.length, 1, 'التعديل اتسجل مستني اعتماد');
const openItems = deviceStep.store.reviews.filter((r: any) => r.status === 'open');
assert.equal(openItems.length, 1, 'بند اعتماد واحد مفتوح اتفتح');
const item = openItems[0];
assert.equal(item.status, 'open');
assert.equal(item.candidates.length, 1);
assert.equal(item.candidates[0].authorName, 'حسام', 'اسم صاحب التعديل متخزن');
assert.equal(item.candidates[0].deviceName ?? item.candidates[0].channel, 'موبايل حسام');
assert.deepEqual(
  item.candidates[0].fields?.filter((f: any) => f.field === 'caseType'),
  [{ field: 'caseType', oldValue: 'تجاري', newValue: 'جنائي' }],
  'الفرق متسجل بالحقل: القديم ← الجديد',
);

// 2) جهاز تاني عدّل نفس الحقل: مرشح تاني في نفس البند (اتنين جنب بعض)
const second = mergeStore(
  deviceStep.store,
  { cases: [{ ...base, caseType: 'إداري', version: 2, updatedAt: 2600 }] },
  { deviceId: 'ph_mohamed', deviceName: 'موبايل محمد', authorUid: 'u_mohamed', authorName: 'محمد', isOffice: false, at: '2026-12-18T21:10:00Z' },
);
const item2 = second.store.reviews.find((r: any) => r.status === 'open');
assert.equal(item2.candidates.length, 2, 'تعديلين على نفس الحقل = بند واحد بمرشحين');
assert.equal(second.store.cases[0].caseType, 'تجاري', 'المكتب لسه بيخدم نسخته');
assert.deepEqual(item2.candidates.map((c: any) => c.authorName).sort(), ['حسام', 'محمد'].sort());

// 3) المكتب عدّل تاني والبند مفتوح: بيتطبق، والبند بيفضل مفتوح بالمرشحين
const officeAgain = mergeStore(
  second.store,
  { cases: [{ ...second.store.cases[0], caseType: 'أسرة', version: 5, updatedAt: 3000 }] },
  { deviceId: 'office', isOffice: true, at: '2026-12-18T21:20:00Z' },
);
assert.equal(officeAgain.store.cases[0].caseType, 'أسرة', 'تعديل المكتب الجديد بيتطبق');
const openAfterOffice = officeAgain.store.reviews.find((r: any) => r.status === 'open');
assert.equal(openAfterOffice.status, 'open', 'تعديل المكتب ما بيقفلش بند الاعتماد');
assert.equal(openAfterOffice.candidates.length, 2, 'المرشحين بيفضلوا ظاهرين');

// 4) الاعتماد: تعديل الجهاز الأقدم بياخد مكان نسخة المكتب
const approved = decideReview(officeAgain.store, 'cases', 'case1', { approveDeviceId: 'ph_hussam' });
assert.equal(approved.item?.status, 'approved');
assert.equal(approved.store.cases[0].caseType, 'جنائي', 'المعتمد هو تعديل الجهاز');
assert.equal(approved.item?.decidedDeviceId, 'ph_hussam');

// 5) الرفض للاتنين: النسخة المكتبية بترجع زي ما كانت
const rejected = decideReview(officeAgain.store, 'cases', 'case1', { rejectBoth: true });
assert.equal(rejected.item?.status, 'rejected');
assert.equal(rejected.store.cases[0].caseType, 'أسرة', 'المكتب بيفضل بنسخته');

// 6) بوابة الصلاحية: تعديل غير مسموح ما بيدخلش القائمة أصلاً
const notAllowed = mergeStore(
  officeAgain.store,
  { cases: [{ ...base, caseType: 'جنايات', version: 9 }] },
  { deviceId: 'ph_other', isOffice: false, canEdit: () => false, at: '2026-12-18T21:30:00Z' },
);
assert.equal(notAllowed.store.reviews.find((r: any) => r.status === 'open').candidates.length, 2, 'مفيش مرشح جديد اتضاف');
assert.equal(notAllowed.report.conflicts.length, 1, 'الرفض اتسجل');
assert.equal(notAllowed.report.underReview.length, 0);

// 7) إضافة صف جديد من جهاز: بتستنى اعتماد المكتب زي أي تعديل — المكتب بيشوف
// كل اللي بيدخل قاعدته، والجهاز بيعرض صفه وعليه «في انتظار الاعتماد».
const added = mergeStore(officeAgain.store, { clients: [{ id: 'cl2', name: 'موكل جديد', version: 1 }] }, { deviceId: 'ph_hussam', isOffice: false, at: '2026-12-18T21:40:00Z' });
assert.ok(!added.store.clients.some((c: any) => c.id === 'cl2'), 'الإضافة ما دخلتش قاعدة المكتب قبل الاعتماد');
assert.equal(added.report.underReview.length, 1, 'الإضافة اتسجلت مستنية اعتماد');
const addItem = added.store.reviews.find((r: any) => r.id === 'cl2' && r.status === 'open');
assert.ok(addItem, 'بند اعتماد للإضافة الجديدة');
assert.equal(addItem.changeKind, 'add');
// وبعد الاعتماد بتدخل.
const approvedAdd = decideReview(added.store, 'clients', 'cl2', { approveDeviceId: 'ph_hussam' });
assert.ok(approvedAdd.store.clients.some((c: any) => c.id === 'cl2'), 'بعد الاعتماد الإضافة دخلت');

// 8) سجل التغييرات على الصف: المكتب بيسجّل تعديله، والاعتماد بيسجّل الجهاز اللي اتعتمد.
const officeHistory = ((officeStep.store.cases[0] as any).history || []);
assert.ok(officeHistory.length >= 1, 'تعديل المكتب ما اتسجلش في سجل التغييرات');
assert.equal(officeHistory[officeHistory.length - 1].deviceId, 'office');
const approvedHistory = ((approved.store.cases[0] as any).history || []);
assert.ok(approvedHistory.some((h: any) => h.action === 'approved-incoming' && h.deviceId === 'ph_hussam'),
  `سجل الاعتماد ناقص: ${JSON.stringify(approvedHistory).slice(0, 160)}`);

console.log('APPROVAL_LIST_OK device_edit_queued=yes office_edit_approved_item=yes candidates=2 office_served=yes older_device_edit_visible=yes approve=applied reject=restored unauthorised=refused add_queued=yes history=yes');
