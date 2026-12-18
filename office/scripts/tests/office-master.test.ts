/**
 * قاعدة «المكتب هو الأساس»: تعديل جهاز على صف عدّله المكتب بيتسجل مرفوض
 * بالاسم، والمكتب بيفضل بنسخته — مفيش مراجعة ولا رجوع لقاعدة.
 */
import assert from 'node:assert/strict';
import { mergeStore } from '../../src/core/authority/merge';

const base = { id: 'c1', name: 'اسم قديم', version: 1, updatedAt: 1000 };
const officeEdit = { ...base, name: 'اسم عدّله المكتب', version: 2, updatedAt: 2000 };
const deviceEdit = { ...base, name: 'اسم عدّله الجهاز', version: 2, updatedAt: 3000 };

// المكتب عدّل الصف قبل كده، والجهاز بيعدّل من نفس القاعدة
const first = mergeStore({ clients: [base] }, { clients: [officeEdit] }, { deviceId: 'pc_local', isOffice: true, at: '2026-12-18T20:00:00Z' });
assert.equal(first.store.clients[0].name, 'اسم عدّله المكتب');

const second = mergeStore(first.store, { clients: [deviceEdit] }, { deviceId: 'ph_lawyer', isOffice: false, at: '2026-12-18T21:00:00Z' });
assert.equal(second.store.clients[0].name, 'اسم عدّله المكتب', 'نسخة المكتب لازم تفضل');
assert.equal(second.report.conflicts.length, 1, 'التعارض لازم يتسجل');
assert.ok(['office-is-master', 'older-version', 'two-edits-one-base'].includes(second.report.conflicts[0].reason), 'سبب مسمّى للرفض');
assert.equal(second.report.applied.length, 0, 'تعديل الجهاز ما يتطبقش');
assert.equal((second.store.reviews || []).length, 0, 'مفيش مراجعة بتفتح');

// جهاز بيضيف صف جديد: مقبول زي ما هو
const third = mergeStore(second.store, { clients: [{ id: 'c2', name: 'موكل جديد', version: 1 }] }, { deviceId: 'ph_lawyer', isOffice: false, at: '2026-12-18T21:05:00Z' });
assert.ok(third.store.clients.some((c: any) => c.id === 'c2'), 'الإضافة الجديدة مقبولة');
console.log('OFFICE_MASTER_OK conflicts=1 applied=0 reviews=0 new_row=accepted');
