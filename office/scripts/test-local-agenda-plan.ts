import assert from 'node:assert/strict';
import { buildLocalAgendaPlan, DEFAULT_REMINDER_SETTINGS, type ReminderSettings } from '../src/lib/sessionReminders';

const settings: ReminderSettings = { ...DEFAULT_REMINDER_SETTINGS };
let checks = 0;
const check = (name: string, fn: () => void) => { fn(); checks += 1; console.log('ok -', name); };

check('defaults give 20:00 night-before and 08:00 same day, in phone local clock', () => {
  const rows = buildLocalAgendaPlan([{ id: 's1', date: '2026-12-16' }], settings);
  assert.deepEqual(rows, [
    { sessionId: 's1', date: '2026-12-16', clock: '20:00', morning: false },
    { sessionId: 's1', date: '2026-12-16', clock: '08:00', morning: true },
  ]);
});

check('custom times are used', () => {
  const rows = buildLocalAgendaPlan([{ id: 's1', date: '2026-12-16' }], { ...settings, nightBefore: '19:15', sameDay: '07:05' });
  assert.deepEqual(rows.map((r) => r.clock), ['19:15', '07:05']);
});

check('disabled reminders schedule nothing', () => {
  assert.deepEqual(buildLocalAgendaPlan([{ id: 's1', date: '2026-12-16' }], { ...settings, enabled: false }), []);
});

check('invalid clock never reaches the phone', () => {
  assert.deepEqual(buildLocalAgendaPlan([{ id: 's1', date: '2026-12-16' }], { ...settings, sameDay: '8:00' }), []);
  assert.deepEqual(buildLocalAgendaPlan([{ id: 's1', date: '2026-12-16' }], { ...settings, nightBefore: '25:00' }), []);
});

check('deleted, archived, canceled and completed sessions are skipped', () => {
  const rows = buildLocalAgendaPlan([
    { id: 'a', date: '2026-12-16', isDeleted: true },
    { id: 'b', date: '2026-12-16', is_deleted: true },
    { id: 'c', date: '2026-12-16', isArchived: true },
    { id: 'd', date: '2026-12-16', status: 'ملغاة' },
    { id: 'e', date: '2026-12-16', status: 'cancelled' },
    { id: 'f', date: '2026-12-16', status: 'تمت' },
    { id: 'g', date: '2026-12-16', status: 'قائمة' },
  ], settings);
  assert.deepEqual([...new Set(rows.map((r) => r.sessionId))], ['g']);
});

check('bad ids and impossible dates are rejected', () => {
  const rows = buildLocalAgendaPlan([
    { id: '', date: '2026-12-16' },
    { id: 'has space', date: '2026-12-16' },
    { id: 'x', date: '2026-02-30' },
    { id: 'y', date: '16-12-2026' },
    { id: 'z', date: '' },
  ], settings);
  assert.deepEqual(rows, []);
});

check('duplicate rows collapse to one reminder per session/date/kind', () => {
  const rows = buildLocalAgendaPlan([
    { id: 's1', date: '2026-12-16' },
    { id: 's1', date: '2026-12-16' },
    { id: 's1', date: '2026-12-16T00:00:00.000Z' },
  ], settings);
  assert.equal(rows.length, 2);
});

check('dismissed reminders stay dismissed (new and legacy keys)', () => {
  const rows = buildLocalAgendaPlan([{ id: 's1', date: '2026-12-16' }], settings, {
    'sess-s1-2026-12-16-night_before': { dismissedAt: '2026-12-15T00:00:00.000Z' },
    'sess-s1-same_day': { dismissedAt: '2026-12-15T00:00:00.000Z' },
  });
  assert.deepEqual(rows, []);
});

check('rows are ordered by date then night-before first', () => {
  const rows = buildLocalAgendaPlan([
    { id: 'b', date: '2026-12-20' },
    { id: 'a', date: '2026-12-16' },
  ], settings);
  assert.deepEqual(rows.map((r) => `${r.sessionId}${r.morning ? 'm' : 'n'}`), ['an', 'am', 'bn', 'bm']);
});

check('non-array input does not throw', () => {
  assert.deepEqual(buildLocalAgendaPlan(undefined as any, settings), []);
});

console.log(`\n${checks} checks passed`);
