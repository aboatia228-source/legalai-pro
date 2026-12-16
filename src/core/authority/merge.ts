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
  /** edits that are waiting for the general manager, per device, so a device is never left believing it saved */
  underReview: Array<{ collection: Collection; id: string; deviceId: string }>;
}

export interface ReviewCandidate {
  deviceId: string;
  row: Row;
}

/**
 * Two devices editing the same record from the same base is not a tie to break.
 * Neither edit is applied; both are shown to the general manager against the office's
 * own record, and he approves one or rejects both. Nothing is resolved automatically.
 */
export interface ReviewItem {
  collection: Collection;
  id: string;
  baseVersion: number;
  baseRow: Row | null;
  candidates: ReviewCandidate[];
  status: 'open' | 'approved' | 'rejected' | 'superseded-by-office';
  decidedDeviceId?: string;
  openedAt: string;
}

export interface MergeOptions {
  /** who is writing: a device id, or 'office' for the office itself */
  deviceId?: string;
  /** the office's own edits never conflict with itself */
  isOffice?: boolean;
  /** the clock is passed in, never read here */
  at?: string;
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

/**
 * أي نسخة من صفين بتاخد مكانها. نفس القاعدة اللي الدمج الكامل بيستخدمها،
 * بس لصف واحد — عشان الجهاز مايبقاش عنده حكم تاني (وقت التحديث) غير حكم المكتب.
 */
export function decideRowWinner(
  current: Row | null | undefined,
  incoming: Row | null | undefined,
): { applyRemote: boolean; reason: 'new' | 'identical' | 'newer-version' | 'older-version' | 'same-version' } {
  if (!incoming || typeof incoming !== 'object') return { applyRemote: false, reason: 'identical' };
  if (!current) return { applyRemote: true, reason: 'new' };
  const incomingVersion = versionOf(incoming);
  const currentVersion = versionOf(current);
  const identical = Object.keys(incoming).every((k) => k === 'version' || JSON.stringify(incoming[k]) === JSON.stringify((current as Row)[k]))
    && Object.keys(current).every((k) => k === 'version' || k in incoming);
  if (identical) return { applyRemote: false, reason: 'identical' };
  if (incomingVersion > currentVersion) return { applyRemote: true, reason: 'newer-version' };
  if (incomingVersion < currentVersion) return { applyRemote: false, reason: 'older-version' };
  // نفس رقم النسخة ومحتوى مختلف = تعديلان من نفس القاعدة. المكتب بيحوّلها
  // لمراجعة؛ على الجهاز بناخد نسخة المكتب لأنه هو اللي حسمها.
  return { applyRemote: true, reason: 'same-version' };
}

/**
 * هل نستبدل صف الجهاز بنسخة المكتب؟
 *
 * القاعدة على جهاز: صف عدّله المستخدم ولسه المكتب مااعتمدوش مايتغطّاش بسحب
 * أحدث — وإلا تعديله في الميدان يختفي من الشاشة قبل ما المكتب يشوفه. الصف
 * بيتغطّى لما المكتب يرجّعه بنسخة أعلى (يعني حسمه)، أو لما المحتوى يبقى نفسه.
 */
export function decidePullApply(params: {
  local: Row | null | undefined;
  remote: Row | null | undefined;
  pendingIds?: Set<string> | string[];
}): { applyRemote: boolean; reason: 'new' | 'identical' | 'pending-local-edit' | 'newer-version' | 'older-version' | 'same-version' } {
  const pending = params.pendingIds instanceof Set ? params.pendingIds : new Set(params.pendingIds || []);
  const { local, remote } = params;
  if (!remote || typeof remote !== 'object') return { applyRemote: false, reason: 'identical' };
  const id = String((remote as Row).id || '');
  const base = decideRowWinner(local, remote);
  if (!local) return { applyRemote: true, reason: 'new' };
  if (base.reason === 'identical') return base;
  // تعديل محلي لسه مرفوع ومستني: مايتغطّاش بأي نسخة، لحد ما المكتب يحسمه
  // (والحسم بيشيل المعرّف من قائمة المنتظر في المحرّك).
  if (id && pending.has(id)) {
    return { applyRemote: false, reason: 'pending-local-edit' };
  }
  return base;
}

/** A deletion is a fact with a time; it wins over anything older and is never undone by a stale row. */
export function applyDeletions(
  tombstones: Record<string, any>,
  incomingDeletes: Record<string, any> | undefined,
  report: MergeReport,
  now: string = '1970-01-01T00:00:00.000Z',
): Record<string, any> {
  const next: Record<string, any> = { ...(tombstones || {}) };
  const isTimestamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);
  for (const [id, value] of Object.entries(incomingDeletes || {})) {
    if (!id) continue;
    // الحذف ممكن يوصل بثلاث أشكال: وقت، أو { deletedAt }, أو اسم نوع بس («client»)
    // — والتلاتة معناهم واحد: السجل ده اتحذف. اللي مالوش وقت بياخد وقت العملية.
    const at = isTimestamp(value) ? value
      : isTimestamp(value?.deletedAt) ? value.deletedAt
      : isTimestamp(value?.deleted_at) ? value.deleted_at
      : isTimestamp(value?.at) ? value.at
      : now;
    if (!at) continue;
    // بنحفظ الحذف بالشكل اللي وصل بيه لو كان كائن (فيه type/deletedAt)، عشان
    // اللي بيقرا الـtombstone يلاقي نفس اللي كان بيلاقيه قبل كده.
    const stored: any = value && typeof value === 'object' && !Array.isArray(value)
      ? { ...value, deletedAt: value.deletedAt || at }
      : typeof value === 'string' && !isTimestamp(value)
        ? { id, type: 'record', deletedAt: at, updatedAt: at }
        : at;
    const prevAt = typeof next[id] === 'object' ? (next[id] as any)?.deletedAt : next[id];
    if (!prevAt || prevAt < at) {
      next[id] = stored as any;
      report.applied.push({ collection: 'deletions', id, change: 'deleted' });
    }
  }
  return next;
}

