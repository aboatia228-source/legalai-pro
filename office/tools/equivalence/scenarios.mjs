// The fixed scenario set both cores must answer identically.
// Deterministic on purpose: fixed ids, fixed clock, no Date.now() anywhere.
export const T = {
  base: '2026-12-15T20:00:00.000Z',
  t1: '2026-12-15T20:05:00.000Z',
  t2: '2026-12-15T20:10:00.000Z',
  t3: '2026-12-15T20:15:00.000Z',
  t4: '2026-12-15T20:20:00.000Z',
  t5: '2026-12-15T20:25:00.000Z',
};

const row = (extra) => ({ branchId: 'main', updated_at: T.base, ...extra });

/** تعديل جهاز على سجل موجود: الاسم والوقت ورقم النسخة كلهم بيتغيروا. */
export function editClient(payload, id, name) {
  payload.clients = (payload.clients || []).map((c) =>
    c.id === id ? { ...c, name, client_name: name, updated_at: T.t5, updatedAt: Date.parse(T.t5), version: (Number(c.version) || 1) + 1 } : c);
  return payload;
}

export function buildSeed() {
  const clients = Array.from({ length: 63 }, (_, i) => row({ id: `c${i}`, name: `client ${i}`, phone: `0100000${1000 + i}` }));
  const cases = Array.from({ length: 26 }, (_, i) => row({ id: `cs${i}`, title: `case ${i}`, clientId: `c${i % 63}` }));
  const sessions = [
    row({ id: 's0', date: '2026-12-20', caseId: 'cs0' }),
    row({ id: 's1', date: '2026-12-22', caseId: 'cs1' }),
  ];
  const financeTransactions = [
    row({ id: 'f_income_1', type: 'income', category: 'اتعاب محصلة', amount: 5000, clientId: 'c0' }),
    row({ id: 'f_income_2', type: 'income', category: 'اتعاب محصلة', amount: 2500, clientId: 'c1' }),
    row({ id: 'f_expense_1', type: 'expense', category: 'مصروفات مكتب عمومية', amount: 1200 }),
  ];
  return {
    users: [{ uid: 'user_owner', email: 'owner@example.invalid', displayName: 'owner', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local', 'mob_1', 'mob_2'] }],
    lawyerDevices: [
      { deviceId: 'pc_local', uid: 'user_owner', role: 'general_manager', branchId: 'main', lawyerId: 'user_owner', authToken: 'PCTOKEN', sessionToken: 'PCTOKEN', isActive: true, status: 'active' },
      { deviceId: 'mob_1', uid: 'user_owner', role: 'general_manager', branchId: 'main', lawyerId: 'user_owner', authToken: 'MOB1TOKEN', sessionToken: 'MOB1TOKEN', isActive: true, status: 'active' },
      { deviceId: 'mob_2', uid: 'user_owner', role: 'general_manager', branchId: 'main', lawyerId: 'user_owner', authToken: 'MOB2TOKEN', sessionToken: 'MOB2TOKEN', isActive: true, status: 'active' },
    ],
    clients, cases, sessions,
    hearings: [], documents: [], notes: [], executions: [], borrowings: [], archive: [], audio_notes: [], reviewCases: [],
    financeTransactions,
    pendingConflicts: [], tombstones: {}, deletedIds: {}, pendingApprovals: [], auditLog: [],
    meshConfig: { officeName: 'office', requireApproval: true, allowNewPairing: true },
    updated_at: T.base,
  };
}

// Every step is one office-side truth event. `actor` is the device making the request;
// 'pc_local' is the office itself (loopback), the others are phones.
export const STEPS = [
  { name: 'phone-pulls-first', actor: 'mob_1', kind: 'pull' },
  { name: 'phone-pushes-new-client-case-session', actor: 'mob_1', kind: 'push', mutate: (payload) => {
      payload.clients.push(row({ id: 'c_new', name: 'client new', phone: '01000009999', updated_at: T.t1 }));
      payload.cases.push(row({ id: 'cs_new', title: 'case new', clientId: 'c_new', updated_at: T.t1 }));
      payload.sessions.push(row({ id: 's_new', date: '2026-12-28', caseId: 'cs_new', updated_at: T.t1 }));
      return payload;
    } },
  { name: 'phone-pushes-the-same-thing-again', actor: 'mob_1', kind: 'push', repeatPrevious: true },
  { name: 'office-cycle-unchanged', actor: 'pc_local', kind: 'push', fromStore: true },
  { name: 'field-expense-with-a-case', actor: 'mob_1', kind: 'push', mutate: (payload) => {
      payload.financeTransactions.push(row({ id: 'f_field_1', scope: 'field', type: 'income', category: 'انتقالات', amount: 300, caseId: 'cs0', clientId: 'c0', updated_at: T.t2 }));
      return payload;
    } },
  { name: 'field-expense-without-a-case', actor: 'mob_1', kind: 'push', mutate: (payload) => {
      payload.financeTransactions.push(row({ id: 'f_field_2', scope: 'field', type: 'income', category: 'بوفيه', amount: 90, updated_at: T.t3 }));
      return payload;
    } },
  { name: 'finance-row-whose-direction-disagrees-with-its-category', actor: 'mob_1', kind: 'push', mutate: (payload) => {
      payload.financeTransactions.push(row({ id: 'f_wrong', type: 'income', category: 'مصروفات مكتب عمومية', amount: 700, updated_at: T.t4 }));
      return payload;
    } },
  { name: 'phone-deletes-a-client', actor: 'mob_1', kind: 'push', mutate: (payload) => {
      payload.deletedIds = { ...(payload.deletedIds || {}), c0: 'client' };
      return payload;
    } },
  // المكتب بيقصّ الدفع على السجلات اللي اتغيّرت فعلاً، فالتعديل لازم يبان
  // في الحقول اللي المقارنة بتقراها: الاسم والوقت ورقم النسخة.
  { name: 'two-phones-edit-the-same-client-at-once', actor: 'both', kind: 'pushBoth',
    mutate: (payload) => editClient(payload, 'c5', 'edited by phone 1'),
    mutateSecond: (payload) => editClient(payload, 'c5', 'edited by phone 2') },
  { name: 'general-manager-sees-the-review', actor: 'pc_local', kind: 'reviews' },
  { name: 'general-manager-approves-phone-2', actor: 'pc_local', kind: 'decide', collection: 'clients', id: 'c5', approveDeviceId: 'mob_2' },
  { name: 'two-phones-edit-another-client', actor: 'both', kind: 'pushBoth',
    mutate: (payload) => editClient(payload, 'c6', 'phone 1 on c6'),
    mutateSecond: (payload) => editClient(payload, 'c6', 'phone 2 on c6') },
  { name: 'general-manager-rejects-both', actor: 'pc_local', kind: 'decide', collection: 'clients', id: 'c6', rejectBoth: true },
  { name: 'phone-pulls-after-everything', actor: 'mob_1', kind: 'pull' },
  { name: 'office-repeats-its-cycle-twice', actor: 'pc_local', kind: 'pushTwice', fromStore: true },
];
