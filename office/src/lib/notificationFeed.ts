/**
 * الإشعارات اللي بتعدي في الشريط المتحرك تحت الهيدر — مكان واحد لبناء نصها.
 * الشريط بيعرضها واحدة ورا التانية، والضغط عليها بيفتح اللي هي عنه.
 */
import type { PendingApprovalItem, Session } from '../types';

export interface TickerNotice {
  id: string;
  text: string;
  kind: 'approval' | 'session';
  sessionId?: string;
  sessionDate?: string;
}

const localDay = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export function buildTickerNotices(input: {
  sessions: Session[];
  pendingApprovals?: PendingApprovalItem[];
  now?: Date;
  limit?: number;
}): TickerNotice[] {
  const now = input.now || new Date();
  const today = localDay(now);
  const tomorrow = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const notices: TickerNotice[] = [];

  // التعديلات المستنية قرار المكتب أولاً: دي اللي محتاجة فعل منه.
  for (const item of input.pendingApprovals || []) {
    if (!item || item.status !== 'pending_review') continue;
    const who = item.lawyerName ? ` — من ${item.lawyerName}` : '';
    notices.push({
      id: `approval:${item.id}`,
      kind: 'approval',
      text: `تعديل مستني اعتمادك: ${item.summary}${who}`,
    });
  }

  const timeOf = (s: Session): string => String((s as unknown as { time?: string }).time || '');
  const upcoming = (input.sessions || [])
    .filter((s) => s && (s.date === today || s.date === tomorrow))
    .sort((a, b) => `${a.date} ${timeOf(a)}`.localeCompare(`${b.date} ${timeOf(b)}`));
  for (const session of upcoming) {
    const when = session.date === today ? 'اليوم' : 'بكره';
    const time = timeOf(session) ? ` ${timeOf(session)}` : '';
    const place = session.court ? ` — ${session.court}` : '';
    notices.push({
      id: `session:${session.id}`,
      kind: 'session',
      sessionId: session.id,
      sessionDate: session.date,
      text: `جلسة ${when}${time} — ${session.client || 'موكل'}${place}`,
    });
  }

  const limit = input.limit ?? 12;
  return notices.slice(0, limit);
}
