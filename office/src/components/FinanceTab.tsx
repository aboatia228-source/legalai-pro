import React, { useState, useMemo, useEffect } from 'react';
import { formatNumber } from '../lib/format';
import { computeFinanceTotals, computeClientBalance, toAmount } from '../lib/financeTotals';
import {
  Plus,
  ArrowDownLeft,
  ArrowUpRight,
  Receipt,
  Search,
  CheckCircle2,
  AlertCircle,
  User,
  Printer,
  Edit3,
  Trash2,
  Coins,
  Wallet,
  TrendingUp,
  Check,
  X,
  Scale,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { CATEGORY_CONSULTATION_FEES, CaseItem, Client, ClientSettlementRecord, FinanceTransaction, LawyerProfile, TransactionType } from '../types';
import { getCaseClientsList, normalizePartyName } from '../lib/folderUtils';
import { PaginationControls } from './PaginationControls';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { DataTableContainer } from './ui/DataTableContainer';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';

const PAGE_SIZE = 50;

interface Props {
  clients?: Client[];
  cases?: CaseItem[];
  profile?: LawyerProfile;
  transactions?: FinanceTransaction[];
  agreedFees?: Record<string, number>;
  clientAgreedFees?: Record<string, number>;
  settlements?: Record<string, ClientSettlementRecord>;
  clientSettlements?: Record<string, ClientSettlementRecord>;
  onSaveTransaction?: (transaction: FinanceTransaction) => void;
  onDeleteTransaction?: (id: string) => void;
  onUpdateAgreedFee: (clientId: string, amount: number) => void;
  onToggleSettlement: (clientId: string, isSettled: boolean, notes?: string) => void;
  onOpenTransactionModal?: (initialType?: TransactionType, clientId?: string, editing?: FinanceTransaction | null) => void;
  onOpenAddTransaction?: (type: TransactionType, clientId?: string) => void;
  onEditTransaction?: (tx: FinanceTransaction) => void;
  /** المدير العام بس: الحذف من كارت التليفون (والرفض من المصدر للباقي). */
  canManageRecords?: boolean;
  onOpenStatementModal?: (client: Client, receiptTx?: FinanceTransaction | null) => void;
  onPrintStatement?: (client: Client) => void;
  onPrintReceipt?: (tx: FinanceTransaction) => void;
  onOpenClientDossier?: (client: Client) => void;
  onNotify?: (msg: string) => void;
}

export const FinanceTab: React.FC<Props> = ({
  clients = [],
  cases = [],
  profile,
  transactions = [],
  agreedFees = {},
  clientAgreedFees,
  settlements = {},
  clientSettlements,
  onSaveTransaction,
  onDeleteTransaction,
  onUpdateAgreedFee,
  onToggleSettlement,
  onOpenTransactionModal,
  onOpenAddTransaction,
  onEditTransaction,
  canManageRecords = false,
  onOpenStatementModal,
  onPrintStatement,
  onPrintReceipt,
  onOpenClientDossier,
  onNotify,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  const [activeSubTab, setActiveSubTab] = useState<'clients-accounts' | 'transactions-ledger' | 'analytics'>('clients-accounts');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense'>('all');
  const [filterSettlement, setFilterSettlement] = useState<'all' | 'settled' | 'pending'>('all');
  const [deletingTxId, setDeletingTxId] = useState<string | null>(null);
  const [accountsPage, setAccountsPage] = useState(0);
  const [transactionsPage, setTransactionsPage] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  
  // Safe resolution of data objects
  const resolvedAgreedFees = clientAgreedFees || agreedFees || {};
  const resolvedSettlements = clientSettlements || settlements || {};
  const activeTransactions = useMemo(() => transactions.filter((tx) => !tx.isDeleted), [transactions]);

  const handleOpenTransaction = (type?: TransactionType, clientId?: string, editing?: FinanceTransaction | null) => {
    if (editing && onEditTransaction) {
      onEditTransaction(editing);
    } else if (onOpenAddTransaction && type) {
      onOpenAddTransaction(type, clientId);
    } else if (onOpenTransactionModal) {
      onOpenTransactionModal(type, clientId, editing);
    }
  };

  const handleOpenStatement = (client: Client, receiptTx?: FinanceTransaction | null) => {
    if (receiptTx && onPrintReceipt) {
      onPrintReceipt(receiptTx);
    } else if (onPrintStatement) {
      onPrintStatement(client);
    } else if (onOpenStatementModal) {
      onOpenStatementModal(client, receiptTx);
    }
  };

  const notify = (msg: string) => {
    if (onNotify) onNotify(msg);
  };

  // Editing inline fee modal state
  const [editingFeeClient, setEditingFeeClient] = useState<Client | null>(null);
  const [feeInput, setFeeInput] = useState<string>('');

  // 1. Overall Calculations
  // الحساب من الدالة الواحدة — نفس الرقم على كل شاشة.
  const financeTotals = useMemo(() => computeFinanceTotals(activeTransactions), [activeTransactions]);
  const totalIncome = financeTotals.income;

  const totalExpense = financeTotals.expense;

  const netBalance = totalIncome - totalExpense;


  // Calculate client accounts summary
  const clientAccountsData = useMemo(() => {
    const transactionsByClientId = new Map<string, Map<string, FinanceTransaction>>();
    const transactionsByClientName = new Map<string, Map<string, FinanceTransaction>>();
    activeTransactions.forEach((tx, index) => {
      const transactionKey = tx.id || `transaction-${index}`;
      const addToMap = (map: Map<string, Map<string, FinanceTransaction>>, key: string) => {
        if (!key) return;
        const records = map.get(key) || new Map<string, FinanceTransaction>();
        records.set(transactionKey, tx);
        map.set(key, records);
      };
      addToMap(transactionsByClientId, String(tx.clientId || ''));
      addToMap(transactionsByClientName, normalizePartyName(tx.clientName));
    });

    const caseCountsByClient = new Map<string, number>();
    cases.filter((caseItem) => !caseItem.isDeleted).forEach((caseItem) => {
      const names = new Set(getCaseClientsList(caseItem).map((party) => normalizePartyName(party.name)).filter(Boolean));
      names.forEach((name) => caseCountsByClient.set(name, (caseCountsByClient.get(name) || 0) + 1));
    });

    return clients.filter((client) => !client.isDeleted).map((c) => {
      const clientTx = new Map([
        ...(transactionsByClientId.get(c.id)?.entries() || []),
        ...(transactionsByClientName.get(normalizePartyName(c.name))?.entries() || []),
      ]).values();
      const clientTransactionList = Array.from(clientTx);
      // نفس حساب كشف الحساب بالحرف: دالة واحدة، ومفيش جمع محلي تاني.
      const settlementRecord = resolvedSettlements[c.id];
      const clientBalance = computeClientBalance({
        agreedFees: resolvedAgreedFees[c.id],
        rows: clientTransactionList,
        isSettled: settlementRecord?.isSettled === true,
      });
      const paid = clientBalance.paid;
      const expenses = clientBalance.expenses;
      const agreed = clientBalance.agreed;
      const remaining = clientBalance.remaining;
      const credit = clientBalance.credit;
      const isSettled = clientBalance.settled;

      return {
        client: c,
        agreed,
        paid,
        expenses,
        remaining,
        credit,
        isSettled,
        settlementRecord,
        transactionsCount: clientTransactionList.filter((tx) => tx.type === 'income').length,
        casesCount: caseCountsByClient.get(normalizePartyName(c.name)) || 0,
      };
    });
  }, [clients, activeTransactions, resolvedAgreedFees, resolvedSettlements, cases]);

  // Outstanding receivables
  const totalAgreedAll = useMemo(() => {
    return clientAccountsData.reduce((sum, ca) => sum + ca.agreed, 0);
  }, [clientAccountsData]);

  const totalOutstanding = useMemo(() => {
    return clientAccountsData
      .filter((ca) => !ca.isSettled)
      .reduce((sum, ca) => sum + ca.remaining, 0);
  }, [clientAccountsData]);

  const settledClientsCount = useMemo(() => {
    return clientAccountsData.filter((ca) => ca.isSettled).length;
  }, [clientAccountsData]);

  const collectionRate = totalAgreedAll > 0 
    ? Math.min(100, Math.round((totalIncome / totalAgreedAll) * 100)) 
    : 0;

  // Filtered Client Accounts
  const filteredClientAccounts = useMemo(() => {
    return clientAccountsData.filter((ca) => {
      const matchesSearch = 
        ca.client.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        ca.client.phone.includes(searchQuery) ||
        (ca.client.poa && ca.client.poa.includes(searchQuery));
      
      if (!matchesSearch) return false;

      if (filterSettlement === 'settled') return ca.isSettled;
      if (filterSettlement === 'pending') return !ca.isSettled;

      return true;
    });
  }, [clientAccountsData, searchQuery, filterSettlement]);

  // Filtered Transactions
  const filteredTransactions = useMemo(() => {
    return activeTransactions.filter((t) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch = 
        (t.clientName && t.clientName.toLowerCase().includes(q)) ||
        (t.receiptNo && t.receiptNo.toLowerCase().includes(q)) ||
        (t.caseNo && t.caseNo.toLowerCase().includes(q)) ||
        (t.notes && t.notes.toLowerCase().includes(q)) ||
        (t.description && t.description.toLowerCase().includes(q)) ||
        (t.created_by && t.created_by.toLowerCase().includes(q)) ||
        (t.category || '').toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (filterType === 'income' && t.type !== 'income') return false;
      if (filterType === 'expense' && t.type !== 'expense') return false;

      return true;
    }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [activeTransactions, searchQuery, filterType]);

  // المصروفات الميدانية الواردة من التليفون فقط: بنعتمد على علامة الجهاز
  // (device_type = mobile) أو وجود رقم إيصال، مش على مجرد إن الحركة بدون موكل،
  // وإلا أي مصروف مكتبي عام (إيجار/مرتبات) كان بيتحسب مصروف ميداني بالغلط.
  const incomingFieldExpenses = useMemo(() => {
    return activeTransactions.filter((t) => {
      if (t.type !== 'expense') return false;
      const isFieldScoped = (t as any).scope === 'field';
      const isMobile = (t as any).device_type === 'mobile';
      const hasReceipt = Boolean(String((t as any).receiptNo || (t as any).receipt_no || '').trim());
      return isFieldScoped || isMobile || hasReceipt;
    });
  }, [activeTransactions]);

  const totalIncomingFieldExpenses = useMemo(() => {
    return incomingFieldExpenses.reduce((sum, t) => sum + toAmount(t.amount), 0);
  }, [incomingFieldExpenses]);

  const fieldExpenseCategoryBreakdown = useMemo(() => {
    const counts = new Map<string, { amount: number; count: number }>();
    incomingFieldExpenses.forEach((t) => {
      const cat = String(t.category || 'أخرى').trim() || 'أخرى';
      const prev = counts.get(cat) || { amount: 0, count: 0 };
      counts.set(cat, { amount: prev.amount + toAmount(t.amount), count: prev.count + 1 });
    });
    return Array.from(counts.entries())
      .map(([category, info]) => ({ category, ...info }))
      .sort((a, b) => b.amount - a.amount);
  }, [incomingFieldExpenses]);

  // المصروفات الميدانية مجمّعة على اللي سجّلها: كل مساعد بيبان باسمه ومجموعه،
  // عشان المكتب يشوف مين صرف كام ويقدر يشيل أي بند غلط.
  const fieldExpensesByUser = useMemo(() => {
    const groups = new Map<string, { name: string; amount: number; count: number }>();
    incomingFieldExpenses.forEach((t: any) => {
      const name =
        String(t.created_by || t.created_by_name || t.submitted_by_lawyer_name || t.device_name || '').trim() ||
        'غير معروف';
      const prev = groups.get(name) || { name, amount: 0, count: 0 };
      groups.set(name, { name, amount: prev.amount + toAmount(t.amount), count: prev.count + 1 });
    });
    return Array.from(groups.values()).sort((a, b) => b.amount - a.amount);
  }, [incomingFieldExpenses]);

  // مطابقة الحساب: المقبوضات ناقص المصروفات (والمصروفات الميدانية جوّاها) لازم
  // يساوي رصيد الخزينة بالجنيه. لو فيه أي فرق بيظهر بالاسم والقيمة بدل ما يتسرب.
  const reconciliationGap = totalIncome - totalExpense - netBalance;

  const accountsPageCount = Math.max(1, Math.ceil(filteredClientAccounts.length / PAGE_SIZE));
  const transactionPageCount = Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));
  const visibleAccounts = filteredClientAccounts.slice(accountsPage * PAGE_SIZE, (accountsPage + 1) * PAGE_SIZE);
  const visibleTransactions = filteredTransactions.slice(transactionsPage * PAGE_SIZE, (transactionsPage + 1) * PAGE_SIZE);

  useEffect(() => setAccountsPage((page) => Math.min(page, accountsPageCount - 1)), [accountsPageCount]);
  useEffect(() => setTransactionsPage((page) => Math.min(page, transactionPageCount - 1)), [transactionPageCount]);

  // Handle setting agreed fee
  const handleSaveFee = () => {
    if (!editingFeeClient) return;
    const amount = parseFloat(feeInput);
    if (isNaN(amount) || amount < 0) {
      notify('⚠️ يرجى إدخال مبلغ صحيح أكبر من أو يساوي الصفر');
      return;
    }
    onUpdateAgreedFee(editingFeeClient.id, amount);
    setEditingFeeClient(null);
    notify(`✅ تم حفظ الاتفاق المالي للأتعاب للموكل: ${editingFeeClient.name}`);
  };

  return (
    <>
      <PendingApprovalNotice ids={pendingApprovalIds} className="mx-3 mt-2" />
      <WorkspaceCardShell
        isFullscreen={isFullscreen}
        onCloseFullscreen={() => setIsFullscreen(false)}
      >
        <div className={isFullscreen ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : 'flex flex-col'} dir="rtl">
          <SectionHeaderBar
            icon={<Coins className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
            title="سجل الدخل وحسابات الموكلين والتصفية المالية"
            subtitle="متابعة دقيقة للأتعاب المقبوضة، المصروفات القضائية، متبقيات الموكلين، والتصفية المالية المعتمدة"
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
            extraActions={
              <>
                <button
                  onClick={() => handleOpenTransaction('income')}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-emerald-700 to-emerald-800 hover:from-emerald-600 hover:to-emerald-700 text-white font-extrabold rounded-xl text-xs transition-all shadow-[0_0_12px_rgba(16,185,129,0.3)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ArrowDownLeft className="w-4 h-4" />
                  <span>+ سند قبض / دخل (أتعاب)</span>
                </button>

                <button
                  onClick={() => handleOpenTransaction('expense')}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 font-bold rounded-xl text-xs transition-all border border-rose-400/30 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>+ سند صرف (مصروفات قضائية)</span>
                </button>
              </>
            }
          />

          {/* 2. Top Financial KPI Cards */}
          {!isFullscreen && (
            <div className="shrink-0 grid grid-cols-2 md:grid-cols-5 gap-3 px-4 pt-3">
        {/* Total Income */}
        <div className="p-4.5 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-lg text-center relative overflow-hidden group">
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-xs mb-1">
            <ArrowDownLeft className="w-4 h-4 text-emerald-500 group-hover:scale-110 transition-transform" />
            <span className="font-bold">إجمالي المقبوضات (الدخل)</span>
          </div>
          <span className="text-xl md:text-2xl font-black text-emerald-700 dark:text-emerald-300 block font-mono">
            {formatNumber(totalIncome)} <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">ج.م</span>
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
            {activeTransactions.filter((t) => t.type === 'income').length} عملية قبض
          </span>
        </div>

        {/* Total Expenses */}
        <div className="p-4.5 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-lg text-center relative overflow-hidden group">
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-xs mb-1">
            <ArrowUpRight className="w-4 h-4 text-rose-500 group-hover:scale-110 transition-transform" />
            <span className="font-bold">المصروفات والرسوم</span>
          </div>
          <span className="text-xl md:text-2xl font-black text-rose-600 dark:text-rose-400 block font-mono">
            {formatNumber(totalExpense)} <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">ج.م</span>
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
            {activeTransactions.filter((t) => t.type === 'expense').length} عملية صرف
          </span>
        </div>

        {/* Net Profit */}
        <div className="p-4.5 liquid-glass liquid-glass-card rounded-2xl border border-amber-500/20 shadow-lg text-center relative overflow-hidden group">
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-xs mb-1">
            <Wallet className="w-4 h-4 text-amber-500 group-hover:scale-110 transition-transform" />
            <span className="font-bold">صافي رصيد الخزينة</span>
          </div>
          <span className={`text-xl md:text-2xl font-black block font-mono ${netBalance >= 0 ? 'text-amber-500 dark:text-amber-400' : 'text-rose-500'}`}>
            {formatNumber(netBalance)} <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">ج.م</span>
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
            {netBalance >= 0 ? 'فائض نقدي متاح' : 'عجز بالخزينة'}
          </span>
        </div>

        {/* مطابقة الحساب */}
        <div className="p-4 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-lg md:col-span-2">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">مطابقة الحساب</span>
            <span className={`px-2.5 py-0.5 rounded-lg text-[10.5px] font-bold border ${reconciliationGap === 0 ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'}`}>
              {reconciliationGap === 0 ? 'مطابق' : `فرق: ${formatNumber(reconciliationGap)} ج.م`}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2 rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10">
              <p className="text-slate-500 dark:text-slate-400">المقبوضات</p>
              <p className="font-mono font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{formatNumber(totalIncome)}</p>
            </div>
            <div className="p-2 rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10">
              <p className="text-slate-500 dark:text-slate-400">المصروفات</p>
              <p className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">{formatNumber(totalExpense)}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">منها ميدانية: {formatNumber(totalIncomingFieldExpenses)}</p>
            </div>
            <div className="p-2 rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10">
              <p className="text-slate-500 dark:text-slate-400">الرصيد المتبقي</p>
              <p className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">{formatNumber(netBalance)}</p>
            </div>
            <div className="p-2 rounded-xl bg-white/[0.04] border border-slate-200/60 dark:border-white/10">
              <p className="text-slate-500 dark:text-slate-400">الفرق</p>
              <p className={`font-mono font-bold tabular-nums ${reconciliationGap === 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400'}`}>{formatNumber(reconciliationGap)}</p>
            </div>
          </div>
        </div>

        {/* Outstanding Receivables */}
        <div className="p-4.5 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-lg text-center relative overflow-hidden group">
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-xs mb-1">
            <AlertCircle className="w-4 h-4 text-sky-500 group-hover:scale-110 transition-transform" />
            <span className="font-bold">متبقي بذمة الموكلين</span>
          </div>
          <span className="text-xl md:text-2xl font-black text-sky-600 dark:text-sky-400 block font-mono">
            {formatNumber(totalOutstanding)} <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">ج.م</span>
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
            مستحقات معلقة قيد السداد
          </span>
        </div>

        {/* Settlement & Collection Progress */}
        <div className="p-4.5 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-lg text-center col-span-2 md:col-span-1 group">
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-xs mb-1">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 group-hover:scale-110 transition-transform" />
            <span className="font-bold">التصفية والتحصيل</span>
          </div>
          <div className="flex items-center justify-center gap-1">
            <span className="text-xl md:text-2xl font-black text-slate-900 dark:text-slate-100 font-mono">
              {settledClientsCount} / {clients.length}
            </span>
            <span className="text-xs font-bold text-emerald-500 font-mono">
              ({collectionRate}%)
            </span>
          </div>
          <div className="w-full bg-slate-200 dark:bg-white/10 h-1.5 rounded-full overflow-hidden mt-1.5">
            <div 
              className="bg-emerald-500 h-full transition-all duration-500 rounded-full"
              style={{ width: `${collectionRate}%` }}
            />
          </div>
        </div>
      </div>
      )}

      {/* 3. Sub-Navigation Tabs */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-white/10 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveSubTab('clients-accounts')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeSubTab === 'clients-accounts'
                ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/10'
            }`}
          >
            <User className="w-4 h-4" />
            <span>حسابات الموكلين والتصفية المالية ({clients.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('transactions-ledger')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeSubTab === 'transactions-ledger'
                ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/10'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>سجل الخزينة وسندات القبض والصرف ({activeTransactions.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('analytics')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeSubTab === 'analytics'
                ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/10'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>إحصائيات وتحليل الدخل</span>
          </button>
        </div>
      </div>

      {/* 4. Sub-Tab 1: Clients Financial Accounts & Settlement */}
      {activeSubTab === 'clients-accounts' && (
        <div className={isFullscreen ? 'gap-2 flex-1 flex flex-col min-h-0 overflow-hidden' : 'gap-2 flex flex-col'}>
          {/* Controls & Search */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 pt-3">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="بحث باسم الموكل، رقم الهاتف، أو التوكيل..."
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setAccountsPage(0); }}
                className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute right-3 top-2.5" />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-slate-600 dark:text-slate-400 font-bold shrink-0">حالة التصفية:</span>
              <select
                value={filterSettlement}
                onChange={(e) => { setFilterSettlement(e.target.value as any); setAccountsPage(0); }}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 font-bold focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="all">جميع الموكلين</option>
                <option value="pending">متبقي بذمتهم أتعاب (قيد السداد)</option>
                <option value="settled">تمت التصفية بالكامل (خالص الحساب)</option>
              </select>
            </div>
          </div>

          <DataTableContainer
            isEmpty={filteredClientAccounts.length === 0}
            emptyState={
              <p className="text-slate-500 dark:text-slate-400 text-xs">لا يوجد موكلون يطابقون خيارات البحث الحالية.</p>
            }
            pagination={
              <PaginationControls
                total={filteredClientAccounts.length}
                page={accountsPage}
                pageSize={PAGE_SIZE}
                onPageChange={setAccountsPage}
              />
            }
          >
            {/* تليفون: كروت الحسابات */}
            <div className="md:hidden space-y-2 p-2">
              {visibleAccounts.length === 0 && <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">لا توجد حسابات.</p>}
              {visibleAccounts.map((ca) => (
                <div key={`acc-${ca.client.id}`} className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-[13px] text-slate-900 dark:text-slate-100 truncate">{ca.client.name}</span>
                    <span className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                      ca.isSettled ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : ca.agreed <= 0 ? 'bg-slate-500/15 text-slate-500 dark:text-slate-300 border-slate-500/30'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30'
                    }`}>{ca.isSettled ? 'مُسدد' : ca.agreed <= 0 ? 'غير محدد' : 'متبقي'}</span>
                  </div>
                  {ca.client.phone && <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">{ca.client.phone}</div>}
                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="flex justify-between gap-1"><span className="text-slate-500 dark:text-slate-400">الأتعاب</span><b className="tabular-nums">{ca.agreed > 0 ? `${formatNumber(ca.agreed)}` : '—'}</b></div>
                    <div className="flex justify-between gap-1"><span className="text-slate-500 dark:text-slate-400">المسدد</span><b className="tabular-nums text-emerald-700 dark:text-emerald-300">{formatNumber(ca.paid)}</b></div>
                    <div className="flex justify-between gap-1"><span className="text-slate-500 dark:text-slate-400">المصروفات</span><b className="tabular-nums text-rose-600 dark:text-rose-300">{formatNumber(ca.expenses)}</b></div>
                    <div className="flex justify-between gap-1"><span className="text-slate-500 dark:text-slate-400">المتبقي</span>
                      <b className="tabular-nums">{ca.agreed <= 0 ? '—' : ca.credit > 0 ? <span className="text-sky-600 dark:text-sky-300">+{formatNumber(ca.credit)}</span> : formatNumber(ca.remaining)}</b>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* كمبيوتر: الجدول زي ما هو */}
            <div className="hidden md:block">
            <table className="w-full text-right text-[11.5px]">
              <thead className="bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur text-amber-600 dark:text-amber-400 font-extrabold border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
                <tr>
                  <th className="px-2 py-2 whitespace-nowrap">الموكل والملف</th>
                  <th className="px-2 py-2 whitespace-nowrap">الأتعاب المتفق عليها</th>
                  <th className="px-2 py-2 whitespace-nowrap">المسدد</th>
                  <th className="px-2 py-2 whitespace-nowrap">المصروفات</th>
                  <th className="px-2 py-2 whitespace-nowrap">المتبقي</th>
                  <th className="px-2 py-2 whitespace-nowrap">حالة التصفية</th>
                  <th className="px-2 py-2 text-center whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 dark:divide-white/5">
                {filteredClientAccounts.length > 0 ? (
                  visibleAccounts.map((ca) => {
                    const hasRemaining = ca.remaining > 0;
                    return (
                      <tr key={ca.client.id} className="hover:bg-white/[0.04] transition-colors">
                        {/* Client Info */}
                        <td className="px-2 py-1.5 max-w-[165px]">
                          <div className="font-bold text-xs text-slate-900 dark:text-slate-100 flex items-center gap-1">
                            <span className="truncate" title={ca.client.name}>{ca.client.name}</span>
                            {ca.casesCount > 0 && (
                              <span className="px-1 py-0.2 rounded bg-white/[0.08] text-slate-500 dark:text-slate-400 text-[9.5px] font-mono shrink-0 tabular-nums">
                                {ca.casesCount}
                              </span>
                            )}
                          </div>
                          {ca.client.phone && (
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {ca.client.phone}
                            </div>
                          )}
                        </td>

                        {/* Agreed Fees */}
                        <td className="px-2 py-1.5 font-bold font-mono tabular-nums whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="text-slate-900 dark:text-slate-100 font-extrabold text-xs">
                              {ca.agreed > 0 ? `${formatNumber(ca.agreed)} ج.م` : 'غير محدد'}
                            </span>
                            <button
                              onClick={() => {
                                setEditingFeeClient(ca.client);
                                setFeeInput(ca.agreed > 0 ? String(ca.agreed) : '');
                              }}
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-amber-500 rounded-md hover:bg-white/10 transition-colors cursor-pointer"
                              title="تحديد أو تعديل الأتعاب المتفق عليها"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>

                        {/* Paid Amount */}
                        <td className="px-2 py-1.5 font-bold font-mono text-emerald-700 dark:text-emerald-300 tabular-nums whitespace-nowrap">
                          {formatNumber(ca.paid)} ج.م
                          <span className="text-[10px] block font-sans text-slate-500 dark:text-slate-400 font-normal">
                            {ca.transactionsCount} سند قبض
                          </span>
                        </td>

                        {/* Expenses */}
                        <td className="px-2 py-1.5 font-bold font-mono text-rose-600 dark:text-rose-400 tabular-nums whitespace-nowrap">
                          {formatNumber(ca.expenses)} ج.م
                        </td>

                        {/* Remaining Balance */}
                        <td className="px-2 py-1.5 font-bold font-mono tabular-nums whitespace-nowrap">
                          {ca.agreed <= 0 ? (
                            <span className="text-slate-500 dark:text-slate-400 font-semibold">غير محدد</span>
                          ) : ca.credit > 0 ? (
                            <span className="text-sky-700 dark:text-sky-300 font-semibold">زائد {formatNumber(ca.credit)} ج.م</span>
                          ) : hasRemaining ? (
                            <span className="text-rose-600 dark:text-rose-400 font-extrabold text-xs">
                              {formatNumber(ca.remaining)} ج.م
                            </span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-300 font-bold flex items-center gap-1">
                              <Check className="w-3.5 h-3.5" />
                              <span>خالص</span>
                            </span>
                          )}
                        </td>

                        {/* Settlement Status */}
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          {ca.isSettled ? (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 text-[10.5px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>تمت التصفية</span>
                            </div>
                          ) : ca.agreed <= 0 ? (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-600 dark:text-slate-300 border border-slate-500/20 text-[10.5px] font-bold">
                              <AlertCircle className="w-3 h-3" />
                              <span>غير محددة</span>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 text-[10.5px] font-bold">
                              <AlertCircle className="w-3 h-3" />
                              <span>جاري السداد</span>
                            </div>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            {/* Add Payment Button */}
                            <button
                              onClick={() => handleOpenTransaction('income', ca.client.id)}
                              className="p-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 transition-all cursor-pointer"
                              title="إضافة دفعة أتعاب (سند قبض)"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>

                            {/* Official Statement / Receipt */}
                            <button
                              onClick={() => handleOpenStatement(ca.client)}
                              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-white/10 transition-all cursor-pointer flex items-center gap-1 text-[10.5px] font-bold"
                              title="عرض وطباعة كشف حساب الموكل والتصفية"
                            >
                              <Printer className="w-3.5 h-3.5 text-amber-500" />
                              <span className="hidden sm:inline">كشف</span>
                            </button>

                            {/* Toggle Settlement */}
                            <button
                              onClick={() => {
                                const newStatus = !ca.isSettled;
                                onToggleSettlement(
                                  ca.client.id, 
                                  newStatus, 
                                  newStatus ? 'تمت تصفية وتسوية الحساب المالي نهائياً' : undefined
                                );
                                notify(newStatus ? `✅ تمت تصفية حساب الموكل: ${ca.client.name}` : `تم إلغاء تصفية حساب الموكل`);
                              }}
                              className={`px-2 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer flex items-center gap-1 border ${
                                ca.isSettled
                                  ? 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/10 hover:bg-rose-500/10 hover:text-rose-500'
                                  : 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border-amber-400/30 hover:bg-amber-500/30'
                              }`}
                              title={ca.isSettled ? 'إلغاء التصفية وإعادة الحساب جاري' : 'اعتماد التصفية المالية النهائية'}
                            >
                              <Scale className="w-3 h-3" />
                              <span>{ca.isSettled ? 'إلغاء' : 'تصفية'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr className="h-full">
                    <td colSpan={7} className="p-8 text-center text-slate-500 dark:text-slate-400 text-xs align-middle">
                      لا يوجد موكلون يطابقون خيارات البحث الحالية.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </DataTableContainer>
        </div>
      )}

      {/* 5. Sub-Tab 2: General Financial Ledger (Daily Income/Expenses) */}
      {activeSubTab === 'transactions-ledger' && (
        <div className={isFullscreen ? 'gap-2 flex-1 flex flex-col min-h-0 overflow-hidden' : 'gap-2 flex flex-col'}>
          {/* Controls */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 pt-3">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="بحث برقم السند، اسم الموكل، رقم القضية، أو البيان..."
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setAccountsPage(0); setTransactionsPage(0); }}
                className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute right-3 top-2.5" />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-slate-600 dark:text-slate-400 font-bold shrink-0">نوع الحركة:</span>
              <select
                value={filterType}
                onChange={(e) => { setFilterType(e.target.value as any); setTransactionsPage(0); }}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 font-bold focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="all">جميع الحركات (دخل وصرف)</option>
                <option value="income">سندات القبض والدخل فقط (+)</option>
                <option value="expense">سندات الصرف والمصروفات فقط (-)</option>
              </select>
            </div>
          </div>

          <DataTableContainer
            isEmpty={filteredTransactions.length === 0}
            emptyState={
              <p className="text-slate-500 dark:text-slate-400 text-xs">لا توجد معاملات مسجلة تطابق خيارات البحث الحالية.</p>
            }
            pagination={
              <PaginationControls
                total={filteredTransactions.length}
                page={transactionsPage}
                pageSize={PAGE_SIZE}
                onPageChange={setTransactionsPage}
              />
            }
          >
            {/* تليفون: كروت الحركات */}
            <div className="md:hidden space-y-2 p-2">
              {visibleTransactions.length === 0 && <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">لا توجد حركات.</p>}
              {visibleTransactions.map((tx) => {
                const isIncome = tx.type === 'income';
                return (
                  <div key={`tx-${tx.id}`} className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">{tx.receiptNo || 'مكتبي'} · {tx.date}</span>
                      <span className={`shrink-0 font-extrabold tabular-nums text-[13px] ${isIncome ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>
                        {isIncome ? '+' : '-'}{formatNumber(toAmount(tx.amount))} ج.م
                      </span>
                    </div>
                    <div className="mt-1 text-[12px] font-bold text-slate-800 dark:text-slate-100 truncate">
                      {tx.clientName || (!isIncome && !tx.clientId && !tx.caseId ? 'مصروف ميداني عام / مصروف جانبي' : 'غير مرتبط بموكل')}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[10.5px] text-slate-500 dark:text-slate-400">
                      {tx.category && <span className="px-1.5 py-0.5 rounded bg-white/5 border border-slate-200/70 dark:border-white/10">{tx.category}</span>}
                      {tx.caseNo && <span className="font-mono">{tx.caseNo}</span>}
                      <span>{tx.paymentMethod || 'نقداً'}</span>
                    </div>
                    {(tx.description || tx.notes) && <p className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 line-clamp-2">{tx.description || tx.notes}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {onEditTransaction && (
                        <button
                          onClick={() => onEditTransaction(tx)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold"
                          title="تعديل الحركة المالية"
                        >
                          تعديل
                        </button>
                      )}
                      {canManageRecords && onDeleteTransaction && (
                        <button
                          onClick={() => onDeleteTransaction(tx.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold"
                          title="حذف الحركة المالية"
                        >
                          حذف
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* كمبيوتر: الجدول زي ما هو */}
            <div className="hidden md:block">
            <table className="w-full text-right text-[11.5px]">
              <thead className="bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur text-amber-600 dark:text-amber-400 font-extrabold border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
                <tr>
                  <th className="px-2 py-2 whitespace-nowrap">رقم السند</th>
                  <th className="px-2 py-2 whitespace-nowrap">التاريخ</th>
                  <th className="px-2 py-2 whitespace-nowrap">النوع والتصنيف</th>
                  <th className="px-2 py-2 whitespace-nowrap">الموكل والقضية</th>
                  <th className="px-2 py-2 whitespace-nowrap">المبلغ</th>
                  <th className="px-2 py-2 whitespace-nowrap">الدفع</th>
                  <th className="px-2 py-2 whitespace-nowrap">البيان</th>
                  <th className="px-2 py-2 text-center whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 dark:divide-white/5">
                {filteredTransactions.length > 0 ? (
                  visibleTransactions.map((tx) => {
                    const isIncome = tx.type === 'income';
                    return (
                      <tr key={tx.id} className="hover:bg-white/[0.04] transition-colors">
                        <td className="px-2 py-1.5 font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {tx.receiptNo || 'مكتبي'}
                        </td>
                        <td className="px-2 py-1.5 font-mono text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {tx.date}
                        </td>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <div className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                              isIncome 
                                ? 'bg-emerald-500/20 text-emerald-500' 
                                : 'bg-rose-500/20 text-rose-500'
                            }`}>
                              {isIncome ? <ArrowDownLeft className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                            </div>
                            <span className={`font-bold ${isIncome ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400'}`}>
                              {tx.category}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 max-w-[180px]">
                          <div
                            className="font-bold text-slate-900 dark:text-slate-100 truncate"
                            title={tx.clientName || (!tx.clientId && !tx.caseId ? 'مصروف ميداني عام / مصروف جانبي' : 'غير مرتبط بموكل')}
                          >
                            {tx.clientName || (!isIncome && !tx.clientId && !tx.caseId ? 'مصروف ميداني عام / مصروف جانبي' : 'غير مرتبط بموكل')}
                          </div>
                          {tx.caseNo && (
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono truncate">
                              دعوى: {tx.caseNo}
                            </div>
                          )}
                          {(tx.device_type === 'mobile' || tx.created_by) && (
                            <div className="text-[10px] text-amber-500/90 dark:text-amber-300/90 truncate">
                              {tx.device_type === 'mobile' ? '📱 ' : ''}
                              {tx.created_by || tx.device_name}
                            </div>
                          )}
                        </td>
                        <td className={`px-2 py-1.5 font-black font-mono text-xs tabular-nums whitespace-nowrap ${isIncome ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400'}`}>
                          {isIncome ? '+' : '-'}{formatNumber(toAmount(tx.amount))} ج.م
                        </td>
                        <td className="px-2 py-1.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-slate-200/70 dark:border-white/10 text-[10.5px]">
                            {tx.paymentMethod || 'نقداً'}
                          </span>
                        </td>
                        <td
                          className="px-2 py-1.5 text-slate-500 dark:text-slate-400 max-w-[160px] truncate"
                          title={tx.description || tx.notes || ''}
                        >
                          {tx.description || tx.notes || '-'}
                        </td>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            {/* Print Receipt Voucher */}
                            <button
                              onClick={() => {
                                const foundClient = clients.find((c) => c.id === tx.clientId || c.name === tx.clientName);
                                handleOpenStatement(foundClient || { id: '', name: tx.clientName || '', phone: '', national: '', poa: '', address: '' }, tx);
                              }}
                              className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-amber-500 border border-slate-200/70 dark:border-white/10 transition-colors cursor-pointer"
                              title="طباعة إيصال / سند رسمي فوري"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>

                            {/* Edit */}
                            <button
                              onClick={() => handleOpenTransaction(tx.type, tx.clientId, tx)}
                              className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-500 dark:text-slate-400 hover:text-slate-200 border border-slate-200/70 dark:border-white/10 transition-colors cursor-pointer"
                              title="تعديل السند"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete */}
                            {deletingTxId === tx.id ? (
                              <div className="flex items-center gap-1 bg-rose-500/10 px-1 py-0.5 rounded-lg border border-rose-500/30 text-[10px]">
                                <span className="text-rose-400 font-semibold">حذف؟</span>
                                <button
                                  onClick={() => {
                                    if (onDeleteTransaction) {
                                      onDeleteTransaction(tx.id);
                                    }
                                    notify('تم حذف السند المالي');
                                    setDeletingTxId(null);
                                  }}
                                  className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded font-bold cursor-pointer transition"
                                  title="تأكيد الحذف"
                                >
                                  نعم
                                </button>
                                <button
                                  onClick={() => setDeletingTxId(null)}
                                  className="px-1.5 py-0.5 bg-white/10 hover:bg-white/20 text-slate-500 dark:text-slate-300 rounded cursor-pointer transition"
                                  title="إلغاء"
                                >
                                  لا
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setDeletingTxId(tx.id)}
                                className="p-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-slate-500 dark:text-slate-400 hover:text-rose-500 border border-slate-200/70 dark:border-white/10 transition-colors cursor-pointer"
                                title="حذف القيد المالي"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr className="h-full">
                    <td colSpan={8} className="p-8 text-center text-slate-500 dark:text-slate-400 text-xs align-middle">
                      لا توجد معاملات مسجلة تطابق خيارات البحث الحالية.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </DataTableContainer>
        </div>
      )}

      {/* 6. Sub-Tab 3: Financial Analytics & Breakdown */}
      {activeSubTab === 'analytics' && (
        <div className={isFullscreen ? 'flex-1 min-h-0 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4 content-start' : 'p-4 grid grid-cols-1 md:grid-cols-2 gap-4 content-start'}>
          {/* Income by Category */}
          <div className="p-5 liquid-glass liquid-glass-card rounded-3xl border border-slate-200/70 dark:border-white/10 shadow-xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Coins className="w-4 h-4 text-amber-500" />
              <span>توزيع مصادر الدخل والأتعاب</span>
            </h3>

            <div className="space-y-3 pt-2 text-xs">
              {[
                'أتعاب محاماة',
                'دفعة مقدمة أتعاب',
                'مؤخر أتعاب',
                CATEGORY_CONSULTATION_FEES,
                'أخرى',
              ].map((cat) => {
                const catTotal = activeTransactions
                  .filter((t) => t.type === 'income' && t.category === cat)
                  .reduce((s, t) => s + toAmount(t.amount), 0);
                const pct = totalIncome > 0 ? Math.round((catTotal / totalIncome) * 100) : 0;

                return (
                  <div key={cat} className="space-y-1">
                    <div className="flex justify-between items-center text-slate-700 dark:text-slate-300">
                      <span className="font-bold">{cat}</span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                        {formatNumber(catTotal)} ج.م ({pct}%)
                      </span>
                    </div>
                    <div className="w-full bg-slate-200 dark:bg-white/10 h-2 rounded-full overflow-hidden">
                      <div 
                        className="bg-gradient-to-r from-amber-500 to-emerald-500 h-full rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top Paying Clients */}
          <div className="p-5 liquid-glass liquid-glass-card rounded-3xl border border-slate-200/70 dark:border-white/10 shadow-xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-500" />
              <span>أعلى الموكلين تسديداً للأتعاب</span>
            </h3>

            <div className="space-y-2.5 pt-2">
              {clientAccountsData
                .filter((ca) => ca.paid > 0)
                .sort((a, b) => b.paid - a.paid)
                .slice(0, 5)
                .map((ca, idx) => (
                  <div key={ca.client.id} className="flex items-center justify-between p-3 rounded-2xl bg-white/[0.04] border border-slate-200/70 dark:border-white/10 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-500 flex items-center justify-center font-bold font-mono">
                        {idx + 1}
                      </span>
                      <div>
                        <div className="font-extrabold text-slate-900 dark:text-slate-100">{ca.client.name}</div>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">{ca.casesCount} دعاوى مقيدة</span>
                      </div>
                    </div>
                    <div className="text-left font-mono">
                      <span className="font-black text-emerald-700 dark:text-emerald-300 block text-sm">
                        {formatNumber(ca.paid)} ج.م
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        {ca.isSettled ? 'تمت التصفية' : `متبقي: ${formatNumber(ca.remaining)} ج.م`}
                      </span>
                    </div>
                  </div>
                ))}
              {clientAccountsData.filter((ca) => ca.paid > 0).length === 0 && (
                <p className="text-center text-slate-500 dark:text-slate-400 text-xs py-6">
                  لا توجد مقبوضات مسجلة بعد لحسابات الموكلين.
                </p>
              )}
            </div>
          </div>

          {/* Incoming Field & Side Expenses Card */}
          <div className="p-5 liquid-glass liquid-glass-card rounded-3xl border border-rose-500/20 shadow-xl space-y-4 md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <ArrowUpRight className="w-4 h-4 text-rose-500" />
                <span>المصروفات الميدانية</span>
              </h3>
              <span className="px-3 py-1 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-500 dark:text-rose-300 font-mono font-black text-xs tabular-nums">
                -{formatNumber(totalIncomingFieldExpenses)} ج.م ({incomingFieldExpenses.length} بند)
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-rose-500/[0.06] border border-rose-500/20">
              <div className="flex flex-col">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">بند «المصروفات الميدانية»</span>
                <span className="text-[10.5px] text-slate-600 dark:text-slate-300">
                  مُسجَّل داخل مصروفات الخزينة ويُخصم من صافي الرصيد مرة واحدة فقط
                </span>
              </div>
              <span className="font-mono font-black text-sm text-rose-600 dark:text-rose-300 tabular-nums">
                -{formatNumber(totalIncomingFieldExpenses)} ج.م
              </span>
            </div>

            {fieldExpenseCategoryBreakdown.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {fieldExpenseCategoryBreakdown.map((item) => {
                  const pct = totalIncomingFieldExpenses > 0 ? Math.round((item.amount / totalIncomingFieldExpenses) * 100) : 0;
                  return (
                    <div key={item.category} className="p-3 rounded-2xl bg-white/[0.04] border border-slate-200/70 dark:border-white/10 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{item.category}</span>
                        <span className="font-mono font-bold text-rose-500 dark:text-rose-400 tabular-nums shrink-0">
                          {formatNumber(item.amount)} ج.م
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
                        <span>{item.count} سند صرف</span>
                        <span className="font-mono tabular-nums">{pct}%</span>
                      </div>
                      <div className="w-full bg-slate-200 dark:bg-white/10 h-1.5 rounded-full overflow-hidden">
                        <div className="bg-rose-500 h-full rounded-full transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-center text-slate-500 dark:text-slate-400 text-xs py-4">
                لا توجد مصروفات ميدانية أو جانبية واردة مسجلة حتى الآن.
              </p>
            )}

            {fieldExpensesByUser.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">حسب المستخدم</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {fieldExpensesByUser.map((u) => (
                    <div key={u.name} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                      <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{u.name}</span>
                      <span className="font-mono font-bold text-rose-500 dark:text-rose-400 tabular-nums shrink-0">
                        -{formatNumber(u.amount)} ج.م ({u.count})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {incomingFieldExpenses.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">البنود — تشيل أي بند غلط والمبلغ يرجع للخزنة</p>
                <div className="max-h-64 overflow-y-auto space-y-1.5">
                  {incomingFieldExpenses.slice(0, 50).map((t: any) => (
                    <div key={t.id} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white/[0.03] border border-slate-200/60 dark:border-white/10">
                      <div className="min-w-0">
                        <p className="text-[11.5px] font-bold text-slate-800 dark:text-slate-100 truncate">
                          {t.description || t.category || 'مصروف ميداني'}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {String(t.created_by || t.submitted_by_lawyer_name || t.device_name || 'غير معروف')}
                          {t.caseNo || t.caseId ? ` · قضية ${t.caseNo || t.caseId}` : ''}
                          {t.date ? ` · ${t.date}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold text-rose-500 dark:text-rose-400 tabular-nums text-xs">
                          -{formatNumber(toAmount(t.amount))}
                        </span>
                        {onDeleteTransaction && (
                          <button
                            type="button"
                            onClick={() => onDeleteTransaction(t.id)}
                            className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-[10px] font-bold border border-rose-500/30 transition cursor-pointer"
                          >
                            حذف
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
        </div>
      </WorkspaceCardShell>

      {/* Inline Modal for Setting/Editing Client Agreed Fee */}
      {editingFeeClient && (
        <div 
          className="fixed inset-0 z-[150] flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in"
          onClick={() => setEditingFeeClient(null)}
        >
          <div 
            className="w-full max-w-sm liquid-glass rounded-3xl p-5 shadow-2xl border border-white/20 text-slate-900 dark:text-slate-100"
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            <div className="flex justify-between items-center pb-3 border-b border-slate-200/70 dark:border-white/10 mb-3">
              <h3 className="font-bold text-sm">تحديد الأتعاب المتفق عليها</h3>
              <button 
                onClick={() => setEditingFeeClient(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-500 dark:text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
              الموكل: <strong className="text-amber-500 font-extrabold">{editingFeeClient.name}</strong>
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold mb-1">إجمالي مبلغ الأتعاب المتفق عليها (ج.م):</label>
                <input
                  type="number"
                  placeholder="0.00"
                  value={feeInput}
                  onChange={(e) => setFeeInput(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 font-mono font-bold text-base text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingFeeClient(null)}
                  className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-white/10"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleSaveFee}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-bold shadow-md"
                >
                  حفظ الأتعاب
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
