/**
 * المسحة الأسبوعية للمصروفات الميدانية: بتفضّي شغل التليفون بس.
 * المصروف يفضل في مخزن المكتب وفي سجل الخزنة، ومفيش أي حذف بيتبعت للمكتب،
 * والمكتب مش بيتلمس. الاختبار بيشغّل نفس الدالة اللي التليفون بيشغّلها.
 */
import assert from 'node:assert/strict';
import { FIELD_PURGE_INTERVAL_MS, readPurgedFieldIds, runFieldExpenseSweep, dropLocallyPurged } from '../../src/lib/fieldExpenseRetention';

let passed = 0;
const check = (label: string, fn: () => void) => { fn(); passed += 1; console.log(`PASS  ${label}`); };

// تخزين محلي بسيط مكان localStorage التليفون
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
  key(i: number) { return Array.from(this.map.keys())[i] ?? null; }
  get length() { return this.map.size; }
}
(globalThis as any).localStorage = new MemoryStorage();

const DAY = 24 * 60 * 60 * 1000;
const officeRow: any = { id: 'f_office', type: 'expense', scope: 'office', amount: 120, updated_by_device: 'office', version: 3 };
const lawyerRow: any = { id: 'f_law', type: 'expense', scope: 'field', amount: 50, version: 1, created_by_device: 'ph_law' };
const confirmedRow: any = { id: 'f_conf', type: 'expense', scope: 'field', amount: 75, version: 2, office_received_at: '2026-12-18T00:00:00Z' };

const t0 = Date.now();
check('أول تشغيل بيسجّل البداية بس وما بيمسحش حاجة', () => {
  const first = runFieldExpenseSweep([officeRow, lawyerRow, confirmedRow], t0);
  assert.equal(first.ran, false);
  assert.equal(first.purged.length, 0);
  assert.equal(first.rows.length, 3);
});

// القاعدة: اللي المكتب استلمه وأكّده بيتشال من التليفون (نسخته عنده)،
// واللي المكتب ما أكّدوش بيفضل عشان ما يضيعش شغل أوفلاين.
check('بعد أسبوع: الصف اللي المكتب أكّده بيتشال من التليفون', () => {
  const after = runFieldExpenseSweep([officeRow, lawyerRow, confirmedRow], t0 + FIELD_PURGE_INTERVAL_MS + DAY);
  assert.equal(after.ran, true);
  assert.deepEqual(after.purged, ['f_conf']);
  assert.equal(after.rows.some((r: any) => r.id === 'f_conf'), false);
});

check('الصف اللي المكتب ما أكّدوش بيفضل على التليفون', () => {
  const after = runFieldExpenseSweep([officeRow, lawyerRow, confirmedRow], t0 + FIELD_PURGE_INTERVAL_MS + DAY);
  assert.ok(after.rows.some((r: any) => r.id === 'f_law'));
});

check('صف المكتب بيفضل في سجل الخزنة بعد المسحة', () => {
  const after = runFieldExpenseSweep([officeRow, lawyerRow, confirmedRow], t0 + FIELD_PURGE_INTERVAL_MS + DAY);
  const kept = after.rows.find((r: any) => r.id === 'f_office');
  assert.ok(kept);
  assert.equal(Number(kept.amount), 120);
});

check('المسحة بتفتكر اللي اتمسح محليًا عشان السحب ما يرجّعهوش', () => {
  assert.deepEqual(Array.from(readPurgedFieldIds()), ['f_conf']);
  const pulled = dropLocallyPurged([confirmedRow, officeRow] as any[]);
  assert.equal(pulled.some((r: any) => r.id === 'f_conf'), false);
  assert.equal(pulled.some((r: any) => r.id === 'f_office'), true);
});

check('المسحة ما بترجّعش أي حذف للمكتب — النتيجة صفوف بس', () => {
  const after = runFieldExpenseSweep([officeRow, lawyerRow, confirmedRow], t0 + 3 * FIELD_PURGE_INTERVAL_MS);
  const keys = Object.keys(after).sort().join(',');
  assert.equal(keys, 'nextDueAt,purged,ran,rows');
  assert.equal(JSON.stringify(after).includes('isDeleted":true'), false);
});

console.log(`\nALL PASS  ${passed} فحص للمسحة الميدانية`);
console.log('FIELD_SWEEP_LOCAL_ONLY_OK');
