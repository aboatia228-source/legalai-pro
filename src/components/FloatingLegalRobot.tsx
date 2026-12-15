import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Send, X, Trash2, Brain, Scale, BookMarked } from 'lucide-react';
import { APP_MODULE_GUIDE } from '../lib/appKnowledge';
import { getHubBaseUrl } from '../lib/hubEndpoint';
import {
  CaseItem,
  Client,
  DocumentItem,
  ExecutionItem,
  FinanceTransaction,
  NoteItem,
  Session,
  TabId,
} from '../types';
import {
  JudicialDraftSeed,
  buildJudicialCaseContext,
  requestAssistantChat,
  searchLegalEncyclopedia,
} from '../lib/judicialAiClient';

export interface FloatingLegalRobotProps {
  onNavigateTab: (tab: TabId) => void;
  onOpenCaseModal: () => void;
  onOpenClientModal: () => void;
  onOpenSessionModal: () => void;
  onOpenTransactionModal: () => void;
  onOpenJudicialDraft?: (seed: Omit<JudicialDraftSeed, 'id'>) => void;
  onSaveNote?: (note: Omit<NoteItem, 'id'>) => void;
  clients: Client[];
  cases: CaseItem[];
  sessions: Session[];
  executions?: ExecutionItem[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
  financeTransactions: FinanceTransaction[];
  activeTab?: TabId;
  officeName?: string;
  userName?: string;
  onNotify?: (msg: string) => void;
}

interface StoredActionDescriptor {
  kind: 'navigate' | 'modal' | 'draft' | 'note';
  label: string;
  tab?: TabId;
  modal?: 'case' | 'client' | 'session' | 'transaction';
  draftPayload?: Omit<JudicialDraftSeed, 'id'>;
  notePayload?: { title: string; content: string; caseId?: string; caseNo?: string; clientName?: string; court?: string };
}

interface ChatMessage {
  id: number;
  from: 'bot' | 'user';
  text: string;
  actions?: StoredActionDescriptor[];
  followUps?: string[];
  /** مين اللي رد فعلاً: مودل جهاز المكتب ولا محرك المكتب المحلي */
  sourceLabel?: string;
  /** مواد الموسوعة اللي الرد اتبني عليها — كل صف بمرجعه */
  citations?: Array<{ citation: string; snippet: string; source?: string }>;
}

const CHAT_STORAGE_KEY = 'legalai_floating_assistant_history_v1';
// الموسوعة مش متاحة على الجهاز ده؟ بنتعلّمها مرة واحدة بدل ما نستنى في كل سؤال.
let encyclopediaUnavailable = false;

const normalize = (s: string): string =>
  (s || '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[؟?!.,،؛:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const hasAny = (q: string, words: string[]): boolean => words.some((w) => q.includes(normalize(w)));

const toLocalIso = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatMoney = (n: number): string => `${Math.round(n).toLocaleString('ar-EG')} ج.م`;

const TAB_LABELS: Record<string, string> = {
  dashboard: 'الرئيسية',
  clients: 'الموكلون',
  'calendar-sessions': 'رول الجلسات',
  cases: 'القضايا',
  'case-document-scanner': 'الماسح الضوئي للمستندات',
  'review-cases': 'مراجعة القضايا',
  finance: 'المالية',
  notes: 'المفكرة',
  'execution-notices': 'الإعلانات والتنفيذ',
  borrowing: 'إعارة المستندات',
  'ai-assistant': 'الذكاء القضائي واستوديو A4',
  'gov-browser': 'المتصفح الحكومي',
  encyclopedia: 'الموسوعة',
  'mesh-sync': 'الربط والمزامنة',
  settings: 'الإعدادات',
};

const TAB_KEYWORDS: Array<{ tab: TabId; words: string[] }> = [
  { tab: 'dashboard', words: ['الرئيسيه', 'لوحه التحكم', 'البدايه', 'الصفحه الرئيسيه'] },
  { tab: 'clients', words: ['الموكلين', 'الموكلون', 'العملاء'] },
  { tab: 'calendar-sessions', words: ['رول الجلسات', 'التقويم', 'جدول الجلسات', 'الرول'] },
  { tab: 'cases', words: ['القضايا', 'الدعاوي', 'ملفات القضايا'] },
  { tab: 'finance', words: ['الماليه', 'الحسابات', 'الخزينه'] },
  { tab: 'notes', words: ['المفكره', 'الملاحظات'] },
  { tab: 'execution-notices', words: ['الاعلانات', 'التنفيذ', 'المحضرين'] },
  { tab: 'borrowing', words: ['الاعاره', 'اعاره المستندات'] },
  { tab: 'ai-assistant', words: ['استوديو الصياغه', 'الذكاء القضائي', 'صياغه الدعاوي'] },
  { tab: 'gov-browser', words: ['المتصفح الحكومي', 'المواقع الحكوميه'] },
  { tab: 'encyclopedia', words: ['الموسوعه', 'مفاتيح الاجراءات'] },
  { tab: 'mesh-sync', words: ['المزامنه', 'الربط الشبكي'] },
  { tab: 'settings', words: ['الاعدادات', 'المظهر'] },
];

const NAV_VERBS = ['افتح', 'اذهب', 'روح', 'خدني', 'وديني', 'انتقل', 'اعرض', 'ورني'];
const ADD_VERBS = ['اضف', 'اضافه', 'اضيف', 'سجل', 'افتح نافذه اضافه', 'عايز اضيف'];

const QUICK_CHIPS = [
  'ملخص اليوم',
  'جلسات غدًا',
  'ملخص مالي',
  'احسب ميعاد استئناف مدني',
  'ما الدفوع في جنحة تبديد؟',
  'اقترح صياغة عريضة دعوى',
];

export const FloatingLegalRobot: React.FC<FloatingLegalRobotProps> = ({
  onNavigateTab,
  onOpenCaseModal,
  onOpenClientModal,
  onOpenSessionModal,
  onOpenTransactionModal,
  onOpenJudicialDraft,
  onSaveNote,
  clients,
  cases,
  sessions,
  executions = [],
  notes = [],
  documents = [],
  financeTransactions,
  activeTab = 'dashboard',
  officeName,
  userName,
  onNotify,
}) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem(CHAT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore invalid cache
    }
    return [];
  });
  const [typing, setTyping] = useState(false);
  const idRef = useRef<number>(
    messages.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0) + 1
  );
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeClients = useMemo(() => (clients || []).filter((c) => !c.isDeleted), [clients]);
  const activeCases = useMemo(() => (cases || []).filter((c) => !c.isDeleted), [cases]);
  const activeSessions = useMemo(() => (sessions || []).filter((s) => !s.isDeleted), [sessions]);
  const activeTx = useMemo(() => (financeTransactions || []).filter((t) => !t.isDeleted), [financeTransactions]);
  const activeDocs = useMemo(() => (documents || []).filter((d) => !d.isDeleted), [documents]);
  const activeExecutions = useMemo(() => (executions || []).filter((e) => !e.isDeleted), [executions]);
  const activeNotes = useMemo(() => (notes || []).filter((n) => !n.isDeleted), [notes]);

  // مين بيشتغل فعلاً على الجهاز ده: مودل جهاز المكتب (لو الجهاز هو المكتب أو
  // المكتب متاح على الشبكة) ولا محرك المكتب المحلي على بيانات المكتب.
  const platform: 'desktop' | 'phone' = (() => {
    if (typeof window === 'undefined') return 'desktop';
    const cap = (window as any).Capacitor;
    if (cap?.isNativePlatform?.()) return 'phone';
    return 'desktop';
  })();
  const hubModelReachable = (() => {
    if (platform === 'desktop') return true;
    try {
      return Boolean(getHubBaseUrl());
    } catch {
      return false;
    }
  })();
  const engineLabel =
    platform === 'desktop'
      ? 'مودل جهاز المكتب — بياناتك والموسوعة'
      : hubModelReachable
        ? 'بيسأل مودل المكتب — ومحلي لو قطعت'
        : 'محرك المكتب على بياناتك — بدون إنترنت';

  const selectedCase = useMemo(
    () => (selectedCaseId ? activeCases.find((c) => c.id === selectedCaseId) || null : null),
    [activeCases, selectedCaseId]
  );

  const todayIso = toLocalIso(new Date());
  const tomorrowIso = toLocalIso(new Date(Date.now() + 86400000));

  const sessionsOn = (iso: string) =>
    activeSessions
      .filter((s) => s.date === iso && !s.isArchived)
      .sort((a, b) => (a.court || '').localeCompare(b.court || ''));

  const nextId = () => idRef.current++;

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // ignore storage quota errors
    }
  }, [messages]);

  const buildGreeting = (): ChatMessage => {
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'صباح الخير' : hour < 18 ? 'مساء الخير' : 'مساء النور';
    const name = (userName || '').trim();
    const todayCount = sessionsOn(todayIso).length;
    const tomorrowCount = sessionsOn(tomorrowIso).length;
    let text = `${hello}${name ? ` يا ${name}` : ''}. أنا المستشار القضائي الذكي لمكتب ${officeName || 'المكتب'}. `;
    if (todayCount > 0) {
      text += `لديك اليوم ${todayCount} جلسة${tomorrowCount ? ` وغداً ${tomorrowCount}` : ''}. `;
    } else if (tomorrowCount > 0) {
      text += `لا جلسات اليوم، ولديك غداً ${tomorrowCount} جلسة. `;
    }
    text += 'يمكنك سؤالي عن أي مسألة قانونية أو مواعيد طعن أو دفوع، أو استدعاء بيانات القضايا والجلسات فوراً.';
    return {
      id: nextId(),
      from: 'bot',
      text,
      actions:
        todayCount > 0
          ? [{ kind: 'navigate', label: 'فتح رول الجلسات', tab: 'calendar-sessions' }]
          : [],
    };
  };

  useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([buildGreeting()]);
    }
    if (open) setTimeout(() => inputRef.current?.focus(), 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, typing, open]);

  const executeAction = (action: StoredActionDescriptor) => {
    if (action.kind === 'navigate' && action.tab) {
      onNavigateTab(action.tab);
      setOpen(false);
      return;
    }
    if (action.kind === 'modal') {
      if (action.modal === 'case') onOpenCaseModal();
      if (action.modal === 'client') onOpenClientModal();
      if (action.modal === 'session') onOpenSessionModal();
      if (action.modal === 'transaction') onOpenTransactionModal();
      setOpen(false);
      return;
    }
    if (action.kind === 'draft' && action.draftPayload) {
      if (onOpenJudicialDraft) {
        onOpenJudicialDraft(action.draftPayload);
        setOpen(false);
      } else {
        onNavigateTab('ai-assistant');
        setOpen(false);
      }
      return;
    }
    if (action.kind === 'note' && action.notePayload && onSaveNote) {
      onSaveNote({
        title: action.notePayload.title,
        content: action.notePayload.content,
        caseId: action.notePayload.caseId,
        caseNo: action.notePayload.caseNo,
        clientName: action.notePayload.clientName,
        court: action.notePayload.court,
        category: 'مذكرة دفاع',
        color: 'amber',
        created_at: todayIso,
      });
      onNotify?.('تم حفظ الرد في المفكرة القانونية بنجاح');
    }
  };

  // أوامر المكتب السريعة الفورية (بدون تأخير شبكة)
  const tryLocalOfficeCommand = (
    raw: string
  ): { text: string; actions?: StoredActionDescriptor[] } | null => {
    const q = normalize(raw);
    if (!q) return null;

    if (hasAny(q, ['جلسات اليوم', 'جلسه اليوم', 'ملخص اليوم', 'جدول اليوم', 'مواعيد اليوم']) && q.split(' ').length <= 4) {
      const list = sessionsOn(todayIso);
      if (!list.length) {
        return {
          text: 'لا توجد جلسات مسجلة اليوم.',
          actions: [{ kind: 'modal', label: 'إضافة جلسة', modal: 'session' }],
        };
      }
      const lines = list
        .slice(0, 8)
        .map((s, i) => `${i + 1}. ${s.no || 'بدون رقم'} — ${s.client || 'موكل غير محدد'}${s.court ? ` (${s.court})` : ''}`);
      return {
        text: `جلسات اليوم (${list.length}):\n${lines.join('\n')}`,
        actions: [{ kind: 'navigate', label: 'فتح رول الجلسات', tab: 'calendar-sessions' }],
      };
    }

    if (hasAny(q, ['جلسات غدا', 'جلسات بكره', 'جدول غد']) && q.split(' ').length <= 4) {
      const list = sessionsOn(tomorrowIso);
      if (!list.length) {
        return {
          text: 'لا توجد جلسات مسجلة غداً.',
          actions: [{ kind: 'modal', label: 'إضافة جلسة', modal: 'session' }],
        };
      }
      const lines = list
        .slice(0, 8)
        .map((s, i) => `${i + 1}. ${s.no || 'بدون رقم'} — ${s.client || ''}${s.court ? ` (${s.court})` : ''}`);
      return {
        text: `جلسات غداً (${list.length}):\n${lines.join('\n')}`,
        actions: [{ kind: 'navigate', label: 'فتح رول الجلسات', tab: 'calendar-sessions' }],
      };
    }

    if (hasAny(q, ['ملخص مالي', 'الوضع المالي', 'الرصيد الصافي']) && q.split(' ').length <= 4) {
      const income = activeTx.filter((t) => t.type === 'income').reduce((a, t) => a + (Number(t.amount) || 0), 0);
      const expense = activeTx.filter((t) => t.type === 'expense').reduce((a, t) => a + (Number(t.amount) || 0), 0);
      return {
        text: `الملخص المالي للمكتب:\n• الإيرادات والأتعاب: ${formatMoney(income)}\n• المصروفات: ${formatMoney(expense)}\n• الرصيد الصافي: ${formatMoney(income - expense)}`,
        actions: [
          { kind: 'navigate', label: 'فتح المالية', tab: 'finance' },
          { kind: 'modal', label: 'تسجيل معاملة', modal: 'transaction' },
        ],
      };
    }

    if (hasAny(q, ADD_VERBS) && q.split(' ').length <= 5) {
      if (hasAny(q, ['موكل', 'عميل'])) {
        return {
          text: 'يمكنك إضافة الموكل الجديد مباشرة من النافذة المخصصة.',
          actions: [{ kind: 'modal', label: 'فتح نافذة الموكل', modal: 'client' }],
        };
      }
      if (hasAny(q, ['قضيه', 'دعوي'])) {
        return {
          text: 'يمكنك تسجيل القضية الجديدة مباشرة من النافذة المخصصة.',
          actions: [{ kind: 'modal', label: 'فتح نافذة القضية', modal: 'case' }],
        };
      }
      if (hasAny(q, ['جلسه'])) {
        return {
          text: 'يمكنك إدراج الجلسة مباشرة في الرول.',
          actions: [{ kind: 'modal', label: 'فتح نافذة الجلسة', modal: 'session' }],
        };
      }
      if (hasAny(q, ['معامله', 'مصروف', 'اتعاب'])) {
        return {
          text: 'يمكنك تسجيل المعاملة المالية مباشرة.',
          actions: [{ kind: 'modal', label: 'فتح نافذة المعاملة', modal: 'transaction' }],
        };
      }
    }

    const navTarget = TAB_KEYWORDS.find((k) => hasAny(q, k.words));
    if (navTarget && (hasAny(q, NAV_VERBS) || q.split(' ').length <= 3)) {
      onNavigateTab(navTarget.tab);
      setOpen(false);
      onNotify?.(`تم فتح قسم ${TAB_LABELS[navTarget.tab]}`);
      return { text: `تم فتح قسم «${TAB_LABELS[navTarget.tab]}».` };
    }

    return null;
  };

  // إجابة محلية من بيانات المكتب نفسها — بدون أي خادم أو مفتاح.
  // لو السؤال برّه اللي عندنا، بنقولها بصراحة بدل ما نخترع إجابة أو مرجع.
  const buildLocalFallback = (raw: string): { text: string; actions?: StoredActionDescriptor[]; sourceLabel?: string } => {
    const q = normalize(raw);
    const income = activeTx.filter((t) => t.type === 'income').reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const expense = activeTx.filter((t) => t.type === 'expense').reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const upcoming = activeSessions
      .filter((s) => s.date >= todayIso && !s.isArchived)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (hasAny(q, ['كام موكل', 'عدد الموكلين', 'الموكلين'])) {
      return {
        text: `عندك ${activeClients.length} موكل مسجّل في المكتب.`,
        actions: [{ kind: 'navigate', label: 'فتح الموكلين', tab: 'clients' }],
      };
    }
    if (hasAny(q, ['كام قضيه', 'عدد القضايا', 'القضايا النشطه'])) {
      return {
        text: `عندك ${activeCases.length} قضية مسجّلة.`,
        actions: [{ kind: 'navigate', label: 'فتح القضايا', tab: 'cases' }],
      };
    }
    if (hasAny(q, ['المواعيد القادمه', 'الجلسات القادمه', 'اقرب جلسه'])) {
      if (!upcoming.length) return { text: 'مفيش جلسات قادمة مسجّلة في الرول.' };
      const lines = upcoming
        .slice(0, 6)
        .map((x, i) => `${i + 1}. ${x.date} — ${x.no || 'بدون رقم'} — ${x.client || 'موكل غير محدد'}${x.court ? ` (${x.court})` : ''}`);
      return {
        text: `أقرب ${Math.min(6, upcoming.length)} جلسة:\n${lines.join('\n')}`,
        actions: [{ kind: 'navigate', label: 'فتح الرول', tab: 'calendar-sessions' }],
      };
    }
    if (hasAny(q, ['مصروفات ميدانيه', 'المصروف الميداني', 'مصاريف ميدانيه'])) {
      const field = activeTx.filter(
        (t) => t.type === 'expense' && ((t as any).scope === 'field' || (t as any).device_type === 'mobile')
      );
      const total = field.reduce((a, t) => a + (Number(t.amount) || 0), 0);
      return {
        text: field.length
          ? `المصروفات الميدانية: ${field.length} بند بإجمالي ${formatMoney(total)} — داخلة في مصروفات الخزينة وبتتخصم من صافي الرصيد مرة واحدة.`
          : 'مفيش مصروفات ميدانية مسجّلة.',
        actions: [{ kind: 'navigate', label: 'فتح المصروفات الميدانية', tab: 'field-expenses' }],
      };
    }
    if (hasAny(q, ['الاعلانات', 'التنفيذ', 'الخبرا'])) {
      return {
        text: `عندك ${activeExecutions.length} بند إعلان/تنفيذ/خبراء مسجّل.`,
        actions: [{ kind: 'navigate', label: 'فتح الإعلانات والتنفيذ', tab: 'execution-notices' }],
      };
    }
    if (hasAny(q, ['الملاحظات', 'المفكره'])) {
      return {
        text: `عندك ${activeNotes.length} ملاحظة مسجّلة.`,
        actions: [{ kind: 'navigate', label: 'فتح المفكرة', tab: 'notes' }],
      };
    }
    // أسئلة عن البرنامج نفسه: من دليل وحدات التطبيق.
    const guideHit = APP_MODULE_GUIDE.find((g) => {
      const words = normalize(`${g.label} ${g.purpose}`).split(' ').filter((w) => w.length >= 4);
      return hasAny(q, words.slice(0, 6));
    });
    if (guideHit) {
      return {
        text: `${guideHit.label}: ${guideHit.purpose}${guideHit.steps?.length ? `\nخطوات: ${guideHit.steps.join(' — ')}` : ''}`,
        actions: [{ kind: 'navigate', label: `فتح ${guideHit.label}`, tab: guideHit.id as TabId }],
      };
    }
    // مش عارف: بنقولها بصراحة.
    return {
      text:
        'مش قادر أجاوب على السؤال ده من بيانات المكتب اللي عندي (الموكلين، القضايا، الجلسات، المالية، المصروفات الميدانية، الإعلانات، الملاحظات).\n' +
        'أقدر أقولك: «جلسات اليوم»، «جلسات بكره»، «المواعيد القادمة»، «ملخص مالي»، «المصروفات الميدانية»، «كام موكل»، «كام قضية».\n' +
        'ولو السؤال قانوني محتاج رأي أو صياغة، اكتبه في استوديو الصياغة أو راجع معايا وقائع القضية من الملف.',
      actions: [{ kind: 'navigate', label: 'فتح القضايا', tab: 'cases' }],
    };
  };

  const send = async (textRaw?: string) => {
    const text = (textRaw ?? input).trim();
    if (!text || typing) return;

    const userMsg: ChatMessage = { id: nextId(), from: 'user', text };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');

    const localMatch = tryLocalOfficeCommand(text);
    if (localMatch) {
      setMessages((prev) => [
        ...prev,
        { id: nextId(), from: 'bot', text: localMatch.text, actions: localMatch.actions },
      ]);
      return;
    }

    // المودل المدمج فقط: مفيش خادم ولا مفتاح. أي موديل خارجي يتفعّل يدويًا من
    // إعداد داخلي (مش في الواجهة) بعد ما يبقى موجود فعلاً.
    // الموسوعة القانونية: استرجاع أولًا (من المكتب)، والرد بيتبني على اللي رجع بس.
    // لو المكتب رد إن الموسوعة مش متاحة مرة واحدة، ما بنحاولش تاني في نفس الجلسة —
    // عشان السؤال ما يستناش ٧ ثوانٍ كل مرة بسبب حاجة مش موجودة.
    try {
      if (encyclopediaUnavailable) throw new Error('skip');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      let encyclopedia: Awaited<ReturnType<typeof searchLegalEncyclopedia>> | null = null;
      try {
        encyclopedia = await searchLegalEncyclopedia(text, 4, controller.signal);
      } finally {
        clearTimeout(timer);
      }
      if (encyclopedia && encyclopedia.deadlines.length) {
        const dl = encyclopedia.deadlines;
        const body = dl
          .map((d, i) => `${i + 1}. ${d.ar} — ${d.citation}\nالميعاد: ${d.duration}\nيبدأ: ${d.start}\nيقطعه: ${d.interruption}`)
          .join('\n\n');
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            from: 'bot',
            text:
              `المواعيد من الموسوعة:\n\n${body}` +
              (dl.some((d) => !d.verified)
                ? '\n\nتنبيه التحقق: نص المادة المذكورة لم يُطابَق بعد بمصدرين مستقلين، راجعه قبل الاعتماد عليه.'
                : ''),
            citations: dl.map((d) => ({ citation: d.citation, snippet: String(d.text || '').slice(0, 240) })),
            sourceLabel: 'الموسوعة القانونية — بالمواد والمراجع',
            actions: [{ kind: 'navigate', label: 'فتح الموسوعة', tab: 'encyclopedia' }],
          },
        ]);
        setTyping(false);
        return;
      }
      if (encyclopedia && !encyclopedia.deadlines.length && encyclopedia.notes.length) {
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            from: 'bot',
            text: `بحثت في الموسوعة ولم أجد ميعاداً مؤكداً لسؤالك:\n\n${encyclopedia!.notes.map((n, i) => `${i + 1}. ${n}`).join('\n\n')}\n\nتنبيه التحقق: لا أذكر ميعاداً من مجرد تطابق كلمات.`,
            sourceLabel: 'الموسوعة القانونية — بحثت ولم أجد',
            actions: [{ kind: 'navigate', label: 'فتح الموسوعة', tab: 'encyclopedia' }],
          },
        ]);
        setTyping(false);
        return;
      }
      if (encyclopedia && encyclopedia.found && encyclopedia.documents.length) {
        const docs = encyclopedia.documents.slice(0, 4);
        const lines = docs.map((doc, index) => `${index + 1}. ${doc.citation}\n«${String(doc.snippet || '').trim()}»`);
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            from: 'bot',
            text: `من الموسوعة القانونية — ${docs.length} مرجع مرتبط بسؤالك:\n\n${lines.join('\n\n')}`,
            citations: docs.map((doc) => ({
              citation: doc.citation,
              snippet: String(doc.snippet || '').trim(),
              source: doc.source,
            })),
            sourceLabel: 'الموسوعة القانونية — بالمواد والمراجع',
            actions: [{ kind: 'navigate', label: 'فتح الموسوعة', tab: 'encyclopedia' }],
          },
        ]);
        setTyping(false);
        return;
      }
    } catch {
      // المكتب مش متاح أو الموسوعة مش محمّلة — بنكمل للمحرك المحلي بهدوء.
      encyclopediaUnavailable = true;
    }

    if (!hubModelReachable) {
      const local = buildLocalFallback(text);
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          from: 'bot',
          text: local.text,
          actions: local.actions,
          sourceLabel: local.sourceLabel || 'محرك المكتب المحلي',
        },
      ]);
      setTyping(false);
      return;
    }

    setTyping(true);
    try {
      const income = activeTx.filter((t) => t.type === 'income').reduce((a, t) => a + (Number(t.amount) || 0), 0);
      const expense = activeTx.filter((t) => t.type === 'expense').reduce((a, t) => a + (Number(t.amount) || 0), 0);
      const todaySessionsList = sessionsOn(todayIso);
      const upcomingSessionsList = activeSessions
        .filter((s) => s.date >= todayIso && !s.isArchived)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 8);

      const matchedCaseForPrompt =
        selectedCase ||
        activeCases.find((c) => {
          const normText = normalize(text);
          return (
            (c.no && normText.includes(normalize(c.no))) ||
            (c.client && c.client.length >= 4 && normText.includes(normalize(c.client)))
          );
        }) ||
        null;

      const caseCtx = matchedCaseForPrompt
        ? buildJudicialCaseContext({
            caseItem: matchedCaseForPrompt,
            clients,
            sessions,
            executions,
            notes,
            documents,
          })
        : null;

      const controller = new AbortController();
      const hubTimer = setTimeout(() => controller.abort(), 8000);
      let response: Awaited<ReturnType<typeof requestAssistantChat>>;
      try {
        response = await requestAssistantChat({
        message: text,
        messages: nextHistory.slice(-12).map((m) => ({ from: m.from, text: m.text })),
        officeSummary: {
          officeName,
          activeTab,
          clientsCount: activeClients.length,
          casesCount: activeCases.length,
          documentsCount: activeDocs.length,
          netBalance: income - expense,
          todaySessions: todaySessionsList.slice(0, 8).map((s) => ({
            no: s.no,
            client: s.client,
            court: s.court,
            action: s.action,
          })),
          upcomingSessions: upcomingSessionsList.map((s) => ({
            date: s.date,
            no: s.no,
            client: s.client,
            court: s.court,
            action: s.action,
          })),
          recentCases: activeCases.slice(0, 12).map((c) => ({
            no: c.no,
            client: c.client,
            opp: c.opp,
            sub: c.sub,
            court: c.court,
          })),
        },
        activeCaseContext: caseCtx,
        }, controller.signal);
      } finally {
        clearTimeout(hubTimer);
      }

      const actions: StoredActionDescriptor[] = [];
      if (response.draftIntent?.hasDraft) {
        actions.push({
          kind: 'draft',
          label: 'فتح الصياغة في استوديو A4',
          draftPayload: {
            category: (response.draftIntent.category as any) || 'civil',
            caseId: matchedCaseForPrompt?.id,
            lawsuitType: response.draftIntent.title || 'صياغة قانونية',
            marginTitle: response.draftIntent.title || 'مذكرة',
            facts: response.draftIntent.facts,
            customRequests: response.draftIntent.requests,
          },
        });
      }
      if (response.noteDraft?.hasNote && onSaveNote) {
        actions.push({
          kind: 'note',
          label: 'حفظ بالمفكرة',
          notePayload: {
            title: response.noteDraft.title || 'استشارة قانونية',
            content: response.noteDraft.content || response.reply,
            caseId: matchedCaseForPrompt?.id,
            caseNo: matchedCaseForPrompt?.no,
            clientName: matchedCaseForPrompt?.client,
            court: matchedCaseForPrompt?.court,
          },
        });
      }
      if (response.suggestedTab && TAB_LABELS[response.suggestedTab]) {
        actions.push({
          kind: 'navigate',
          label: `فتح ${TAB_LABELS[response.suggestedTab]}`,
          tab: response.suggestedTab as TabId,
        });
      }

      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          from: 'bot',
          text: response.reply,
          actions,
          followUps: response.followUpPrompts,
          sourceLabel: 'مودل جهاز المكتب',
        },
      ]);
    } catch {
      // مفيش خادم ولا مفتاح: بنجاوب من بيانات المكتب نفسها، ولو مش عارفين بنقولها.
      const local = buildLocalFallback(text);
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          from: 'bot',
          text: local.text,
          actions: local.actions,
          sourceLabel: local.sourceLabel || 'محرك المكتب المحلي',
        },
      ]);
    } finally {
      setTyping(false);
    }
  };

  const clearChat = () => {
    const g = buildGreeting();
    setMessages([g]);
    try {
      localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <>
      {/* زر المساعد العائم */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="فتح المستشار القضائي الذكي"
          title="المستشار القضائي الذكي"
          className="fixed left-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6 z-40 w-14 h-14 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 text-slate-950 shadow-xl shadow-amber-500/30 border border-amber-300/60 flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
        >
          <Bot className="w-7 h-7" />
        </button>
      )}

      {/* نافذة المحادثة */}
      {open && (
        <div
          dir="rtl"
          role="dialog"
          aria-label="المستشار القضائي الذكي"
          className="fixed left-3 right-3 sm:right-auto sm:left-4 bottom-20 md:bottom-6 z-40 sm:w-[410px] w-auto max-w-[calc(100vw-1.5rem)] max-h-[80vh] flex flex-col rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 shadow-2xl"
        >
          {/* الرأس */}
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-gradient-to-l from-amber-500 to-amber-600 text-slate-950 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-white/90 flex items-center justify-center shrink-0">
                <Brain className="w-5 h-5 text-amber-700" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-extrabold truncate">المستشار القضائي الذكي</div>
                <div className="text-[11px] opacity-85 truncate" title={engineLabel}>
                  {engineLabel}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={clearChat}
                title="محادثة جديدة"
                aria-label="محادثة جديدة"
                className="p-1.5 rounded-lg hover:bg-black/10 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="إغلاق"
                aria-label="إغلاق"
                className="p-1.5 rounded-lg hover:bg-black/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* ربط المحادثة بقضية محددة */}
          {activeCases.length > 0 && (
            <div className="px-3 py-2 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-950 flex items-center gap-2 shrink-0">
              <Scale className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <select
                value={selectedCaseId}
                onChange={(e) => setSelectedCaseId(e.target.value)}
                className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="">السياق: عموم سجلات المكتب ({activeCases.length} قضية)</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    سياق القضية: {c.no} — {c.client}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* الرسائل */}
          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-[240px] bg-slate-50 dark:bg-slate-950/60">
            {messages.map((m) => (
              <div key={m.id} className={`flex ${m.from === 'user' ? 'justify-start' : 'justify-end'}`}>
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-line ${
                    m.from === 'user'
                      ? 'bg-amber-500 text-slate-950 rounded-br-sm font-medium'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-white/10 rounded-bl-sm'
                  }`}
                >
                  {m.text}
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {m.citations.map((c, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            if (c.source) window.open(c.source, '_blank', 'noopener');
                          }}
                          className="w-full text-right px-2 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[10.5px] font-semibold text-amber-800 dark:text-amber-200 cursor-pointer"
                          title={c.source || ''}
                        >
                          {c.citation}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.sourceLabel && (
                    <div className="mt-1.5 text-[9.5px] font-semibold text-slate-500 dark:text-slate-400">
                      {m.sourceLabel}
                    </div>
                  )}

                  {m.actions && m.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2.5 pt-2 border-t border-slate-100 dark:border-white/10">
                      {m.actions.map((a, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => executeAction(a)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 cursor-pointer whitespace-nowrap"
                        >
                          {a.kind === 'note' && <BookMarked className="w-3 h-3" />}
                          {a.kind === 'draft' && <Scale className="w-3 h-3" />}
                          <span>{a.label}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {m.followUps && m.followUps.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {m.followUps.map((q, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => send(q)}
                          className="text-right px-2 py-1 rounded-md text-[11px] bg-slate-100 dark:bg-slate-700/70 hover:bg-amber-500/20 text-slate-700 dark:text-slate-200 cursor-pointer transition"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {typing && (
              <div className="flex justify-end">
                <div className="px-3 py-2 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400">
                  جاري البحث والتحليل القانوني...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* الاقتراحات */}
          <div className="flex flex-wrap gap-1.5 px-3 py-2 border-t border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shrink-0 min-w-0 w-full">
            {QUICK_CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => send(c)}
                className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 hover:bg-amber-500/20 cursor-pointer whitespace-nowrap"
              >
                {c}
              </button>
            ))}
          </div>

          {/* الإدخال */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="flex items-center gap-2 px-3 py-2.5 border-t border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shrink-0 min-w-0 w-full"
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="اسأل عن دفوع، ميعاد طعن، صياغة، أو جلسات..."
              className="flex-1 min-w-0 rounded-xl px-3 py-2 text-sm bg-slate-100 dark:bg-white/10 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            <button
              type="submit"
              disabled={!input.trim() || typing}
              aria-label="إرسال"
              className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4 -scale-x-100" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};

export default FloatingLegalRobot;
