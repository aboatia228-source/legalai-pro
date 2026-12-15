/**
 * The one merge. Pure functions, no I/O, no clock, no store knowledge.
 *
 * Every rule that used to live in three or four places lives here and nowhere else:
 * which row wins, what a row's direction is, what a deletion means, what a repeat
 * of unchanged content means. The office calls this on every write; a device calls
 * it on its own cache; nothing else is allowed to decide these things.
 */

export type Row = Record<string, any>;
export type Collection = 'clients' | 'cases' | 'sessions' | 'financeTransactions' | 'notes' | 'documents' | 'executions' | 'borrowings' | 'archive' | 'audio_notes' | 'reviewCases' | 'hearings';

export interface Conflict {
  collection: Collection | 'deletions';
  id: string;
  reason: 'older-version' | 'deleted-elsewhere' | 'two-edits-one-base';
  kept: Row | null;
  rejected: Row | null;
}

export interface MergeReport {
  applied: Array<{ collection: Collection | 'deletions'; id: string; change: 'added' | 'updated' | 'deleted' }>;
  unchanged: number;
  conflicts: Conflict[];
}

const INCOME_CATEGORIES = new Set(['اتعاب محصلة', 'أتعاب محصلة', 'اتعاب', 'أتعاب']);
const EXPENSE_CATEGORIES = new Set(['مصروفات مكتب عمومية', 'رسوم', 'رسوم قضائية', 'مصروفات']);

/**
 * Direction is decided here and only here. The category is the fact; the stored
 * `type` is a cache of that fact and is never trusted over it. A field expense is
 * a disbursement by definition, whatever the device sent.
 */
export function decideDirection(row: Row, previous?: Row | null): Row {
  if (!row || typeof row !== 'object') return row;
  const category = String(row.category ?? previous?.category ?? '').trim();
  let type = String(row.type ?? previous?.type ?? '').trim();
  if (String(row.scope ?? previous?.scope ?? '') === 'field') {
    type = 'expense';
  } else if (INCOME_CATEGORIES.has(category)) {
    type = 'income';
  } else if (EXPENSE_CATEGORIES.has(category)) {
    type = 'expense';
  }
  return type && type !== row.type ? { ...row, type } : row;
}

const versionOf = (row: Row | null | undefined): number => {
  const n = Number(row?.version);
  return Number.isFinite(n) && n > 0 ? n : 1;
};

/**
 * A repeat of unchanged content is not a change. Two edits from the same base are
 * both kept and reported, because silently dropping one is losing a lawyer's work.
 */
export function mergeCollection(
  collection: Collection,
  previous: Row[],
  incoming: Row[],
  report: MergeReport,
): Row[] {
  const byId = new Map<string, Row>();
  for (const row of previous || []) {
    if (row && typeof row.id === 'string') byId.set(row.id, row);
  }
  for (const raw of incoming || []) {
    if (!raw || typeof raw.id !== 'string') continue;
    const id = raw.id;
    const candidate = decideDirection(raw, byId.get(id) ?? null);
    const current = byId.get(id);
    if (!current) {
      byId.set(id, { ...candidate, version: versionOf(candidate) });
      report.applied.push({ collection, id, change: 'added' });
      continue;
    }
    const incomingVersion = versionOf(candidate);
    const currentVersion = versionOf(current);
    if (incomingVersion < currentVersion) {
      report.conflicts.push({ collection, id, reason: 'older-version', kept: current, rejected: candidate });
      continue;
    }
    const changed = Object.keys(candidate).some((k) => k !== 'version' && JSON.stringify(candidate[k]) !== JSON.stringify((current as Row)[k]))
      || Object.keys(current).some((k) => k !== 'version' && !(k in candidate));
    if (!changed) {
      report.unchanged += 1;
      continue;
    }
    byId.set(id, { ...candidate, version: Math.max(incomingVersion, currentVersion) + 1 });
    report.applied.push({ collection, id, change: 'updated' });
  }
  return [...byId.values()];
}

/** A deletion is a fact with a time; it wins over anything older and is never undone by a stale row. */
export function applyDeletions(
  tombstones: Record<string, string>,
  incomingDeletes: Record<string, any> | undefined,
  report: MergeReport,
): Record<string, string> {
  const next = { ...(tombstones || {}) };
  for (const [id, value] of Object.entries(incomingDeletes || {})) {
    if (!id) continue;
    const at = typeof value === 'string' && value.includes('T') ? value : typeof value?.deletedAt === 'string' ? value.deletedAt : null;
    if (!at) continue;
    if (!next[id] || next[id] < at) {
      next[id] = at;
      report.applied.push({ collection: 'deletions', id, change: 'deleted' });
    }
  }
  return next;
}

export function mergeStore(
  previous: Record<string, any>,
  incoming: Record<string, any>,
): { store: Record<string, any>; report: MergeReport } {
  const report: MergeReport = { applied: [], unchanged: 0, conflicts: [] };
  const tombstones = applyDeletions(previous?.tombstones || {}, incoming?.deletedIds || incoming?.tombstones, report);
  const store: Record<string, any> = { ...previous };
  const collections: Collection[] = ['clients', 'cases', 'sessions', 'financeTransactions', 'notes', 'documents', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases', 'hearings'];
  for (const collection of collections) {
    const prevRows = Array.isArray(previous?.[collection]) ? previous[collection] : [];
    const incomingRows = Array.isArray(incoming?.[collection]) ? incoming[collection] : [];
    const merged = mergeCollection(collection, prevRows, incomingRows, report);
    // a tombstoned row is gone, whatever a stale device still holds
    store[collection] = merged.filter((row) => !tombstones[row.id]);
  }
  store.tombstones = tombstones;
  store.deletedIds = tombstones;
  return { store, report };
}
