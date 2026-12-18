import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FloatingLegalRobot from '../src/components/FloatingLegalRobot';

const clients: any = [{ id: 'c1', name: 'السيد عبد الغفار السيدين' }, { id: 'c2', name: 'محمد إبراهيم الشرقاوي' }];
const cases: any = [
  { id: 'k1', no: '7716', client: 'السيد عبد الغفار السيدين', court: 'محكمة بنقاض', sub: 'تجاري', opp: 'شركة النور' },
  { id: 'k2', no: '9270', client: 'محمد إبراهيم الشرقاوي', court: 'محكمة بنقاض', sub: 'أسرة', opp: '—' },
];
const sessions: any = [
  { id: 's1', date: '2026-12-16', no: '7716', client: 'السيد عبد الغفار السيدين', court: 'محكمة بنقاض', action: 'مرافعة' },
];
const financeTransactions: any = [
  { id: 'f1', type: 'income', amount: 25000, date: '2026-12-10' },
  { id: 'f2', type: 'expense', amount: 3450, date: '2026-12-12', scope: 'field' },
];
const props: any = {
  onNavigateTab: () => {}, onOpenCaseModal: () => {}, onOpenClientModal: () => {},
  onOpenSessionModal: () => {}, onOpenTransactionModal: () => {},
  clients, cases, sessions, executions: [], notes: [], documents: [],
  financeTransactions, activeTab: 'dashboard', officeName: 'مكتب المحامي', userName: 'المحامي',
};
process.stdout.write(renderToStaticMarkup(React.createElement(FloatingLegalRobot, props)));
