import React, { useState, useEffect, useRef, useMemo } from 'react';
import { isNativeShell } from '../../lib/hubEndpoint';
import {
  X,
  FolderPlus,
  Edit3,
  FolderSearch,
  RefreshCw,
  Plus,
  Trash2,
  User,
  Users,
  ShieldAlert,
  ChevronDown,
  Sparkles,
  Tag,
  Scale,
} from 'lucide-react';
import {
  CaseItem,
  CaseParty,
  Client,
  DEFAULT_APP_BASE_PATH,
  DEFAULT_CLIENTS_BASE_PATH,
  LEGAL_PARTY_ROLES,
  APPEAL_PARTY_ROLES,
} from '../../types';
import {
  buildOpponentFolderPath,
  ensureClientCaseFolderOnDisk,
  extractRegisteredOpponents,
  getCaseClientsList,
  getCaseOpponentsList,
  sanitizeFolderName,
} from '../../lib/folderUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  cases?: CaseItem[];
  caseToEdit?: CaseItem | null;
  basePath?: string;
  clientsBasePath?: string;
  onSave: (caseItem: Omit<CaseItem, 'id'>, editId?: string) => void;
}

const CUSTOM_ROLE_TRIGGER = '__CUSTOM_MANUAL_ROLE__';

export const CaseModal: React.FC<Props> = ({
  isOpen,
  onClose,
  clients,
  cases = [],
  caseToEdit,
  basePath: _basePath = DEFAULT_APP_BASE_PATH,
  clientsBasePath = DEFAULT_CLIENTS_BASE_PATH,
  onSave,
}) => {
  const phoneNoPaths = isNativeShell();
  const [no, setNo] = useState('');
  const [clientParties, setClientParties] = useState<CaseParty[]>([{ name: '', role: 'مدعي' }]);
  const [opponentParties, setOpponentParties] = useState<CaseParty[]>([{ name: '', role: 'مدعى عليه' }]);
  const [sub, setSub] = useState('');
  const [court, setCourt] = useState('');
  const [chamber, setChamber] = useState('');
  const [appealNo, setAppealNo] = useState('');
  const [appealCourt, setAppealCourt] = useState('');
  const [appealChamber, setAppealChamber] = useState('');
  const [appealDate, setAppealDate] = useState('');
  const [appealClientRole, setAppealClientRole] = useState('');
  const [appealOpponentRole, setAppealOpponentRole] = useState('');
  const [showAppealFields, setShowAppealFields] = useState(false);
  const [status, setStatus] = useState('متداولة');
  const [nextSessionDate, setNextSessionDate] = useState('');
  const [notes, setNotes] = useState('');
  const [dir, setDir] = useState('');
  const [isManualDir, setIsManualDir] = useState(false);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Active popup dropdown indices
  const [openClientDropdownIdx, setOpenClientDropdownIdx] = useState<number | null>(null);
  const [openClientRoleIdx, setOpenClientRoleIdx] = useState<number | null>(null);
  const [openOppDropdownIdx, setOpenOppDropdownIdx] = useState<number | null>(null);
  const [openOppRoleIdx, setOpenOppRoleIdx] = useState<number | null>(null);
  const [openAppealClientRoleMenu, setOpenAppealClientRoleMenu] = useState(false);
  const [openAppealOppRoleMenu, setOpenAppealOppRoleMenu] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const roleInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Extract deduplicated registered opponents across existing cases for quick popup picking
  const registeredOpponents = useMemo(() => extractRegisteredOpponents(cases), [cases]);

  // Auto-generate case dir inside Primary Client folder -> Primary Opponent folder -> Case folder
  const computeSuggestedDir = (cNo: string, cParties: CaseParty[], oParties: CaseParty[]) => {
    const primaryClient = (cParties[0]?.name || '').trim();
    const primaryOpp = (oParties[0]?.name || '').trim();
    if (primaryClient) {
      return buildOpponentFolderPath(
        clientsBasePath,
        primaryClient,
        primaryOpp || 'ملف_الخصم',
        cNo.trim() || undefined
      );
    }
    if (cNo.trim()) {
      const cleanNo = sanitizeFolderName(cNo);
      return `${clientsBasePath}\\الموكل\\${primaryOpp ? sanitizeFolderName(primaryOpp) : 'ملف_الخصم'}\\دعوى_${cleanNo}`;
    }
    return '';
  };

  const syncDirIfAuto = (cNo: string, cParties: CaseParty[], oParties: CaseParty[]) => {
    if (!isManualDir) {
      setDir(computeSuggestedDir(cNo, cParties, oParties));
    }
  };

  useEffect(() => {
    if (isOpen) {
      if (caseToEdit) {
        setNo(caseToEdit.no || '');
        const parsedClients = getCaseClientsList(caseToEdit);
        setClientParties(parsedClients.length > 0 ? parsedClients : [{ name: '', role: 'مدعي' }]);
        const parsedOpps = getCaseOpponentsList(caseToEdit);
        setOpponentParties(parsedOpps.length > 0 ? parsedOpps : [{ name: '', role: 'مدعى عليه' }]);
        setSub(caseToEdit.sub || '');
        setCourt(caseToEdit.court || '');
        setChamber(caseToEdit.chamber || '');
        setAppealNo(caseToEdit.appealNo || '');
        setAppealCourt(caseToEdit.appealCourt || '');
        setAppealChamber(caseToEdit.appealChamber || '');
        setAppealDate(caseToEdit.appealDate || '');
        setAppealClientRole(caseToEdit.appealClientRole || '');
        setAppealOpponentRole(caseToEdit.appealOpponentRole || '');
        setShowAppealFields(
          Boolean(
            caseToEdit.appealNo ||
              caseToEdit.appealCourt ||
              caseToEdit.appealChamber ||
              caseToEdit.appealDate ||
              caseToEdit.appealClientRole ||
              caseToEdit.appealOpponentRole
          )
        );
        setStatus(caseToEdit.status || 'متداولة');
        setNextSessionDate(caseToEdit.next_session_date || '');
        setNotes(caseToEdit.notes || '');
        setDir(caseToEdit.dir || '');
        setIsManualDir(Boolean(caseToEdit.dir));
      } else {
        setNo('');
        setClientParties([{ name: '', role: 'مدعي' }]);
        setOpponentParties([{ name: '', role: 'مدعى عليه' }]);
        setSub('');
        setCourt('');
        setChamber('');
        setAppealNo('');
        setAppealCourt('');
        setAppealChamber('');
        setAppealDate('');
        setAppealClientRole('');
        setAppealOpponentRole('');
        setShowAppealFields(false);
        setStatus('متداولة');
        setNextSessionDate('');
        setNotes('');
        setDir('');
        setIsManualDir(false);
      }
      setFormError(null);
      setOpenClientDropdownIdx(null);
      setOpenClientRoleIdx(null);
      setOpenOppDropdownIdx(null);
      setOpenOppRoleIdx(null);
      setOpenAppealClientRoleMenu(false);
      setOpenAppealOppRoleMenu(false);
    }
  }, [isOpen, caseToEdit]);

  // Close popups when clicking outside interactive containers
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-dropdown-anchor="true"]')) {
        setOpenClientDropdownIdx(null);
        setOpenClientRoleIdx(null);
        setOpenOppDropdownIdx(null);
        setOpenOppRoleIdx(null);
        setOpenAppealClientRoleMenu(false);
        setOpenAppealOppRoleMenu(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

  if (!isOpen) return null;

  const isEditing = Boolean(caseToEdit);

  const handleBrowseDir = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleDirSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const firstFile = files[0];
      const relPath = firstFile.webkitRelativePath || '';
      const folderName = relPath.split('/')[0] || firstFile.name;
      const primaryClient = (clientParties[0]?.name || '').trim();
      setDir(`${clientsBasePath}\\${primaryClient ? sanitizeFolderName(primaryClient) : 'الموكل'}\\${folderName}`);
      setIsManualDir(true);
    }
  };

  // --- Client Party Updaters ---
  const updateClientParty = (idx: number, patch: Partial<CaseParty>) => {
    const next = clientParties.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    setClientParties(next);
    syncDirIfAuto(no, next, opponentParties);
  };

  const addClientParty = () => {
    const next = [...clientParties, { name: '', role: clientParties[0]?.role || 'مدعي' }];
    setClientParties(next);
  };

  const removeClientParty = (idx: number) => {
    if (clientParties.length <= 1) return;
    const next = clientParties.filter((_, i) => i !== idx);
    setClientParties(next);
    syncDirIfAuto(no, next, opponentParties);
  };

  // --- Opponent Party Updaters ---
  const updateOpponentParty = (idx: number, patch: Partial<CaseParty>) => {
    const next = opponentParties.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    setOpponentParties(next);
    syncDirIfAuto(no, clientParties, next);
  };

  const addOpponentParty = () => {
    const next = [...opponentParties, { name: '', role: opponentParties[0]?.role || 'مدعى عليه' }];
    setOpponentParties(next);
  };

  const removeOpponentParty = (idx: number) => {
    if (opponentParties.length <= 1) return;
    const next = opponentParties.filter((_, i) => i !== idx);
    setOpponentParties(next);
    syncDirIfAuto(no, clientParties, next);
  };

  const handleSelectRegisteredOpponent = (idx: number, optName: string, optLastRole?: string) => {
    const curRole = (opponentParties[idx]?.role || '').trim();
    const resolvedRole = curRole || optLastRole || 'مدعى عليه';
    updateOpponentParty(idx, { name: optName, role: resolvedRole });
    setOpenOppDropdownIdx(null);
  };

  const handleRoleChoice = (
    kind: 'client' | 'opp',
    idx: number,
    selectedValue: string
  ) => {
    if (selectedValue === CUSTOM_ROLE_TRIGGER) {
      if (kind === 'client') {
        updateClientParty(idx, { role: '' });
        setOpenClientRoleIdx(null);
      } else {
        updateOpponentParty(idx, { role: '' });
        setOpenOppRoleIdx(null);
      }
      setTimeout(() => {
        const inputEl = roleInputRefs.current[`${kind}-${idx}`];
        if (inputEl) inputEl.focus();
      }, 30);
      return;
    }

    if (kind === 'client') {
      updateClientParty(idx, { role: selectedValue });
      setOpenClientRoleIdx(null);
    } else {
      updateOpponentParty(idx, { role: selectedValue });
      setOpenOppRoleIdx(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanedClients: CaseParty[] = clientParties
      .map((p) => ({
        ...(p.id ? { id: p.id } : {}),
        name: p.name.trim(),
        ...(p.role?.trim() ? { role: p.role.trim() } : {}),
      }))
      .filter((p) => p.name.length > 0);

    const cleanedOpponents: CaseParty[] = opponentParties
      .map((p) => ({
        ...(p.id ? { id: p.id } : {}),
        name: p.name.trim(),
        ...(p.role?.trim() ? { role: p.role.trim() } : {}),
      }))
      .filter((p) => p.name.length > 0);

    if (!no.trim() || cleanedClients.length === 0) {
      setFormError('الرجاء إدخال رقم الدعوى واسم موكل واحد على الأقل لاستكمال الحفظ والتنظيم!');
      return;
    }
    setFormError(null);

    const joinedClients = cleanedClients.map((c) => c.name).join('، ');
    const joinedOpps = cleanedOpponents.map((o) => o.name).join('، ');
    const primaryClient = cleanedClients[0].name;
    const primaryOpp = cleanedOpponents[0]?.name || 'ملف_الخصم';

    const computedDir =
      dir.trim() ||
      buildOpponentFolderPath(clientsBasePath, sanitizeFolderName(primaryClient), sanitizeFolderName(primaryOpp), no.trim());

    setIsCreatingFolder(true);
    try {
      await ensureClientCaseFolderOnDisk({
        clientsBasePath,
        clientName: primaryClient,
        clients: cleanedClients,
        opponentName: cleanedOpponents[0]?.name || 'خصم غير محدد',
        opponents: cleanedOpponents,
        clientRole: cleanedClients[0]?.role,
        opponentRole: cleanedOpponents[0]?.role,
        caseNo: no.trim(),
        caseSub: sub.trim(),
        caseCourt: court.trim(),
        allCases: cases,
      });
    } catch (err) {
      console.warn('Folder creation notification:', err);
    } finally {
      setIsCreatingFolder(false);
    }

    onSave(
      {
        no: no.trim(),
        appealNo: appealNo.trim(),
        appealCourt: appealCourt.trim(),
        appealChamber: appealChamber.trim(),
        appealDate: appealDate.trim(),
        appealClientRole: appealClientRole.trim(),
        appealOpponentRole: appealOpponentRole.trim(),
        client: joinedClients,
        clientRole: cleanedClients[0]?.role || undefined,
        clients: cleanedClients,
        opp: joinedOpps,
        opponentRole: cleanedOpponents[0]?.role || undefined,
        opponents: cleanedOpponents,
        sub: sub.trim(),
        court: court.trim(),
        chamber: chamber.trim() || undefined,
        status: status.trim() || 'متداولة',
        next_session_date: nextSessionDate.trim() || undefined,
        notes: notes.trim() || undefined,
        dir: computedDir,
        created_by: caseToEdit?.created_by || 'كمبيوتر المكتب الرئيسي',
        device_type: caseToEdit?.device_type || 'desktop',
        device_name: caseToEdit?.device_name || 'كمبيوتر المكتب الرئيسي',
        updated_at: new Date().toISOString(),
      },
      caseToEdit ? caseToEdit.id : undefined
    );

    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-4 modal-backdrop-clean animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        ref={modalBodyRef}
        className="w-full max-w-2xl modal-surface-clean rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4 fast-gpu max-h-[92vh] overflow-y-auto border border-slate-200 dark:border-white/10"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Hidden directory picker */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleDirSelected}
          className="hidden"
          {...{ webkitdirectory: '', directory: '' }}
          multiple
        />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
            {isEditing ? <Edit3 className="w-5 h-5" /> : <FolderPlus className="w-5 h-5" />}
            <span>{isEditing ? `تعديل ملف القضية: ${caseToEdit?.no}` : 'فتح ملف قضية جديدة'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
            ⚠️ {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Case No + Court + Chamber */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">رقم الدعوى (أول درجة) *</label>
              <input
                type="text"
                required
                value={no}
                onChange={(e) => {
                  const val = e.target.value;
                  setNo(val);
                  syncDirIfAuto(val, clientParties, opponentParties);
                }}
                placeholder="مثال: 1234 لسنة 2026 مدني كلي"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all font-medium tabular-nums"
              />
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">المحكمة المختصة</label>
              <input
                type="text"
                value={court}
                onChange={(e) => setCourt(e.target.value)}
                placeholder="مثال: محكمة جنوب القاهرة الابتدائية"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">الدائرة (أول درجة)</label>
              <input
                type="text"
                value={chamber}
                onChange={(e) => setChamber(e.target.value)}
                placeholder="مثال: الدائرة 5 مدني"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
              />
            </div>
          </div>

          {/* SECTION 0.5: APPEAL (SECOND DEGREE) LINKING */}
          <div className="p-3.5 rounded-xl bg-indigo-500/[0.06] border border-indigo-500/30 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 font-bold text-indigo-700 dark:text-indigo-300">
                <Scale className="w-4 h-4 text-indigo-500" />
                <span>بيانات الطعن بالاستئناف (الدرجة الثانية)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowAppealFields((prev) => !prev)}
                className="px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500 text-indigo-700 dark:text-indigo-300 hover:text-white font-bold text-[11px] border border-indigo-500/30 transition-colors cursor-pointer"
              >
                {showAppealFields ? 'إخفاء الحقول' : appealNo ? 'عرض / تعديل الاستئناف' : '+ ربط رقم استئناف'}
              </button>
            </div>

            {showAppealFields ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    رقم الطعن بالاستئناف
                  </label>
                  <input
                    type="text"
                    value={appealNo}
                    onChange={(e) => setAppealNo(e.target.value)}
                    placeholder="مثال: 4521 لسنة 2026 استئناف عالي"
                    className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all font-medium tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    محكمة الاستئناف المختصة
                  </label>
                  <input
                    type="text"
                    value={appealCourt}
                    onChange={(e) => setAppealCourt(e.target.value)}
                    placeholder="مثال: محكمة استئناف القاهرة"
                    className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    رقم الدائرة الاستئنافية
                  </label>
                  <input
                    type="text"
                    value={appealChamber}
                    onChange={(e) => setAppealChamber(e.target.value)}
                    placeholder="مثال: الدائرة 14 مدني مستأنف"
                    className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    تاريخ قيد الطعن بالاستئناف
                  </label>
                  <input
                    type="date"
                    value={appealDate}
                    onChange={(e) => setAppealDate(e.target.value)}
                    className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 focus:outline-none font-mono tabular-nums"
                  />
                </div>

                {/* Appeal Client Role */}
                <div className="relative" data-dropdown-anchor="true">
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1 flex items-center gap-1">
                    <Tag className="w-3 h-3 text-amber-500" />
                    <span>صفة الموكل في الاستئناف</span>
                  </label>
                  <div className="relative">
                    <input
                      ref={(el) => {
                        roleInputRefs.current['appeal-client'] = el;
                      }}
                      type="text"
                      value={appealClientRole}
                      onFocus={() => {
                        setOpenAppealClientRoleMenu(true);
                        setOpenAppealOppRoleMenu(false);
                        setOpenClientDropdownIdx(null);
                        setOpenClientRoleIdx(null);
                        setOpenOppDropdownIdx(null);
                        setOpenOppRoleIdx(null);
                      }}
                      onChange={(e) => setAppealClientRole(e.target.value)}
                      placeholder="مستأنف / مستأنف ضده / يدوي..."
                      className="w-full liquid-glass-input rounded-xl pr-3 pl-8 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setOpenAppealClientRoleMenu((prev) => !prev);
                        setOpenAppealOppRoleMenu(false);
                      }}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-500 cursor-pointer"
                      title="قائمة صفات الاستئناف للموكل"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {openAppealClientRoleMenu && (
                    <div className="absolute top-full right-0 left-0 mt-1 z-50 bg-white dark:bg-slate-900 border border-indigo-500/40 rounded-xl shadow-2xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
                      <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                        اختر صفة الموكل في الاستئناف:
                      </div>
                      {APPEAL_PARTY_ROLES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setAppealClientRole(r);
                            if (!appealOpponentRole.trim()) {
                              if (r === 'مستأنف') setAppealOpponentRole('مستأنف ضده');
                              else if (r === 'مستأنف ضده') setAppealOpponentRole('مستأنف');
                            }
                            setOpenAppealClientRoleMenu(false);
                          }}
                          className={`w-full px-2.5 py-1.5 text-right text-xs transition-colors cursor-pointer ${
                            appealClientRole === r
                              ? 'bg-indigo-500/20 font-bold text-indigo-700 dark:text-indigo-300'
                              : 'hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setAppealClientRole('');
                          setOpenAppealClientRoleMenu(false);
                          setTimeout(() => roleInputRefs.current['appeal-client']?.focus(), 30);
                        }}
                        className="w-full px-2.5 py-2 text-right text-xs font-bold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                      >
                        ✍️ صفة أخرى (إدخال يدوي)...
                      </button>
                    </div>
                  )}
                </div>

                {/* Appeal Opponent Role */}
                <div className="relative" data-dropdown-anchor="true">
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1 flex items-center gap-1">
                    <Tag className="w-3 h-3 text-rose-500" />
                    <span>صفة الخصم في الاستئناف</span>
                  </label>
                  <div className="relative">
                    <input
                      ref={(el) => {
                        roleInputRefs.current['appeal-opp'] = el;
                      }}
                      type="text"
                      value={appealOpponentRole}
                      onFocus={() => {
                        setOpenAppealOppRoleMenu(true);
                        setOpenAppealClientRoleMenu(false);
                        setOpenClientDropdownIdx(null);
                        setOpenClientRoleIdx(null);
                        setOpenOppDropdownIdx(null);
                        setOpenOppRoleIdx(null);
                      }}
                      onChange={(e) => setAppealOpponentRole(e.target.value)}
                      placeholder="مستأنف ضده / مستأنف / يدوي..."
                      className="w-full liquid-glass-input rounded-xl pr-3 pl-8 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setOpenAppealOppRoleMenu((prev) => !prev);
                        setOpenAppealClientRoleMenu(false);
                      }}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-500 cursor-pointer"
                      title="قائمة صفات الاستئناف للخصم"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {openAppealOppRoleMenu && (
                    <div className="absolute top-full right-0 left-0 mt-1 z-50 bg-white dark:bg-slate-900 border border-indigo-500/40 rounded-xl shadow-2xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
                      <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                        اختر صفة الخصم في الاستئناف:
                      </div>
                      {APPEAL_PARTY_ROLES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setAppealOpponentRole(r);
                            if (!appealClientRole.trim()) {
                              if (r === 'مستأنف') setAppealClientRole('مستأنف ضده');
                              else if (r === 'مستأنف ضده') setAppealClientRole('مستأنف');
                            }
                            setOpenAppealOppRoleMenu(false);
                          }}
                          className={`w-full px-2.5 py-1.5 text-right text-xs transition-colors cursor-pointer ${
                            appealOpponentRole === r
                              ? 'bg-rose-500/20 font-bold text-rose-700 dark:text-rose-300'
                              : 'hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setAppealOpponentRole('');
                          setOpenAppealOppRoleMenu(false);
                          setTimeout(() => roleInputRefs.current['appeal-opp']?.focus(), 30);
                        }}
                        className="w-full px-2.5 py-2 text-right text-xs font-bold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                      >
                        ✍️ صفة أخرى (إدخال يدوي)...
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {appealNo || appealClientRole || appealOpponentRole
                  ? `مربوط حالياً بالاستئناف${appealNo ? ` رقم: ${appealNo}` : ''}${appealCourt ? ` — ${appealCourt}` : ''}${appealChamber ? ` (${appealChamber})` : ''}${appealClientRole ? ` • الموكل: ${appealClientRole}` : ''}${appealOpponentRole ? ` • الخصم: ${appealOpponentRole}` : ''}`
                  : 'اختياري: في حال الطعن على حكم أول درجة، يمكنك ربط رقم الاستئناف ومحكمته ودائرته وتاريخ الطعن وصفة الموكل والخصم هنا أو لاحقاً من لوحة القضية.'}
              </p>
            )}
          </div>

          {/* SECTION 1: CLIENTS (Multi-client + Role Popup & Manual Entry) */}
          <div className="p-3.5 rounded-xl bg-amber-500/[0.05] border border-amber-500/25 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-300">
                <Users className="w-4 h-4 text-amber-500" />
                <span>الموكلون في الدعوى وصفتهم القانونية ({clientParties.length}) *</span>
              </div>
              <button
                type="button"
                onClick={addClientParty}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500 text-amber-800 dark:text-amber-300 hover:text-slate-950 font-bold text-[11px] border border-amber-500/30 transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة موكل آخر</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {clientParties.map((party, idx) => {
                const q = party.name.trim().toLowerCase();
                const filteredClients = q
                  ? clients.filter((c) => (c.name || '').toLowerCase().includes(q))
                  : clients;

                return (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start p-2 rounded-xl bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10"
                  >
                    {/* Client Name + Registered Clients Popup */}
                    <div className="sm:col-span-7 relative" data-dropdown-anchor="true">
                      <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        {idx === 0 ? 'اسم الموكل الرئيسي *' : `اسم الموكل رقم ${idx + 1}`}
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          required={idx === 0}
                          value={party.name}
                          onFocus={() => {
                            setOpenClientDropdownIdx(idx);
                            setOpenOppDropdownIdx(null);
                            setOpenClientRoleIdx(null);
                            setOpenOppRoleIdx(null);
                          }}
                          onChange={(e) => {
                            updateClientParty(idx, { name: e.target.value });
                            setOpenClientDropdownIdx(idx);
                          }}
                          placeholder="اكتب اسم الموكل أو اختر من الدليل..."
                          className="w-full liquid-glass-input rounded-lg pr-3 pl-8 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setOpenClientDropdownIdx(openClientDropdownIdx === idx ? null : idx)
                          }
                          className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-500 cursor-pointer"
                          title="عرض قائمة الموكلين المسجلين"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {openClientDropdownIdx === idx && filteredClients.length > 0 && (
                        <div className="absolute top-full right-0 left-0 mt-1 z-50 bg-white dark:bg-slate-900 border border-amber-500/40 rounded-xl shadow-2xl max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
                          <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                            <span>الموكلون المسجلون ({filteredClients.length})</span>
                            <span className="text-amber-600 dark:text-amber-400">انقر للاختيار</span>
                          </div>
                          {filteredClients.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                updateClientParty(idx, { name: c.name });
                                setOpenClientDropdownIdx(null);
                              }}
                              className="w-full px-2.5 py-2 text-right hover:bg-amber-50 dark:hover:bg-amber-500/15 flex items-center justify-between text-slate-800 dark:text-slate-100 cursor-pointer"
                            >
                              <span className="flex items-center gap-1.5 font-semibold">
                                <User className="w-3 h-3 text-amber-500" />
                                <span>{c.name}</span>
                              </span>
                              {c.phone && <span className="text-[10px] text-slate-400 font-mono">{c.phone}</span>}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Client Role + Popup Dropdown + Manual Entry */}
                    <div
                      className={`${clientParties.length > 1 ? 'sm:col-span-4' : 'sm:col-span-5'} relative`}
                      data-dropdown-anchor="true"
                    >
                      <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1">
                        <Tag className="w-3 h-3 text-amber-500" />
                        <span>صفة الموكل (اختر أو اكتب يدوياً)</span>
                      </label>
                      <div className="relative">
                        <input
                          ref={(el) => {
                            roleInputRefs.current[`client-${idx}`] = el;
                          }}
                          type="text"
                          value={party.role || ''}
                          onFocus={() => {
                            setOpenClientRoleIdx(idx);
                            setOpenClientDropdownIdx(null);
                            setOpenOppDropdownIdx(null);
                            setOpenOppRoleIdx(null);
                          }}
                          onChange={(e) => updateClientParty(idx, { role: e.target.value })}
                          placeholder="مدعي / متهم / صفة يدوية..."
                          className="w-full liquid-glass-input rounded-lg pr-2.5 pl-7 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none font-medium"
                        />
                        <button
                          type="button"
                          onClick={() => setOpenClientRoleIdx(openClientRoleIdx === idx ? null : idx)}
                          className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-500 cursor-pointer"
                          title="قائمة الصفات القانونية"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {openClientRoleIdx === idx && (
                        <div className="absolute top-full right-0 left-0 mt-1 z-50 bg-white dark:bg-slate-900 border border-amber-500/40 rounded-xl shadow-2xl max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
                          <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            اختر الصفة القانونية للموكل:
                          </div>
                          {LEGAL_PARTY_ROLES.map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => handleRoleChoice('client', idx, r)}
                              className={`w-full px-2.5 py-1.5 text-right text-xs transition-colors cursor-pointer ${
                                party.role === r
                                  ? 'bg-amber-500/20 font-bold text-amber-700 dark:text-amber-300'
                                  : 'hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {r}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => handleRoleChoice('client', idx, CUSTOM_ROLE_TRIGGER)}
                            className="w-full px-2.5 py-2 text-right text-xs font-bold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                          >
                            ✍️ صفة أخرى (إدخال يدوي)...
                          </button>
                        </div>
                      )}
                    </div>

                    {clientParties.length > 1 && (
                      <div className="sm:col-span-1 flex items-end justify-end sm:pt-5">
                        <button
                          type="button"
                          onClick={() => removeClientParty(idx)}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/15 transition-colors cursor-pointer"
                          title="إزالة هذا الموكل من القضية"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* SECTION 2: OPPONENTS (Multi-opponent + Registered Opponents Popup + Role Popup & Manual Entry) */}
          <div className="p-3.5 rounded-xl bg-rose-500/[0.04] border border-rose-500/25 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                <ShieldAlert className="w-4 h-4 text-rose-500" />
                <span>الخصوم في الدعوى وصفتهم القانونية ({opponentParties.length})</span>
                {registeredOpponents.length > 0 && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                    {registeredOpponents.length} خصم مسجل مسبقاً
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={addOpponentParty}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500 text-rose-700 dark:text-rose-300 hover:text-white font-bold text-[11px] border border-rose-500/30 transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة خصم آخر</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {opponentParties.map((oppParty, idx) => {
                const qOpp = oppParty.name.trim().toLowerCase();
                const filteredOpponents = qOpp
                  ? registeredOpponents.filter((o) => o.name.toLowerCase().includes(qOpp))
                  : registeredOpponents;

                return (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start p-2 rounded-xl bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10"
                  >
                    {/* Opponent Name + Registered Opponents Popup */}
                    <div className="sm:col-span-7 relative" data-dropdown-anchor="true">
                      <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        {idx === 0 ? 'اسم الخصم الرئيسي (تظهر قائمة بالخصوم المسجلين عند الكتابة)' : `اسم الخصم رقم ${idx + 1}`}
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={oppParty.name}
                          onFocus={() => {
                            setOpenOppDropdownIdx(idx);
                            setOpenClientDropdownIdx(null);
                            setOpenClientRoleIdx(null);
                            setOpenOppRoleIdx(null);
                          }}
                          onChange={(e) => {
                            updateOpponentParty(idx, { name: e.target.value });
                            setOpenOppDropdownIdx(idx);
                          }}
                          placeholder="اكتب اسم الخصم أو اختر من الخصوم المسجلين..."
                          className="w-full liquid-glass-input rounded-lg pr-3 pl-8 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setOpenOppDropdownIdx(openOppDropdownIdx === idx ? null : idx)}
                          className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-500 cursor-pointer"
                          title="عرض قائمة الخصوم المسجلين مسبقاً"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Registered Opponents Popup */}
                      {openOppDropdownIdx === idx && filteredOpponents.length > 0 && (
                        <div className="absolute top-full right-0 left-0 mt-1 z-50 bg-white dark:bg-slate-900 border-2 border-amber-500/40 rounded-xl shadow-2xl max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5 animate-in fade-in duration-150">
                          <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                            <span className="flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-amber-500" />
                              <span>الخصوم المسجلون بالمكتب ({filteredOpponents.length})</span>
                            </span>
                            <span className="text-amber-600 dark:text-amber-400">انقر للاختيار ومنع التكرار</span>
                          </div>
                          {filteredOpponents.map((opt) => (
                            <button
                              key={opt.name}
                              type="button"
                              onClick={() => handleSelectRegisteredOpponent(idx, opt.name, opt.lastRole)}
                              className="w-full px-2.5 py-2 text-right hover:bg-amber-50 dark:hover:bg-amber-500/15 transition-colors cursor-pointer flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                                  <span>{opt.name}</span>
                                  {opt.lastRole && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                                      {opt.lastRole}
                                    </span>
                                  )}
                                </div>
                                {opt.clients.length > 0 && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    مقترن بالموكل: {opt.clients.slice(0, 2).join('، ')}
                                    {opt.clients.length > 2 ? ` (+${opt.clients.length - 2})` : ''}
                                  </div>
                                )}
                              </div>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25 shrink-0">
                                {opt.casesCount} {opt.casesCount === 1 ? 'قضية' : 'قضايا'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Opponent Role + Popup Dropdown + Manual Entry */}
                    <div
                      className={`${opponentParties.length > 1 ? 'sm:col-span-4' : 'sm:col-span-5'} relative`}
                      data-dropdown-anchor="true"
                    >
                      <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1">
                        <Tag className="w-3 h-3 text-rose-500" />
                        <span>صفة الخصم (اختر أو اكتب يدوياً)</span>
                      </label>
                      <div className="relative">
                        <input
                          ref={(el) => {
                            roleInputRefs.current[`opp-${idx}`] = el;
                          }}
                          type="text"
                          value={oppParty.role || ''}
                          onFocus={() => {
                            setOpenOppRoleIdx(idx);
                            setOpenOppDropdownIdx(null);
                            setOpenClientDropdownIdx(null);
                            setOpenClientRoleIdx(null);
                          }}
                          onChange={(e) => updateOpponentParty(idx, { role: e.target.value })}
                          placeholder="مدعى عليه / متهم / صفة يدوية..."
                          className="w-full liquid-glass-input rounded-lg pr-2.5 pl-7 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none font-medium"
                        />
                        <button
                          type="button"
                          onClick={() => setOpenOppRoleIdx(openOppRoleIdx === idx ? null : idx)}
                          className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-amber-500 cursor-pointer"
                          title="قائمة الصفات القانونية للخصم"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {openOppRoleIdx === idx && (
                        <div className="absolute top-full right-0 left-0 mt-1 z-50 bg-white dark:bg-slate-900 border border-rose-500/40 rounded-xl shadow-2xl max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
                          <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            اختر الصفة القانونية للخصم:
                          </div>
                          {LEGAL_PARTY_ROLES.map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => handleRoleChoice('opp', idx, r)}
                              className={`w-full px-2.5 py-1.5 text-right text-xs transition-colors cursor-pointer ${
                                oppParty.role === r
                                  ? 'bg-rose-500/20 font-bold text-rose-700 dark:text-rose-300'
                                  : 'hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {r}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => handleRoleChoice('opp', idx, CUSTOM_ROLE_TRIGGER)}
                            className="w-full px-2.5 py-2 text-right text-xs font-bold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                          >
                            ✍️ صفة أخرى (إدخال يدوي)...
                          </button>
                        </div>
                      )}
                    </div>

                    {opponentParties.length > 1 && (
                      <div className="sm:col-span-1 flex items-end justify-end sm:pt-5">
                        <button
                          type="button"
                          onClick={() => removeOpponentParty(idx)}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/15 transition-colors cursor-pointer"
                          title="إزالة هذا الخصم"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <span>📁</span>
              <span>يتم إنشاء مجلد الدعوى داخل مجلد الموكل والخصم دون المساس أو حذف أي قضايا سابقة لنفس الخصم.</span>
            </p>
          </div>

          {/* Subject */}
          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">موضوع الدعوى وطلباتها</label>
            <input
              type="text"
              value={sub}
              onChange={(e) => setSub(e.target.value)}
              placeholder="مثال: دعوى فسخ عقد بيع واسترداد مبالغ مالية مع التعويض"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
            />
          </div>

          {/* Case Status, Next Session Date & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">حالة القضية</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-white/10 focus:outline-none cursor-pointer"
              >
                <option value="متداولة">متداولة</option>
                <option value="قيد الإجراء والإعلان">قيد الإجراء والإعلان</option>
                <option value="حجز للحكم">حجز للحكم</option>
                <option value="محكوم فيها">محكوم فيها</option>
                <option value="مستأنفة">مستأنفة</option>
                <option value="مؤرشفة / منتهية">مؤرشفة / منتهية</option>
                {status && !['متداولة', 'قيد الإجراء والإعلان', 'حجز للحكم', 'محكوم فيها', 'مستأنفة', 'مؤرشفة / منتهية'].includes(status) && (
                  <option value={status}>{status}</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">تاريخ الجلسة القادمة</label>
              <input
                type="date"
                value={nextSessionDate}
                onChange={(e) => setNextSessionDate(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 focus:outline-none font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">ملاحظات ملف القضية</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات ميدانية أو تعليمات إدارية خاصة بملف القضية..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all"
            />
          </div>

          {/* Case Folder with Browse button — على الهاتف لا مسارات */}
          {!phoneNoPaths && (
          <div className="p-3 liquid-glass rounded-xl border border-amber-400/30 space-y-1.5 bg-amber-500/[0.03]">
            <div className="flex items-center justify-between">
              <label className="block text-amber-700 dark:text-amber-300 font-bold text-xs">
                مسار المجلد المنظم (داخل ملف الموكل والخصم):
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleBrowseDir}
                  className="flex items-center gap-1 px-2 py-0.5 liquid-glass-btn bg-amber-500/20 hover:bg-amber-500 text-amber-800 dark:text-amber-300 hover:text-slate-950 rounded-lg text-[10px] font-bold border border-amber-400/30 transition-all cursor-pointer"
                  title="استعراض مجلد من الجهاز"
                >
                  <FolderSearch className="w-3 h-3" />
                  <span>استعراض...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsManualDir(false);
                    setDir(computeSuggestedDir(no, clientParties, opponentParties));
                  }}
                  className="p-1 text-slate-400 hover:text-amber-500 rounded transition-colors cursor-pointer"
                  title="استعادة الترتيب التلقائي للمسار"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
            </div>

            <input
              type="text"
              value={dir}
              onChange={(e) => {
                setDir(e.target.value);
                setIsManualDir(true);
              }}
              placeholder={`${clientsBasePath}\\${clientParties[0]?.name || 'اسم_الموكل'}\\${opponentParties[0]?.name || 'اسم_الخصم'}\\دعوى_${no || 'رقم_القضية'}`}
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-all font-mono text-[11px]"
            />
            <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <span>⚡</span>
              <span>تنظيم وتفريع آمن: مجلد الموكل ← مجلد الخصم ← دعوى مستقلة لكل قضية مع الاحتفاظ بكافة القضايا.</span>
            </p>
          </div>
          )}

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 liquid-glass-btn bg-slate-100 dark:bg-white/[0.05] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 rounded-xl transition-all font-medium border border-slate-300 dark:border-white/10 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isCreatingFolder}
              className="px-4 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl transition-all border-amber-400/40 shadow-[0_0_12px_rgba(245,158,11,0.25)] cursor-pointer disabled:opacity-60"
            >
              {isCreatingFolder ? 'جارٍ تنظيم المجلدات...' : isEditing ? 'حفظ التعديلات' : 'فتح ملف القضية'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
