import { UI } from '../../lib/uiText';
import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  CalendarPlus,
  Edit3,
  User,
  Building2,
  CheckCircle2,
  Sparkles,
  ChevronDown,
  Briefcase,
  CalendarClock,
  Tag,
  Scale,
  Plus,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { Session, Client, CaseItem, LitigationDegree } from '../../types';
import { doesCaseBelongToClient } from '../../lib/folderUtils';
import { getSessionLitigationDegree, normalizeCaseNumber } from '../../lib/sessionUtils';

export interface FollowUpSessionInput {
  date: string;
  action: string;
  status?: string;
}

interface FollowUpSessionDraft {
  id: string;
  date: string;
  action: string;
  status: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  cases?: CaseItem[];
  initialDate?: string;
  initialCaseNo?: string;
  initialClient?: string;
  initialCourt?: string;
  initialChamber?: string;
  initialDegree?: LitigationDegree;
  initialCaseId?: string;
  sessionToEdit?: Session | null;
  onSave: (
    session: Omit<Session, 'id'>,
    editId?: string,
    followUpSessions?: FollowUpSessionInput[] | string
  ) => void;
}

export const SessionModal: React.FC<Props> = ({ 
  isOpen, 
  onClose, 
  clients, 
  cases = [],
  initialDate, 
  initialCaseNo,
  initialClient,
  initialCourt,
  initialChamber,
  initialDegree,
  initialCaseId,
  sessionToEdit, 
  onSave 
}) => {
  const [date, setDate] = useState(typeof initialDate === 'string' && initialDate ? initialDate : new Date().toISOString().split('T')[0]);
  const [no, setNo] = useState(typeof initialCaseNo === 'string' ? initialCaseNo : '');
  const [client, setClient] = useState(typeof initialClient === 'string' ? initialClient : '');
  const [court, setCourt] = useState(typeof initialCourt === 'string' ? initialCourt : '');
  const [chamber, setChamber] = useState(typeof initialChamber === 'string' ? initialChamber : '');
  const [litigationDegree, setLitigationDegree] = useState<LitigationDegree>(initialDegree || 'first_instance');
  const [linkedCaseId, setLinkedCaseId] = useState<string>(initialCaseId || '');
  const [caseType, setCaseType] = useState('');
  const [action, setAction] = useState('');
  const [status, setStatus] = useState('متداولة');
  const [notes, setNotes] = useState('');
  const [followUpSessions, setFollowUpSessions] = useState<FollowUpSessionDraft[]>([]);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const createDraftFollowUp = (defaultStatus = 'متداولة'): FollowUpSessionDraft => ({
    id: `fu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    date: '',
    action: '',
    status: defaultStatus,
  });

  // Dropdown visibility states
  const [isCaseDropdownOpen, setIsCaseDropdownOpen] = useState(false);
  const [isClientDropdownOpen, setIsClientDropdownOpen] = useState(false);
  const [showAllCasesOverride, setShowAllCasesOverride] = useState(false);

  const caseDropdownRef = useRef<HTMLDivElement>(null);
  const clientDropdownRef = useRef<HTMLDivElement>(null);

  // نسخة حية من القوائم: ممنوع تكون في مصفوفة الاعتماديات.
  // لو المكوّن الأب بيعمل مصفوفة جديدة كل رسم (filter/map)، الاعتماد عليها
  // بيعيد تشغيل الفورم ويمسح اللي المستخدم اختاره — ده كان بيخلي اختيار
  // الموكل ثم القضية يرجّع الصفحة فاضية.
  const casesRef = useRef(cases);
  casesRef.current = cases;
  const sessionToEditRef = useRef(sessionToEdit);
  sessionToEditRef.current = sessionToEdit;

  useEffect(() => {
    const cases = casesRef.current;
    const sessionToEdit = sessionToEditRef.current;
    if (isOpen) {
      if (sessionToEdit) {
        const sNoNorm = normalizeCaseNumber(sessionToEdit.no || '');
        const matchedCase = cases.find(
          (c) =>
            (sessionToEdit.caseId && c.id === sessionToEdit.caseId) ||
            normalizeCaseNumber(c.no || '') === sNoNorm ||
            (c.appealNo && normalizeCaseNumber(c.appealNo) === sNoNorm)
        );
        const resolvedDeg = getSessionLitigationDegree(sessionToEdit, matchedCase);
        setDate(String(sessionToEdit.date || new Date().toISOString().split('T')[0]));
        setNo(String(sessionToEdit.no || ''));
        setClient(String(sessionToEdit.client || ''));
        setCourt(String(sessionToEdit.court || ''));
        setChamber(String(sessionToEdit.chamber || (resolvedDeg === 'appeal' ? matchedCase?.appealChamber : matchedCase?.chamber) || ''));
        setLitigationDegree(resolvedDeg);
        setLinkedCaseId(String(sessionToEdit.caseId || matchedCase?.id || ''));
        setCaseType(String(sessionToEdit.caseType || matchedCase?.sub || ''));
        const editStatus = String(sessionToEdit.status || 'متداولة');
        setAction(String(sessionToEdit.action || ''));
        setStatus(editStatus);
        setNotes(String(sessionToEdit.notes || ''));
        setFollowUpSessions(
          editStatus.includes('تأجيل') || editStatus.includes('مؤجل')
            ? [createDraftFollowUp('متداولة')]
            : []
        );
      } else {
        const cleanInitialNo = typeof initialCaseNo === 'string' ? initialCaseNo : '';
        const cleanInitNorm = normalizeCaseNumber(cleanInitialNo);
        const matchedCase = cases.find(
          (c) =>
            (initialCaseId && c.id === initialCaseId) ||
            (cleanInitNorm &&
              (normalizeCaseNumber(c.no || '') === cleanInitNorm ||
                (c.appealNo && normalizeCaseNumber(c.appealNo) === cleanInitNorm)))
        );
        const resolvedDeg: LitigationDegree =
          initialDegree ||
          (matchedCase?.appealNo && cleanInitNorm === normalizeCaseNumber(matchedCase.appealNo)
            ? 'appeal'
            : 'first_instance');
        setDate(typeof initialDate === 'string' && initialDate ? initialDate : new Date().toISOString().split('T')[0]);
        setNo(cleanInitialNo);
        setClient(typeof initialClient === 'string' ? initialClient : '');
        setCourt(
          typeof initialCourt === 'string' && initialCourt
            ? initialCourt
            : resolvedDeg === 'appeal'
            ? matchedCase?.appealCourt || matchedCase?.court || ''
            : matchedCase?.court || ''
        );
        setChamber(
          typeof initialChamber === 'string' && initialChamber
            ? initialChamber
            : resolvedDeg === 'appeal'
            ? matchedCase?.appealChamber || ''
            : matchedCase?.chamber || ''
        );
        setLitigationDegree(resolvedDeg);
        setLinkedCaseId(initialCaseId || matchedCase?.id || '');
        setCaseType(matchedCase?.sub || '');
        setAction('');
        setStatus('متداولة');
        setNotes('');
        setFollowUpSessions([]);
      }
      setLinkNotice(null);
      setFormError(null);
      setIsCaseDropdownOpen(false);
      setIsClientDropdownOpen(false);
      setShowAllCasesOverride(false);
    }
  }, [isOpen, sessionToEdit?.id, initialDate, initialCaseNo, initialClient, initialCourt, initialChamber, initialDegree, initialCaseId]);

  // Click outside to close custom dropdowns
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (caseDropdownRef.current && !caseDropdownRef.current.contains(e.target as Node)) {
        setIsCaseDropdownOpen(false);
      }
      if (clientDropdownRef.current && !clientDropdownRef.current.contains(e.target as Node)) {
        setIsClientDropdownOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isEditing = Boolean(sessionToEdit);

  const safeNoStr = String(no ?? '');
  const safeClientStr = String(client ?? '');

  // Cases linked to the selected client (supports multi-client cases)
  const clientCases = safeClientStr.trim()
    ? cases.filter((c) => doesCaseBelongToClient(c, safeClientStr))
    : [];

  // Determine cases to display in the case dropdown popup
  let displayedCases = cases;
  if (safeClientStr.trim() && !showAllCasesOverride) {
    if (clientCases.length > 0) {
      displayedCases = clientCases;
    }
  }

  // Resolve currently matched CaseItem (by linkedCaseId or matching primary / appeal case number)
  const activeMatchedCase =
    cases.find((c) => !c.isDeleted && linkedCaseId && c.id === linkedCaseId) ||
    cases.find((c) => {
      if (c.isDeleted) return false;
      const n = normalizeCaseNumber(safeNoStr);
      if (!n) return false;
      return (
        normalizeCaseNumber(c.no || '') === n ||
        Boolean(c.appealNo && normalizeCaseNumber(c.appealNo) === n)
      );
    });

  // Filter displayed cases by what the user typed in the case input field
  const filteredCases = safeNoStr.trim()
    ? displayedCases.filter((c) => {
        const q = safeNoStr.trim().toLowerCase();
        return (
          String(c.no || '').toLowerCase().includes(q) ||
          String(c.appealNo || '').toLowerCase().includes(q) ||
          String(c.appealCourt || '').toLowerCase().includes(q) ||
          String(c.client || '').toLowerCase().includes(q) ||
          String(c.court || '').toLowerCase().includes(q) ||
          String(c.sub || '').toLowerCase().includes(q)
        );
      })
    : displayedCases;

  // Filter clients for the client dropdown
  const filteredClients = safeClientStr.trim()
    ? clients.filter((c) => String(c.name || '').toLowerCase().includes(safeClientStr.trim().toLowerCase()))
    : clients;

  const applyCaseWithDegree = (selectedCase: CaseItem, targetDegree: LitigationDegree) => {
    const useAppeal = targetDegree === 'appeal' && Boolean(selectedCase.appealNo?.trim());
    const resolvedDeg: LitigationDegree = useAppeal ? 'appeal' : 'first_instance';
    setLinkedCaseId(selectedCase.id);
    setLitigationDegree(resolvedDeg);
    setNo(useAppeal ? String(selectedCase.appealNo) : selectedCase.no);
    if (selectedCase.client) setClient(selectedCase.client);
    setCourt(
      useAppeal
        ? String(selectedCase.appealCourt || selectedCase.court || '')
        : String(selectedCase.court || '')
    );
    setChamber(
      useAppeal
        ? String(selectedCase.appealChamber || '')
        : String(selectedCase.chamber || '')
    );
    if (selectedCase.sub) setCaseType(selectedCase.sub);
  };

  // Handle client selection: Immediately opens case dropdown popup with client's cases!
  const handleSelectClient = (selectedClientName: string) => {
    setClient(selectedClientName);
    setIsClientDropdownOpen(false);
    setShowAllCasesOverride(false);

    // Check cases for this client
    const matched = cases.filter((c) => doesCaseBelongToClient(c, selectedClientName));

    if (matched.length === 1) {
      const targetDeg: LitigationDegree = matched[0].appealNo ? 'appeal' : 'first_instance';
      applyCaseWithDegree(matched[0], targetDeg);
      setLinkNotice(
        matched[0].appealNo
          ? `✨ تم تحديد القضية المرتبطة برقم الاستئناف (${matched[0].appealNo}) — يمكنك التبديل بين أول درجة والاستئناف أدناه`
          : `✨ تم تحديد القضية الوحيدة للموكل (${matched[0].no}) تلقائياً`
      );
      setIsCaseDropdownOpen(true);
      setTimeout(() => setLinkNotice(null), 4000);
    } else if (matched.length > 1) {
      // Immediately pop up case numbers in the case input box as requested!
      setIsCaseDropdownOpen(true);
      setLinkNotice(`📋 لدى الموكل (${matched.length}) قضايا مسجلة — يرجى اختيار رقم القضية من القائمة المنبثقة`);
    } else {
      setLinkNotice(`ℹ️ لم يتم تسجيل قضايا سابقة للموكل "${selectedClientName}" حتى الآن`);
      setTimeout(() => setLinkNotice(null), 3500);
    }
  };

  // Handle selecting a case from the popup
  const handleSelectCase = (selectedCase: CaseItem, preferredDegree?: LitigationDegree) => {
    const targetDeg: LitigationDegree =
      preferredDegree || (selectedCase.appealNo ? 'appeal' : 'first_instance');
    applyCaseWithDegree(selectedCase, targetDeg);
    setIsCaseDropdownOpen(false);
    setLinkNotice(
      targetDeg === 'appeal' && selectedCase.appealNo
        ? `✅ تم ربط الجلسة برقم الاستئناف (${selectedCase.appealNo}) التابع للدعوى (${selectedCase.no})`
        : `✅ تم ربط القضية (${selectedCase.no}) بالموكل (${selectedCase.client})`
    );
    setTimeout(() => setLinkNotice(null), 3500);
  };

  const isPostponedStatus =
    status === 'تأجيل' || status.includes('تأجيل') || status.includes('مؤجل');

  const handleAddFollowUpRow = () => {
    setFollowUpSessions((prev) => {
      const updatedPrev = prev.map((item) =>
        item.status === 'متداولة' ? { ...item, status: 'تأجيل' } : item
      );
      return [...updatedPrev, createDraftFollowUp('متداولة')];
    });
  };

  const handleUpdateFollowUpRow = (id: string, patch: Partial<FollowUpSessionDraft>) => {
    setFollowUpSessions((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveFollowUpRow = (id: string) => {
    setFollowUpSessions((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((item) => item.id !== id);
      if (filtered.length > 0 && filtered[filtered.length - 1].status === 'تأجيل') {
        filtered[filtered.length - 1] = {
          ...filtered[filtered.length - 1],
          status: 'متداولة',
        };
      }
      return filtered;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || !no.trim()) {
      setFormError('الرجاء إدخال التاريخ ورقم القضية بشكل صحيح!');
      return;
    }

    let preparedFollowUps: FollowUpSessionInput[] | undefined;
    if (isPostponedStatus) {
      if (followUpSessions.length === 0) {
        setFormError('تم وضع الجلسة في حالة تأجيل — يرجى إضافة جلسة جديدة وتحديد تاريخها.');
        return;
      }
      const missingDateIdx = followUpSessions.findIndex((item) => !item.date.trim());
      if (missingDateIdx !== -1) {
        setFormError(`يرجى إدخال تاريخ الجلسة التالية رقم ${missingDateIdx + 1} أو حذف الخانة الفارغة.`);
        return;
      }

      const seenDates = new Set<string>([date.trim()]);
      for (const item of followUpSessions) {
        const d = item.date.trim();
        if (seenDates.has(d)) {
          setFormError(`لا يمكن تكرار نفس تاريخ الجلسة (${d}) لنفس القضية في هذه السلسلة.`);
          return;
        }
        seenDates.add(d);
      }

      preparedFollowUps = followUpSessions.map((item, idx) => ({
        date: item.date.trim(),
        action: item.action.trim() || action.trim(),
        status: item.status.trim() || (idx < followUpSessions.length - 1 ? 'تأجيل' : 'متداولة'),
      }));
    }

    setFormError(null);

    onSave(
      {
        date,
        no: no.trim(),
        caseId: activeMatchedCase?.id || linkedCaseId || sessionToEdit?.caseId || undefined,
        litigationDegree,
        client: client.trim(),
        court: court.trim(),
        chamber: chamber.trim() || undefined,
        caseType: caseType.trim(),
        action: action.trim(),
        status: status.trim() || 'متداولة',
        notes: notes.trim() || undefined,
        created_by: sessionToEdit?.created_by || UI.t24,
        device_type: sessionToEdit?.device_type || 'desktop',
        device_name: sessionToEdit?.device_name || UI.t24,
        updated_at: new Date().toISOString(),
      },
      sessionToEdit ? sessionToEdit.id : undefined,
      preparedFollowUps
    );

    onClose();
  };

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150" onClick={onClose}>
      <div 
        className={`w-full ${isPostponedStatus ? 'max-w-2xl' : 'max-w-xl'} modal-surface-clean rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4 fast-gpu max-h-[92vh] overflow-y-auto border border-slate-200 dark:border-white/10 transition-all`}
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
            {isEditing ? <Edit3 className="w-5 h-5" /> : <CalendarPlus className="w-5 h-5" />}
            <span>{isEditing ? `تعديل رول الجلسة: ${sessionToEdit?.no}` : 'قيد جلسة جديدة بالرول'}</span>
          </div>
          <button 
            type="button"
            onClick={onClose} 
            className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
            ⚠️ {formError}
          </div>
        )}

        {/* Smart Linking Notification */}
        {linkNotice && (
          <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-semibold animate-in fade-in duration-200">
            <Sparkles className="w-4 h-4 shrink-0 text-amber-500 dark:text-amber-400" />
            <span>{linkNotice}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs">
          {/* Row 1: Client Selection & Auto Case Popup Trigger */}
          <div className="relative" ref={clientDropdownRef}>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <User className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                اسم الموكل
              </span>
              {clientCases.length > 0 && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300 font-bold bg-amber-500/15 px-2.5 py-0.5 rounded-full border border-amber-400/30">
                  مرتبط بـ {clientCases.length} قضية مسجلة
                </span>
              )}
            </label>

            <div className="relative">
              <input
                type="text"
                value={client}
                onChange={(e) => {
                  setClient(e.target.value);
                  setIsClientDropdownOpen(true);
                }}
                onFocus={() => setIsClientDropdownOpen(true)}
                placeholder="اكتب اسم الموكل أو اختره من الدليل..."
                className="w-full liquid-glass-input rounded-xl pr-3 pl-9 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
              />
              <button
                type="button"
                onClick={() => setIsClientDropdownOpen((prev) => !prev)}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-500 dark:hover:text-amber-300 p-1 rounded-md transition-colors cursor-pointer"
                title="عرض قائمة الموكلين"
              >
                <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isClientDropdownOpen ? 'rotate-180 text-amber-500' : ''}`} />
              </button>
            </div>

            {/* Client Suggestion Dropdown */}
            {isClientDropdownOpen && filteredClients.length > 0 && (
              <div className="absolute top-full right-0 left-0 mt-1 z-40 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/15 rounded-xl shadow-2xl overflow-hidden max-h-52 overflow-y-auto animate-in fade-in duration-150">
                <div className="p-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-white/10 text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                  <span>دليل موكلي المكتب ({filteredClients.length})</span>
                  <span className="text-[10px] text-amber-600 dark:text-amber-400">انقر لاختيار الموكل وعرض قضاياه</span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-white/5">
                  {filteredClients.map((c) => {
                    const cCount = cases.filter((cs) => doesCaseBelongToClient(cs, c.name)).length;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectClient(c.name)}
                        className="w-full p-2.5 text-right flex items-center justify-between hover:bg-amber-50 dark:hover:bg-amber-400/10 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <User className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                          <span className="font-semibold">{c.name}</span>
                          {c.phone && <span className="text-[11px] text-slate-400 font-mono dir-ltr">({c.phone})</span>}
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          cCount > 0 
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/30' 
                            : 'bg-slate-100 dark:bg-white/5 text-slate-400'
                        }`}>
                          {cCount} قضايا
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Row 2: Case Number with Requested Custom Popup Dropdown */}
          <div className="relative" ref={caseDropdownRef}>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Briefcase className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                <span>رقم الدعوى / القضية *</span>
              </span>
              {client.trim() && clientCases.length > 0 && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                  قضايا خاصة بالموكل ({clientCases.length})
                </span>
              )}
            </label>

            <div className="relative">
              <input
                type="text"
                required
                value={no}
                onChange={(e) => {
                  setNo(e.target.value);
                  setIsCaseDropdownOpen(true);
                }}
                onFocus={() => setIsCaseDropdownOpen(true)}
                placeholder={client.trim() && clientCases.length > 0 
                  ? `اختر من قضايا ${client} أو اكتب رقماً جديداً...` 
                  : "اكتب رقم القضية أو انقر لاختيار من قضايا المكتب..."
                }
                className="w-full liquid-glass-input rounded-xl pr-3 pl-9 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all font-mono font-medium"
              />
              <button
                type="button"
                onClick={() => setIsCaseDropdownOpen((prev) => !prev)}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-500 dark:hover:text-amber-300 p-1 rounded-md transition-colors cursor-pointer"
                title="فتح قائمة أرقام القضايا"
              >
                <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isCaseDropdownOpen ? 'rotate-180 text-amber-500' : ''}`} />
              </button>
            </div>

            {/* Custom Popup Dropdown: Immediately reveals client case numbers upon client selection! */}
            {isCaseDropdownOpen && (
              <div className="absolute top-full right-0 left-0 mt-1.5 z-40 bg-white dark:bg-slate-900 border-2 border-amber-500/40 rounded-xl shadow-2xl overflow-hidden max-h-64 overflow-y-auto animate-in fade-in duration-150">
                {/* Header in Popup */}
                <div className="p-2.5 bg-slate-100 dark:bg-slate-800/95 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-slate-800 dark:text-slate-100 font-bold text-xs">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                    {client.trim() && !showAllCasesOverride && clientCases.length > 0 ? (
                      <span>قضايا الموكل: <span className="text-amber-600 dark:text-amber-400 underline">{client}</span> ({clientCases.length})</span>
                    ) : (
                      <span>كافة قضايا المكتب ({cases.length})</span>
                    )}
                  </div>
                  
                  {client.trim() && clientCases.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllCasesOverride((prev) => !prev)}
                      className="text-[10px] text-amber-600 dark:text-amber-400 hover:underline font-bold cursor-pointer"
                    >
                      {showAllCasesOverride ? 'عرض قضايا الموكل فقط' : 'عرض كافة قضايا المكتب'}
                    </button>
                  )}
                </div>

                {/* Case Items List */}
                <div className="divide-y divide-slate-100 dark:divide-white/5">
                  {filteredCases.length === 0 ? (
                    <div className="p-4 text-center text-slate-500 dark:text-slate-400">
                      {client.trim() && !showAllCasesOverride ? (
                        <div className="space-y-1.5">
                          <p>لا توجد قضايا سابقة مسجلة للموكل الحالي أو لا تطابق البحث.</p>
                          <button
                            type="button"
                            onClick={() => setShowAllCasesOverride(true)}
                            className="text-xs text-amber-600 dark:text-amber-400 underline font-semibold cursor-pointer"
                          >
                            البحث في كافة قضايا المكتب الأخرى
                          </button>
                        </div>
                      ) : (
                        <p>لا توجد قضايا تطابق البحث. يمكنك كتابة رقم جديد مباشرة.</p>
                      )}
                    </div>
                  ) : (
                    filteredCases.map((cs) => {
                      const isPrimarySelected = normalizeCaseNumber(no) === normalizeCaseNumber(cs.no);
                      const isAppealSelected = Boolean(cs.appealNo && normalizeCaseNumber(no) === normalizeCaseNumber(cs.appealNo));
                      const isSelected = isPrimarySelected || isAppealSelected;
                      return (
                        <div
                          key={cs.id}
                          className={`w-full p-2.5 text-right transition-all flex flex-col gap-1.5 ${
                            isSelected 
                              ? 'bg-amber-100/70 dark:bg-amber-400/15 text-slate-900 dark:text-slate-100 border-r-4 border-amber-500' 
                              : 'hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleSelectCase(cs, 'first_instance')}
                              className="flex items-center gap-2 cursor-pointer hover:underline text-right"
                            >
                              <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-xs tabular-nums">
                                {cs.no}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">
                                (أول درجة)
                              </span>
                              {isPrimarySelected && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">
                                  <CheckCircle2 className="w-3 h-3" />
                                  المحددة
                                </span>
                              )}
                            </button>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                              {cs.court || 'المحكمة غير محددة'}
                            </span>
                          </div>

                          {cs.appealNo && (
                            <button
                              type="button"
                              onClick={() => handleSelectCase(cs, 'appeal')}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-between gap-2 text-right cursor-pointer transition-colors"
                            >
                              <span className="flex items-center gap-1.5 font-mono font-bold text-indigo-700 dark:text-indigo-300 text-[11px] tabular-nums">
                                <Scale className="w-3 h-3 shrink-0" />
                                <span>استئناف: {cs.appealNo}</span>
                              </span>
                              <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                                {isAppealSelected ? '✓ محدد حالياً' : 'انقر لاختيار الاستئناف'}
                              </span>
                            </button>
                          )}

                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                            <span className="truncate max-w-[260px]">
                              الموكل: <strong>{cs.client}</strong> {cs.opp ? `• ضد: ${cs.opp}` : ''}
                            </span>
                            {cs.sub && (
                              <span className="text-[10px] text-slate-400 truncate max-w-[150px]" title={cs.sub}>
                                {cs.sub}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Footer in Popup */}
                <div className="p-2 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-white/10 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                  <span>💡 انقر على رقم القضية لتعبئة بيانات الجلسة والمحكمة فوراً</span>
                  <button
                    type="button"
                    onClick={() => setIsCaseDropdownOpen(false)}
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-bold cursor-pointer"
                  >
                    إغلاق القائمة
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Row 2.5: Litigation Degree Switcher (when linked case has Appeal Number) */}
          {activeMatchedCase?.appealNo && (
            <div className="p-3 rounded-xl bg-indigo-500/[0.08] border border-indigo-500/30 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                  <Scale className="w-4 h-4 text-indigo-500" />
                  <span>درجة التقاضي لهذه الجلسة:</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  التحويل يحدّث رقم القضية والمحكمة والدائرة تلقائياً
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => applyCaseWithDegree(activeMatchedCase, 'first_instance')}
                  className={`px-3 py-2 rounded-xl border text-right transition-all cursor-pointer ${
                    litigationDegree === 'first_instance'
                      ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-xs'
                      : 'bg-white/70 dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:border-amber-400/50'
                  }`}
                >
                  <div className="text-[11px] font-bold">أول درجة (الأساسي)</div>
                  <div className="text-[11px] font-mono tabular-nums truncate mt-0.5">
                    {activeMatchedCase.no}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => applyCaseWithDegree(activeMatchedCase, 'appeal')}
                  className={`px-3 py-2 rounded-xl border text-right transition-all cursor-pointer ${
                    litigationDegree === 'appeal'
                      ? 'bg-indigo-600 text-white border-indigo-400 font-bold shadow-xs'
                      : 'bg-white/70 dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:border-indigo-400/50'
                  }`}
                >
                  <div className="text-[11px] font-bold">استئناف (الدرجة الثانية)</div>
                  <div className="text-[11px] font-mono tabular-nums truncate mt-0.5">
                    {activeMatchedCase.appealNo}
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Row 3: Date, Court & Chamber */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">تاريخ الجلسة *</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 focus:outline-none transition-all font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-slate-400" />
                المحكمة
              </label>
              <input
                type="text"
                value={court}
                onChange={(e) => setCourt(e.target.value)}
                placeholder={UI.t29}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">رقم الدائرة</label>
              <input
                type="text"
                value={chamber}
                onChange={(e) => setChamber(e.target.value)}
                placeholder={UI.t28}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
              />
            </div>
          </div>

          {/* Row 3.5: Case Type */}
          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-amber-500" />
              <span>نوع القضية / الموضوع</span>
            </label>
            <input
              type="text"
              value={caseType}
              onChange={(e) => setCaseType(e.target.value)}
              placeholder="مثال: تعويض مدني، جنحة تبديد، صحة ونفاذ..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
            />
          </div>

          {/* Row 4: Status & Requirement */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">حالة القضية / الجلسة</label>
              <select
                value={status}
                onChange={(e) => {
                  const val = e.target.value;
                  setStatus(val);
                  if (val.includes('تأجيل') || val.includes('مؤجل')) {
                    setFollowUpSessions((prev) => (prev.length > 0 ? prev : [createDraftFollowUp('متداولة')]));
                  } else {
                    setFollowUpSessions([]);
                  }
                }}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 focus:outline-none transition-all bg-white dark:bg-slate-900 border border-slate-300 dark:border-white/10 cursor-pointer"
              >
                <option value="متداولة">متداولة</option>
                <option value="تأجيل">تأجيل (فتح جلسات متتالية تلقائياً)</option>
                <option value="حجز للحكم">حجز للحكم</option>
                <option value="مرافعة ومذكرات">مرافعة ومذكرات</option>
                <option value={UI.t27}>مؤجلة للإعلان / مستندات</option>
                <option value="ورود تقرير الخبراء">ورود تقرير الخبراء</option>
                <option value="تحقيق وسماع شهود">تحقيق وسماع شهود</option>
                <option value="محكوم فيها">محكوم فيها</option>
                <option value="مشطوبة">مشطوبة</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">
                {isPostponedStatus ? 'قرار الجلسة الحالية / المطلوب' : 'القرار السابق / المطلوب بالجلسة'}
              </label>
              <input
                type="text"
                value={action}
                onChange={(e) => setAction(e.target.value)}
                placeholder="مثال: تأجيل للإعلان أو تقديم المذكرات..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">ملاحظات الجلسة (متزامنة مع الهاتف)</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات ميدانية أثناء الحضور أو تنبيهات للجلسة..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
            />
          </div>

          {/* Row 5: Conditional Consecutive Postponement Sessions Builder */}
          {isPostponedStatus && (
            <div className="p-3.5 sm:p-4 rounded-xl bg-amber-500/10 border border-amber-400/40 space-y-3 animate-in fade-in duration-150">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-bold text-xs">
                  <CalendarClock className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                  <span>خانة التأجيل — إضافة جلسات متتالية في أجندة التقويم ({followUpSessions.length})</span>
                </div>
                <button
                  type="button"
                  onClick={handleAddFollowUpRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 transition shadow-xs cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة جلسة تالية</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {followUpSessions.map((item, idx) => {
                  const prevDate = idx === 0 ? date : followUpSessions[idx - 1]?.date || date;
                  const isBeforePrev = Boolean(item.date && prevDate && item.date < prevDate);

                  return (
                    <div
                      key={item.id}
                      className="p-2.5 sm:p-3 rounded-xl bg-white/80 dark:bg-slate-900/75 border border-amber-400/30 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/30 font-mono tabular-nums">
                            جلسة تالية #{idx + 1}
                          </span>
                          {idx === followUpSessions.length - 1 && (
                            <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                              (الجلسة القادمة الأخيرة)
                            </span>
                          )}
                        </span>

                        {followUpSessions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveFollowUpRow(item.id)}
                            className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/15 transition cursor-pointer"
                            title="حذف هذه الجلسة من السلسلة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-4">
                          <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            تاريخ الجلسة *
                          </label>
                          <input
                            type="date"
                            required={isPostponedStatus}
                            value={item.date}
                            min={date || undefined}
                            onChange={(e) => handleUpdateFollowUpRow(item.id, { date: e.target.value })}
                            className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 focus:outline-none font-mono tabular-nums border-amber-400/40"
                          />
                        </div>

                        <div className="sm:col-span-5">
                          <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            القرار / المطلوب أمام الجلسة
                          </label>
                          <input
                            type="text"
                            value={item.action}
                            onChange={(e) => handleUpdateFollowUpRow(item.id, { action: e.target.value })}
                            placeholder={action.trim() ? `افتراضي: ${action.trim()}` : 'أدخل القرار أو المطلوب لهذه الجلسة...'}
                            className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            الحالة
                          </label>
                          <select
                            value={item.status}
                            onChange={(e) => handleUpdateFollowUpRow(item.id, { status: e.target.value })}
                            className="w-full liquid-glass-input rounded-lg px-2 py-1.5 text-slate-900 dark:text-slate-100 focus:outline-none bg-white dark:bg-slate-900 border border-slate-300 dark:border-white/10 cursor-pointer text-[11px]"
                          >
                            <option value="متداولة">متداولة</option>
                            <option value="تأجيل">تأجيل</option>
                            <option value={UI.t27}>مؤجلة للإعلان</option>
                            <option value="مرافعة ومذكرات">مرافعة ومذكرات</option>
                            <option value="ورود تقرير الخبراء">تقرير خبراء</option>
                            <option value="تحقيق وسماع شهود">تحقيق وشهود</option>
                            <option value="حجز للحكم">حجز للحكم</option>
                            <option value="محكوم فيها">محكوم فيها</option>
                          </select>
                        </div>
                      </div>

                      {isBeforePrev && (
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>تنبيه: تاريخ هذه الجلسة يسبق الجلسة السابقة ({prevDate}) — سيتم ترتيبها زمنياً تلقائياً في التقويم.</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed flex-1">
                  {followUpSessions.some((s) => s.date)
                    ? `✅ سيتم قيد الجلسة الأساسية مع (${followUpSessions.filter((s) => s.date).length}) جلسات تالية بقراراتها داخل رول الجلسات وأجندة التقويم تلقائياً.`
                    : 'أدخل التاريخ والقرار لكل جلسة تالية ليتم قيدها فوراً في الرول وأجندة التقويم (وفي حال ترك القرار فارغاً يُنسخ قرار الجلسة الأساسية).'}
                </p>
                <button
                  type="button"
                  onClick={handleAddFollowUpRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-500/15 hover:bg-amber-500 text-amber-800 dark:text-amber-300 hover:text-slate-950 border border-amber-500/30 transition cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>+ جلسة أخرى</span>
                </button>
              </div>
            </div>
          )}

          {/* Modal Actions */}
          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 liquid-glass-btn bg-slate-100 dark:bg-white/[0.05] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 rounded-xl transition-all font-semibold border border-slate-300 dark:border-white/10 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
            >
              {isEditing
                ? followUpSessions.length > 0
                  ? `حفظ التعديل وقيد (${followUpSessions.length}) جلسات تالية`
                  : 'حفظ التعديلات'
                : followUpSessions.length > 0
                ? `قيد الجلسة و(${followUpSessions.length}) جلسات تالية`
                : 'قيد الجلسة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
