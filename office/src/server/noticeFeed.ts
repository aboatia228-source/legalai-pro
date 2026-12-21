import { canAccessModule, isFullAccessRole, scopeToBranch, type RoleProfile } from '../auth/roles';

export type NoticeItem =
  | { id: string; kind: 'session'; date: string; sessionId: string; title: string; body: string }
  | { id: string; kind: 'approvals'; date: string; count: number; title: string; body: string };

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
function cairoDay(now: Date) {
  const parts = day.formatToParts(now);
  return ['year', 'month', 'day'].map((part) => parts.find((p) => p.type === part)?.value).join('-');
}
function parseStamp(value: unknown) {
  const n = typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value)) ? Number(value) : Date.parse(String(value || ''));
  return Number.isFinite(n) ? n : 0;
}
function idOf(value: unknown) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9-_.:]{1,128}$/.test(id) ? id : '';
}

// Deliberately no client names, case numbers, court names, legal facts or document content.
// These rows can go to the system shade even when the phone is locked.
export function makeNoticeFeed(store: any, profile: RoleProfile, now = new Date()): NoticeItem[] {
  const today = cairoDay(now);
  const addOne = new Date(`${today}T00:00:00Z`);
  addOne.setUTCDate(addOne.getUTCDate() + 1);
  const tomorrow = addOne.toISOString().slice(0, 10);
  const sessions = (Array.isArray(store?.sessions) ? store.sessions : (Array.isArray(store?.hearings) ? store.hearings : []));
  const items: NoticeItem[] = [];
  const seen = new Set<string>();
  if (canAccessModule(profile, 'calendar-sessions')) {
    const scoped = scopeToBranch<Record<string, any> & { branchId?: string }>(sessions.filter(Boolean).map((s: any) => ({ ...s, branchId: s.branchId || s.branch_id || null })), profile);
    for (const session of scoped) {
      if (session.isDeleted || session.is_deleted || session.isArchived || session.is_archived ||
        ['pending_review', 'rejected'].includes(session.approval_status) || ['ملغاة', 'تمت', 'canceled', 'completed'].includes(session.status)) continue;
      const id = idOf(session.id || session.uuid);
      const date = String(session.date || session.session_date || '').slice(0, 10);
      if (!id || seen.has(id) || (date !== today && date !== tomorrow)) continue;
      const tomb = store.tombstones?.[id];
      if (tomb && (!tomb.type || ['session', 'hearing', 'record'].includes(String(tomb.type))) &&
        parseStamp(tomb.updatedAt || tomb.deletedAt || tomb.deleted_at || tomb) >= parseStamp(session.updatedAt || session.updated_at)) continue;
      seen.add(id);
      const isToday = date === today;
      items.push({ id: `session:${id}:${date}:${isToday ? 'today' : 'tomorrow'}`, kind: 'session', date, sessionId: id,
        title: isToday ? 'عندك جلسة النهارده' : 'عندك جلسة بكرة', body: 'افتح البرنامج لمراجعة تفاصيل الجلسة.' });
    }
  }
  if (isFullAccessRole(profile?.role) && canAccessModule(profile, 'mesh-sync')) {
    const approvals = (Array.isArray(store?.pendingApprovals) ? store.pendingApprovals : [])
      .filter((row: any) => row?.status === 'pending_review' && idOf(row.id));
    if (approvals.length) {
      const latest = [...approvals].sort((a, b) => parseStamp(b.submittedAt) - parseStamp(a.submittedAt) || String(b.id).localeCompare(a.id))[0];
      items.unshift({ id: `approvals:${idOf(latest.id)}`, kind: 'approvals', date: today, count: approvals.length,
        title: 'فيه طلبات محتاجة اعتماد', body: 'افتح لوحة الاعتمادات في البرنامج.' });
    }
  }
  return items.slice(0, 70);
}
