import { Client, Session, CaseItem, ExecutionItem, BorrowItem, LawyerProfile, FinanceTransaction } from '../types';

export const DEFAULT_LAWYER_PROFILE: LawyerProfile = {
  name: '',
  title: '',
  union: '',
  national: '',
  phone: '',
  address: '',
};

export const DEFAULT_CLIENTS: Client[] = [];
export const DEFAULT_SESSIONS: Session[] = [];
export const DEFAULT_CASES: CaseItem[] = [];
export const DEFAULT_EXECUTION: ExecutionItem[] = [];
export const DEFAULT_BORROWING: BorrowItem[] = [];
export const DEFAULT_FINANCE_TRANSACTIONS: FinanceTransaction[] = [];
