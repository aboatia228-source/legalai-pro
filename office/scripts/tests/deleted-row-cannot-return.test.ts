/**
 * الصف المحذوف ما بيرجعش: جهاز بيبعت صف المكتب حذفه لازم يتعلّم محذوف تاني،
 * حتى لو جهازه شايل نسخة قديمة منه.
 */
import assert from 'node:assert/strict';
import { mergeStore } from '../../src/core/authority/merge';

const row = { id: 'c1', name: 'موكل اتحذف', version: 1, updatedAt: 1000 };
// المكتب حذف الصف
const afterDelete = mergeStore({ clients: [row] }, { deletedIds: { c1: '2026-12-18T20:00:00Z' } }, { deviceId: 'pc_local', isOffice: true, at: '2026-12-18T20:00:00Z' });
assert.ok(afterDelete.store.deletedIds && afterDelete.store.deletedIds.c1, 'الحذف اتسجل');

// جهاز لسه شايل النسخة القديمة وبيبعت نفس الصف تاني
const resurrect = mergeStore(afterDelete.store, { clients: [{ ...row, updatedAt: 9999 }] }, { deviceId: 'ph_lawyer', isOffice: false, at: '2026-12-18T21:00:00Z' });
const back = (resurrect.store.clients || []).find((r: any) => r.id === 'c1');
assert.ok(back, 'الصف ممكن يفضل موجود كسجل');
assert.equal(back.isDeleted === true || back.is_deleted === true, true, 'لازم يتعلّم محذوف تاني');
assert.ok(resurrect.store.deletedIds.c1, 'الحذف لازم يفضل مسجل');
console.log('DELETED_ROW_STAYS_DELETED_OK marked_deleted=yes tombstone_kept=yes');
