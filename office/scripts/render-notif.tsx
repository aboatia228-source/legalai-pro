import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TopNavbar } from '../src/components/TopNavbar';

const profile: any = { name: 'المحامي', role: 'general_manager', branchId: 'main', uid: 'u1', email: 'a@b.c' };
const sessions: any = [
  { id: 's1', date: '2026-12-16', no: '7716', client: 'السيد عبد الغفار السيدين', court: 'محكمة بنقاض — محكمة اسرة بنقاض', action: 'توقيع بصحيفة الدعوى', time: '10:30' },
  { id: 's2', date: '2026-12-15', no: '9270', client: 'محمد إبراهيم عبد الرحمن الشرقاوي', court: 'محكمة بنقاض', action: 'مرافعة', time: '09:00' },
];
const approaching: any = sessions.map((sess: any, i: number) => ({
  session: sess,
  hoursLeft: i === 0 ? 20 : 3,
  isToday: i === 1,
  isTomorrow: i === 0,
  formattedTimeText: sess.time,
}));
const approvals: any = [
  { id: 'a1', entityType: 'client', summary: 'تعديل بيانات موكل — السيد عبد الغفار السيدين', lawyerName: 'أ/ محمد عطية' },
  { id: 'a2', entityType: 'case', summary: 'قضية جديدة — 1452 لسنة 2026', lawyerName: 'أ/ محمد عطية' },
];

const props: any = {
  clients: [], cases: [], documents: [], sessions, executions: [], profile,
  themeMode: 'light', onToggleTheme: () => {},
  onOpenClientModal: () => {}, onOpenCaseModal: () => {}, onOpenSessionModal: () => {},
  onOpenExecutionModal: () => {}, onOpenBorrowModal: () => {}, onOpenClientDossier: () => {},
  onSendWhatsAppSummary: () => {}, approachingSessions: approaching, pendingApprovals: approvals,
  onNavigateToApprovals: () => {}, roleProfile: profile, syncStatus: 'synced', lastSyncTime: '١٠:٣٠ ص',
};
const html = renderToStaticMarkup(React.createElement(TopNavbar, props));
process.stdout.write(html);