export function mergeStore(
  previous: Record<string, any>,
  incoming: Record<string, any>,
  options: MergeOptions = {},
): { store: Record<string, any>; report: MergeReport } {
  const report: MergeReport = { applied: [], unchanged: 0, conflicts: [], underReview: [] };
  const at = options.at || '1970-01-01T00:00:00.000Z';
  const reviews: ReviewItem[] = Array.isArray(previous?.reviews) ? previous.reviews.map((r: ReviewItem) => ({ ...r, candidates: [...(r.candidates || [])] })) : [];
  const editBases: Record<string, { version: number; row: Row | null; deviceId: string }> =
    previous?.editBases && typeof previous.editBases === 'object' ? { ...previous.editBases } : {};
  const tombstones = applyDeletions(previous?.tombstones || {}, incoming?.deletedIds || incoming?.tombstones, report, at);
  const store: Record<string, any> = { ...previous };
  const collections: Collection[] = ['clients', 'cases', 'sessions', 'financeTransactions', 'notes', 'documents', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases', 'hearings'];
  for (const collection of collections) {
    const prevRows = Array.isArray(previous?.[collection]) ? previous[collection] : [];
    const incomingRows = Array.isArray(incoming?.[collection]) ? incoming[collection] : [];
    const openReviewFor = (id: string) => reviews.find((r) => r.collection === collection && r.id === id && r.status === 'open');
    const device = String(options.deviceId || '');
    const fromDevice = Boolean(device) && !options.isOffice;

    // a device editing a record that already has an open review joins that review; it is not applied
    const deferred: Row[] = [];
    const passable: Row[] = [];
    for (const raw of incomingRows) {
      if (!raw || typeof raw.id !== 'string') continue;
      const open = openReviewFor(raw.id);
      if (open && fromDevice) {
        const candidate = decideDirection(raw, open.baseRow);
        if (!open.candidates.some((c) => c.deviceId === device)) {
          open.candidates.push({ deviceId: device, row: candidate });
        }
        report.underReview.push({ collection, id: raw.id, deviceId: device });
        deferred.push(raw);
        continue;
      }
      if (!open && fromDevice) {
        // is this a competing edit of a row another device already changed from the same base?
        const base = editBases[`${collection}:${raw.id}`];
        const current = prevRows.find((r) => r.id === raw.id);
        const incomingVersion = versionOf(raw);
        if (base && current && base.deviceId !== device && incomingVersion === base.version && versionOf(current) > base.version) {
          const currentCandidate = current;
          const candidate = decideDirection(raw, base.row);
          reviews.push({
            collection, id: raw.id, baseVersion: base.version, baseRow: base.row,
            candidates: [{ deviceId: base.deviceId, row: currentCandidate }, { deviceId: device, row: candidate }],
            status: 'open', openedAt: at,
          });
          // neither edit stands: the office record goes back to the base it had
          if (base.row) {
            const idx = prevRows.findIndex((r) => r.id === raw.id);
            if (idx >= 0) prevRows[idx] = base.row; else prevRows.push(base.row);
          }
          report.underReview.push({ collection, id: raw.id, deviceId: base.deviceId });
          report.underReview.push({ collection, id: raw.id, deviceId: device });
          deferred.push(raw);
          continue;
        }
      }
      passable.push(raw);
    }

    const merged = mergeCollection(collection, prevRows, passable, report);
    // الحذف بيتسجّل على الصف نفسه (زي ما الواجهة بتقراه) وفي الـtombstone في نفس
    // الوقت: الصف بيفضل موجود ومعلَّم محذوف، فمفيش دفع قديم بيرجّعه.
    store[collection] = merged.map((row) => {
      const raw = tombstones[row.id];
      const at = typeof raw === 'object' && raw ? raw.deletedAt : raw;
      if (!at) return row;
      if (row.is_deleted === true && row.isDeleted === true && row.deletedAt === at) return row;
      return { ...row, is_deleted: true, isDeleted: true, deletedAt: at };
    });

    // remember the base each device edit started from, so a competing edit can be put back
    if (fromDevice) {
      for (const raw of passable) {
        if (!raw || typeof raw.id !== 'string') continue;
        const before = (previous?.[collection] || []).find((r: Row) => r.id === raw.id) || null;
        if (before) editBases[`${collection}:${raw.id}`] = { version: versionOf(before), row: before, deviceId: device };
      }
    }
    // the office's own edit is not a conflict with itself: it settles any open review
    if (options.isOffice) {
      for (const raw of incomingRows) {
        if (!raw || typeof raw.id !== 'string') continue;
        const open = openReviewFor(raw.id);
        if (open) open.status = 'superseded-by-office';
      }
    }
    void deferred;
  }
  store.tombstones = tombstones;
  // deletedIds بيفضل خريطة id → وقت زي ما الواجهة بتقراه، والtombstones فيها التفاصيل.
  store.deletedIds = Object.fromEntries(
    Object.entries(tombstones).map(([id, v]: [string, any]) => [id, v && typeof v === 'object' ? v.deletedAt : v]),
  );
  store.reviews = reviews;
  store.editBases = editBases;
  return { store, report };
}

/** The general manager's decision. One of the candidates is applied exactly as it was, or neither is. */
export function decideReview(
  store: Record<string, any>,
  collection: Collection,
  id: string,
  decision: { approveDeviceId: string } | { rejectBoth: true },
): { store: Record<string, any>; item: ReviewItem | null } {
  const next = { ...store, reviews: (store.reviews || []).map((r: ReviewItem) => ({ ...r, candidates: [...(r.candidates || [])] })) };
  const item: ReviewItem | undefined = next.reviews.find((r: ReviewItem) => r.collection === collection && r.id === id && r.status === 'open');
  if (!item) return { store, item: null };
  const rows: Row[] = Array.isArray(next[collection]) ? [...next[collection]] : [];
  const idx = rows.findIndex((r) => r.id === id);
  if ('approveDeviceId' in decision) {
    const chosen = item.candidates.find((c) => c.deviceId === decision.approveDeviceId);
    if (!chosen) return { store, item: null };
    const applied = { ...chosen.row, version: item.baseVersion + 1 };
    if (idx >= 0) rows[idx] = applied; else rows.push(applied);
    item.status = 'approved';
    item.decidedDeviceId = decision.approveDeviceId;
  } else {
    if (idx >= 0) {
      if (item.baseRow) rows[idx] = item.baseRow; else rows.splice(idx, 1);
    }
    item.status = 'rejected';
  }
  next[collection] = rows;
  return { store: next, item };
}
