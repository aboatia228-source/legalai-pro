import SHARED from '../../shared/ui-strings.json';
import { UI } from './uiText';
import {
  CaseItem,
  Client,
  DocumentItem,
  FinanceTransaction,
  ExecutionItem,
  BorrowItem,
  LawyerProfile,
  ClientSettlementRecord,
  NoteItem,
  ReviewCaseItem,
  Session,
} from '../types';
import { computeFinanceTotals } from './financeTotals';
import { formatNumber, formatDate } from './format';
import {
  doesCaseBelongToClient,
  formatPartiesSummary,
  getCaseClientsList,
  getCaseOpponentsList,
  normalizePartyName,
} from './folderUtils';
import {
  doesSessionMatchCase,
  findCaseForSession,
  getArabicDayName,
  getCaseSessionsTimeline,
  getSessionLitigationDegree,
  getTodayDateStr,
  isSessionEndedOrArchived,
} from './sessionUtils';
import { APP_LOGO_PRINT_DATA_URI } from './appLogo';
import { escapeHtml } from './htmlEscape';

export { escapeHtml };


function getLetterheadHtml(profile?: LawyerProfile, docTitle?: string, metaRight?: string): string {
  const officeTitle = profile?.name?.trim() || UI.t35;
  const subTitle = profile?.title?.trim() || 'نظام إدارة مكاتب المحاماة الذكي';
  const contactParts = [
    profile?.union ? `قيد نقابي: ${escapeHtml(profile.union)}` : '',
    profile?.phone ? `هاتف: ${escapeHtml(profile.phone)}` : '',
    profile?.address ? `العنوان: ${escapeHtml(profile.address)}` : '',
  ].filter(Boolean);

  return `
    <div class="letterhead">
      <div class="lh-right">
        <div class="lh-brand">⚖️ ${escapeHtml(officeTitle)}</div>
        <div class="lh-sub">${escapeHtml(subTitle)}</div>
        ${contactParts.length > 0 ? `<div class="lh-contact">${contactParts.join(' • ')}</div>` : ''}
      </div>
      <div class="lh-left">
        <div class="lh-left-meta">
          <div class="lh-doc-title">${escapeHtml(docTitle || 'مستند رسمي')}</div>
          <div class="lh-date">تاريخ الإصدار: ${escapeHtml(metaRight || formatDate(new Date()))}</div>
        </div>
        <div class="lh-logo-box">
          <img class="lh-logo" src="${APP_LOGO_PRINT_DATA_URI}" alt="شعار التطبيق" />
        </div>
      </div>
    </div>
  `;
}


/** لون اللوحة الحالية — مستندات الطباعة بتاخد نفس أكسنت الثيم بدل لون ثابت. */
function paletteAccent(): { primary: string; hover: string; dark: string } {
  try {
    const styles = getComputedStyle(document.documentElement);
    const primary = (styles.getPropertyValue('--accent-primary') || '#D4A017').trim();
    const hover = (styles.getPropertyValue('--accent-primary-hover') || primary).trim();
    const dark = (styles.getPropertyValue('--accent-text') || primary).trim();
    return { primary, hover, dark };
  } catch {
    return { primary: '#D4A017', hover: '#B8860B', dark: '#8A6408' };
  }
}

export function wrapA4RtlDocument(title: string, bodyHtml: string, extraCss = ''): string {
  const a = paletteAccent();
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      direction: rtl;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
      font-size: 12px;
      line-height: 1.65;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page-wrap {
      padding: 18px 22px;
      max-width: 100%;
    }
    .letterhead {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2.5px solid ${a.primary};
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    .lh-brand {
      font-size: 18px;
      font-weight: 800;
      color: #0f172a;
    }
    .lh-sub {
      font-size: 12px;
      font-weight: 700;
      color: ${a.primary};
      margin-top: 2px;
    }
    .lh-contact {
      font-size: 10.5px;
      color: #475569;
      margin-top: 4px;
    }
    .lh-left {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      text-align: left;
      flex-shrink: 0;
    }
    .lh-left-meta {
      text-align: left;
    }
    .lh-logo-box {
      width: 60px;
      height: 60px;
      border-radius: 12px;
      border: 1.5px solid ${a.hover};
      background: #ffffff;
      padding: 3px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.08);
    }
    .lh-logo {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .lh-doc-title {
      display: inline-block;
      background: #fef3c7;
      color: ${a.dark};
      border: 1px solid ${a.primary};
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 800;
    }
    .lh-date {
      font-size: 10.5px;
      color: #64748b;
      margin-top: 5px;
    }
    .section-title {
      margin-top: 4mm;
      font-size: 13.5px;
      font-weight: 800;
      color: #0f172a;
      background: #f8fafc;
      border-right: 4px solid ${a.hover};
      padding: 6px 10px;
      margin: 16px 0 10px 0;
      border-radius: 4px;
    }
    .info-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px 14px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 14px;
    }
    .info-row {
      font-size: 11.5px;
    }
    .info-label {
      font-weight: 700;
      color: #475569;
      margin-left: 4px;
    }
    .info-value {
      font-weight: 600;
      color: #0f172a;
    }
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi-box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
      text-align: center;
      background: #ffffff;
    }
    .kpi-label {
      font-size: 10.5px;
      color: #64748b;
      display: block;
    }
    .kpi-num {
      font-size: 16px;
      font-weight: 800;
      color: ${a.primary};
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11px;
    }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    thead th {
      background: #0f172a;
      color: #ffffff;
      font-weight: 700;
      padding: 7px 8px;
      text-align: right;
      border: 1px solid #0f172a;
    }
    tbody td {
      padding: 6.5px 8px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
    }
    tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 10px;
      font-weight: 700;
      background: #e2e8f0;
      color: #1e293b;
    }
    .badge-amber { background: #fef3c7; color: ${a.dark}; }
    .badge-green { background: #d1fae5; color: #065f46; }
    .badge-blue { background: #e0f2fe; color: #075985; }
    .note-box {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 8px;
      white-space: pre-wrap;
    }
    .review-sheet {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 4mm;
      margin: 0 0 4mm;
      page-break-inside: avoid;
    }
    .review-sheet-break { page-break-after: always; }
    .review-sheet-head {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      font-weight: 800;
      color: #334155;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 2mm;
      margin-bottom: 3mm;
    }
    .case-card {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 4mm;
      margin: 0 0 4mm;
      page-break-inside: avoid;
    }
    .case-card-title {
      font-weight: 800;
      font-size: 12px;
      color: #0f172a;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 2mm;
      margin-bottom: 3mm;
    }
    .roll-day td {
      background: #e2e8f0;
      font-size: 11px;
      color: #0f172a;
    }
    .sign-block {
      display: flex;
      gap: 18mm;
      justify-content: flex-end;
      margin: 12mm 0 4mm;
      page-break-inside: avoid;
    }
    .sign-cell { width: 55mm; }
    .sign-label { font-size: 10px; font-weight: 700; color: #334155; margin-bottom: 8mm; }
    .sign-line { border-top: 1px solid #334155; }
    .doc-footer {
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #64748b;
    }
    .empty-msg {
      padding: 12px;
      text-align: center;
      color: #64748b;
      border: 1px dashed #cbd5e1;
      border-radius: 8px;
      margin-bottom: 12px;
    }
    @media print {
      .page-wrap { padding: 0; }
      tr { page-break-inside: avoid; }
    }
    ${extraCss}
  </style>
</head>
<body>
  <div class="page-wrap">
    ${bodyHtml}
  </div>
</body>
</html>`;
}

/** Exports A4 PDF directly and opens it in the device PDF viewer / browser without an in-app preview modal. */

/** سطر التوقيع في آخر كل مستند: مكان واضح للتوقيع والتاريخ. */
/** قيمة الحالة بالعربي: مفيش enum إنجليزي بيتطبع في مستند. */
const STATUS_LABELS: Record<string, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  disabled: 'موقوف',
  suspended: 'موقوف',
  archived: 'مؤرشف',
  pending: 'قيد الانتظار',
  open: 'مفتوح',
  closed: 'مغلق',
  settled: 'تمت التسوية',
  deleted: 'محذوف',
};
function statusLabel(value?: string | null, fallback: string = 'غير محدد'): string {
  const raw = String(value || '').trim();
  if (!raw) return fallback;
  if (/[\u0600-\u06FF]/.test(raw)) return raw;
  return STATUS_LABELS[raw.toLowerCase()] || fallback;
}

function getSignatureBlockHtml(label: string = 'توقيع المحامي المسؤول'): string {
  return `
    <div class="sign-block">
      <div class="sign-cell">
        <div class="sign-label">${escapeHtml(label)}</div>
        <div class="sign-line"></div>
      </div>
      <div class="sign-cell">
        <div class="sign-label">التاريخ</div>
        <div class="sign-line"></div>
      </div>
    </div>
  `;
}

export async function printHtmlDocument({
  html,
  fileName,
  title,
  onNotify,
}: {
  html: string;
  fileName?: string;
  title?: string;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (window.electronAPI?.openPdf) {
    try {
      const res = await window.electronAPI.openPdf({
        html,
        title: title || 'تقرير LegalAI Pro',
        fileName: fileName || title || 'تقرير',
      });
      if (res?.success) {
        onNotify?.('📄 تم تصدير ملف PDF وفتحه في عارض الجهاز');
        return true;
      }
      onNotify?.(res?.error || SHARED.t03);
      return false;
    } catch {
      onNotify?.(SHARED.t03);
      return false;
    }
  }

  // Non-Electron web browser fallback: clean hidden Blob iframe print / Save as PDF
  return new Promise<boolean>((resolve) => {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const hiddenFrame = document.createElement('iframe');
    hiddenFrame.style.position = 'fixed';
    hiddenFrame.style.right = '0';
    hiddenFrame.style.bottom = '0';
    hiddenFrame.style.width = '0';
    hiddenFrame.style.height = '0';
    hiddenFrame.style.border = '0';
    hiddenFrame.style.opacity = '0';
    hiddenFrame.setAttribute('aria-hidden', 'true');

    const cleanup = () => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {}
      try {
        hiddenFrame.remove();
      } catch {}
    };

    hiddenFrame.onload = () => {
      const win = hiddenFrame.contentWindow;
      if (!win) {
        cleanup();
        onNotify?.('تعذر فتح نافذة حفظ PDF في المتصفح');
        resolve(false);
        return;
      }
      const fallbackTimer = window.setTimeout(() => {
        cleanup();
      }, 60000);

      win.addEventListener(
        'afterprint',
        () => {
          window.clearTimeout(fallbackTimer);
          cleanup();
        },
        { once: true }
      );

      setTimeout(() => {
        try {
          win.focus();
          win.print();
          onNotify?.('📄 اختر حفظ كـ PDF أو الطابعة من نافذة المتصفح');
          resolve(true);
        } catch {
          window.clearTimeout(fallbackTimer);
          cleanup();
          onNotify?.('تعذر فتح نافذة حفظ PDF في المتصفح');
          resolve(false);
        }
      }, 80);
    };

    hiddenFrame.src = blobUrl;
    document.body.appendChild(hiddenFrame);
  });
}

/** Full register of all active clients and their linked case counts. */
export async function printClientsRegisterPdf({
  clients,
  cases,
  profile,
  onNotify,
}: {
  clients: Client[];
  cases: CaseItem[];
  profile?: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const activeClients = (clients || []).filter((client) => client && !client.isDeleted);
  if (activeClients.length === 0) {
    onNotify?.('لا يوجد موكلون نشطون لإنشاء التقرير.');
    return false;
  }

  const today = formatDate(new Date());
  const activeCases = (cases || []).filter((caseItem) => caseItem && !caseItem.isDeleted);
  const casesByClient = new Map<string, CaseItem[]>();
  for (const caseItem of activeCases) {
    const names = new Set([
      normalizePartyName(caseItem.client),
      ...getCaseClientsList(caseItem).map((party) => normalizePartyName(party.name)),
    ].filter(Boolean));
    for (const name of names) {
      const linked = casesByClient.get(name) || [];
      linked.push(caseItem);
      casesByClient.set(name, linked);
    }
  }
  const linkedCaseIds = new Set<string>();
  casesByClient.forEach((linked) => linked.forEach((item) => linkedCaseIds.add(item.id)));
  const rows = activeClients.map((client, index) => {
    const linkedCases = casesByClient.get(normalizePartyName(client.name)) || [];
    return `<tr>
      <td style="text-align:center;">${index + 1}</td>
      <td><strong>${escapeHtml(client.name || '—')}</strong></td>
      <td>${escapeHtml(client.phone || '—')}</td>
      <td>${escapeHtml(client.national || '—')}</td>
      <td>${escapeHtml(client.poa || '—')}</td>
      <td>${linkedCases.length}</td>
      <td>${escapeHtml(linkedCases.map((item) => item.no).filter(Boolean).join('، ') || 'لا توجد قضايا مسجلة')}</td>
    </tr>`;
  }).join('');

  const html = wrapA4RtlDocument(
    'سجل الموكلين',
    `${getLetterheadHtml(profile, 'سجل الموكلين', today)}
      <div class="kpi-row">
        <div class="kpi-box"><span class="kpi-label">إجمالي الموكلين النشطين</span><span class="kpi-num">${activeClients.length}</span></div>
        <div class="kpi-box"><span class="kpi-label">القضايا المرتبطة بهم</span><span class="kpi-num">${linkedCaseIds.size}</span></div>
        <div class="kpi-box"><span class="kpi-label">تاريخ التقرير</span><span class="kpi-num" style="font-size:12px;">${escapeHtml(today)}</span></div>
      </div>
      <div class="section-title">بيانات الموكلين والقضايا المرتبطة</div>
      <table>
        <thead><tr><th>م</th><th>اسم الموكل</th><th>الهاتف</th><th>الرقم القومي</th><th>التوكيل</th><th>عدد القضايا</th><th>أرقام القضايا</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="doc-footer"><span>سجل موكلي المكتب</span><span>عدد الموكلين: ${activeClients.length}</span></div>`
  );

  return printHtmlDocument({ html, title: 'سجل الموكلين', onNotify });
}

/** Compact register for all registered cases, including archived cases. */
export async function printCasesRegisterPdf({
  cases,
  profile,
  onNotify,
}: {
  cases: CaseItem[];
  profile?: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const activeCases = (cases || []).filter((item) => item && !item.isDeleted);
  if (activeCases.length === 0) {
    onNotify?.('لا توجد قضايا مسجلة لإنشاء التقرير.');
    return false;
  }

  const today = formatDate(new Date());
  const rows = activeCases.map((item, index) => {
    const clients = formatPartiesSummary(getCaseClientsList(item), item.client || '—');
    const opponents = formatPartiesSummary(getCaseOpponentsList(item), item.opp || '—');
    return `<tr>
      <td style="text-align:center;">${index + 1}</td>
      <td>
        <strong>${escapeHtml(item.no || '—')}</strong>
        ${item.appealNo ? `<br/><small style="color:#6d28d9;font-weight:bold;">استئناف: ${escapeHtml(item.appealNo)}</small>` : ''}
      </td>
      <td>${escapeHtml(clients)}</td>
      <td>${escapeHtml(opponents)}</td>
      <td>
        ${escapeHtml(item.court || '—')}
        ${item.appealCourt ? `<br/><small style="color:#6d28d9;">${escapeHtml(item.appealCourt)}${item.appealChamber ? ` (${escapeHtml(item.appealChamber)})` : ''}</small>` : ''}
      </td>
      <td>${escapeHtml(item.sub || '—')}</td>
      <td>${escapeHtml(item.status || (item.isArchived ? 'مؤرشفة' : 'متداولة'))}</td>
    </tr>`;
  }).join('');

  const html = wrapA4RtlDocument(
    'سجل القضايا',
    `${getLetterheadHtml(profile, 'سجل القضايا', today)}
      <div class="kpi-row">
        <div class="kpi-box"><span class="kpi-label">القضايا المسجلة</span><span class="kpi-num">${activeCases.length}</span></div>
        <div class="kpi-box"><span class="kpi-label">المحاكم المختلفة</span><span class="kpi-num">${new Set(activeCases.map((item) => item.court).filter(Boolean)).size}</span></div>
        <div class="kpi-box"><span class="kpi-label">تاريخ التقرير</span><span class="kpi-num" style="font-size:12px;">${escapeHtml(today)}</span></div>
      </div>
      <div class="section-title">بيان القضايا المسجلة</div>
      <table>
        <thead><tr><th>م</th><th>رقم القضية</th><th>الموكلون</th><th>الخصوم</th><th>المحكمة</th><th>الموضوع</th><th>الحالة</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="doc-footer"><span>سجل قضايا المكتب</span><span>عدد القضايا: ${activeCases.length}</span></div>`
  );

  return printHtmlDocument({ html, title: 'سجل القضايا', onNotify });
}

/**
 * 1) Print Client Information Dossier (قائمة ومعلومات الموكل PDF)
 */
export async function printClientInfoPdf({
  client,
  cases,
  sessions,
  executions,
  borrowings,
  notes = [],
  documents = [],
  financeTransactions = [],
  clientAgreedFee = 0,
  settlement,
  profile,
  onNotify,
}: {
  client: Client;
  cases: CaseItem[];
  sessions: Session[];
  executions: ExecutionItem[];
  borrowings: BorrowItem[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
  financeTransactions?: FinanceTransaction[];
  clientAgreedFee?: number;
  settlement?: ClientSettlementRecord;
  profile?: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const todayStr = getTodayDateStr();
  const clientCases = cases.filter((c) => !c.isDeleted && doesCaseBelongToClient(c, client.name));
  const clientSessions = sessions
    .filter(
      (s) =>
        !s.isDeleted && (
        doesCaseBelongToClient({ client: s.client }, client.name) ||
        clientCases.some((c) => doesSessionMatchCase(s, c))
        )
    )
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const clientExecs = executions.filter((e) => !e.isDeleted && doesCaseBelongToClient({ client: e.client }, client.name));
  const clientBorrows = borrowings.filter(
    (b) => !b.isDeleted && (doesCaseBelongToClient({ client: b.client }, client.name) || b.person === client.name)
  );
  const clientNotes = notes.filter(
    (n) =>
      !n.isDeleted && (n.clientName === client.name ||
      clientCases.some(
        (c) =>
          c.id === n.caseId ||
          c.no === n.caseNo ||
          (c.appealNo && c.appealNo.trim() === (n.caseNo || '').trim())
      )
      )
  );
  const clientDocuments = documents.filter((doc) =>
    !doc.isDeleted && ((doc.client_id && doc.client_id === client.id) ||
    (doc.client_name && doc.client_name.trim() === client.name.trim()) ||
    clientCases.some(
      (cs) =>
        doc.case_id === cs.id ||
        String(doc.case_no || '').trim() === cs.no.trim() ||
        (cs.appealNo && String(doc.case_no || '').trim() === cs.appealNo.trim())
    )
    )
  );
  const caseIds = new Set(clientCases.map((cs) => cs.id));
  const caseNumbers = new Set(
    clientCases.flatMap((cs) => [cs.no.trim(), (cs.appealNo || '').trim()]).filter(Boolean)
  );
  const clientFinanceTransactions = financeTransactions.filter((tx) =>
    !tx.isDeleted && (tx.clientId === client.id || normalizePartyName(tx.clientName) === normalizePartyName(client.name) ||
      (tx.caseId && caseIds.has(tx.caseId)) || (tx.caseNo && caseNumbers.has(tx.caseNo.trim())))
  );
  const financialRows = clientFinanceTransactions.map((tx, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(tx.date || '-')}</td>
    <td>${escapeHtml(tx.type === 'income' ? 'إيراد' : 'مصروف')}</td>
    <td>${escapeHtml(tx.category || '-')}</td><td>${escapeHtml(tx.caseNo || 'عام')}</td>
    <td>${escapeHtml(tx.description || tx.notes || '-')}</td><td>${escapeHtml(formatNumber(tx.amount))}</td>
  </tr>`).join('');
  const clientTotals = computeFinanceTotals(clientFinanceTransactions);
  const clientIncomeTotal = clientTotals.income;
  const clientExpenseTotal = clientTotals.expense;
  const agreedFee = Math.max(0, Number(clientAgreedFee) || 0);
  const remainingFee = Math.max(0, agreedFee - clientIncomeTotal);

  const casesRows = clientCases
    .map((cs, i) => {
      const opps = formatPartiesSummary(getCaseOpponentsList(cs), cs.opp || 'غير محدد');
      return `<tr>
        <td>${i + 1}</td>
        <td>
          <strong>${escapeHtml(cs.no)}</strong>
          ${cs.appealNo ? `<br/><small style="color:#6d28d9;font-weight:bold;">استئناف: ${escapeHtml(cs.appealNo)}</small>` : ''}
        </td>
        <td>${escapeHtml(opps)}${cs.appealOpponentRole ? `<br/><small style="color:#6d28d9;">في الاستئناف: ${escapeHtml(cs.appealOpponentRole)}</small>` : ''}${cs.appealClientRole ? `<br/><small style="color:${paletteAccent().primary};">الموكل في الاستئناف: ${escapeHtml(cs.appealClientRole)}</small>` : ''}</td>
        <td>${escapeHtml(cs.sub || '-')}</td>
        <td>
          ${escapeHtml(cs.court || '-')}
          ${cs.appealCourt ? `<br/><small style="color:#6d28d9;">${escapeHtml(cs.appealCourt)}${cs.appealChamber ? ` (${escapeHtml(cs.appealChamber)})` : ''}</small>` : ''}
        </td>
        <td><span class="badge badge-amber">${escapeHtml(cs.status || 'متداولة')}</span></td>
      </tr>`;
    })
    .join('');

  const sessionsRows = clientSessions
    .map((s, i) => {
      const ended = isSessionEndedOrArchived(s, todayStr);
      const matched = findCaseForSession(s, cases);
      const degree = getSessionLitigationDegree(s, matched);
      const cType = s.caseType || matched?.sub || '-';
      return `<tr>
        <td>${i + 1}</td>
        <td><strong>${escapeHtml(s.date)}</strong><br/><small>${escapeHtml(getArabicDayName(s.date))}</small></td>
        <td>
          <strong>${escapeHtml(s.no)}</strong>
          <br/><small style="color:${degree === 'appeal' ? '#6d28d9' : '#475569'};font-weight:bold;">${degree === 'appeal' ? 'استئناف (ثاني درجة)' : 'أول درجة'}</small>
        </td>
        <td>${escapeHtml(cType)}</td>
        <td>${escapeHtml(s.court || '-')}${s.chamber ? `<br/><small>${escapeHtml(s.chamber)}</small>` : ''}</td>
        <td>${escapeHtml(s.action || '-')}</td>
        <td><span class="badge ${ended ? 'badge-green' : 'badge-blue'}">${ended ? 'سابقة/مؤرشفة' : 'قادمة'}</span></td>
      </tr>`;
    })
    .join('');

  // كل قضية في ورقتها: بياناتها، الخصم، وآخر ما وصلت إليه فعلاً.
  const clientCaseCards = clientCases
    .map((cs) => {
      const caseSessions = clientSessions
        .filter((sn) => doesSessionMatchCase(sn, cs))
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      const pastOnes = caseSessions.filter((sn) => String(sn.date || '') <= todayStr);
      const upcomingOnes = caseSessions.filter((sn) => String(sn.date || '') > todayStr);
      const lastPast = pastOnes[pastOnes.length - 1];
      const nextOne = upcomingOnes[0];
      const opps = formatPartiesSummary(getCaseOpponentsList(cs), cs.opp || 'غير محدد');
      const lastLine = lastPast
        ? `<div class="info-row" style="grid-column:span 2;"><span class="info-label">آخر جلسة (${escapeHtml(lastPast.date)} — ${escapeHtml(getArabicDayName(lastPast.date))}):</span><span class="info-value">${escapeHtml(lastPast.action || 'لا يوجد قرار مسجل')}${lastPast.decision ? ` — القرار: ${escapeHtml(lastPast.decision)}` : ''}</span></div>`
        : `<div class="info-row" style="grid-column:span 2;"><span class="info-label">آخر جلسة:</span><span class="info-value">لا توجد جلسة سابقة مسجلة</span></div>`;
      const nextLine = nextOne
        ? `<div class="info-row" style="grid-column:span 2;"><span class="info-label">أقرب جلسة قادمة (${escapeHtml(nextOne.date)} — ${escapeHtml(getArabicDayName(nextOne.date))}):</span><span class="info-value">${escapeHtml(nextOne.action || 'مرافعة')}</span></div>`
        : '';
      return `
      <div class="case-card">
        <div class="case-card-title">قضية رقم ${escapeHtml(cs.no)} — ${escapeHtml(cs.court || 'المحكمة غير محددة')}</div>
        <div class="info-grid">
          <div class="info-row"><span class="info-label">الخصم:</span><span class="info-value">${escapeHtml(opps)}</span></div>
          <div class="info-row"><span class="info-label">موضوع الدعوى:</span><span class="info-value">${escapeHtml(cs.sub || 'غير محدد')}</span></div>
          <div class="info-row"><span class="info-label">الحالة:</span><span class="info-value">${escapeHtml(cs.status || 'متداولة')}</span></div>
          ${lastLine}
          ${nextLine}
        </div>
      </div>`;
    })
    .join('');

  const execRows = [
    ...clientExecs.map(
      (e) =>
        `<tr><td>${escapeHtml(e.type)}</td><td>${escapeHtml(e.caseNo)}</td><td>${escapeHtml(e.date)}</td><td>${escapeHtml(e.action)}</td></tr>`
    ),
    ...clientBorrows.map(
      (b) =>
        `<tr><td>إعارة: ${escapeHtml(b.doc)}</td><td>المستعير: ${escapeHtml(b.person)}</td><td>إعادة: ${escapeHtml(b.returnDate)}</td><td>${escapeHtml(b.status)}</td></tr>`
    ),
  ].join('');

  const notesBlock = clientNotes
    .map(
      (n) => `<div class="note-box"><strong>${escapeHtml(n.title)}</strong> <small>(${escapeHtml(n.category || 'ملاحظة')}${n.caseNo ? ` • قضية ${escapeHtml(n.caseNo)}` : ''})</small><br/>${escapeHtml(n.content)}</div>`
    )
    .join('');
  const documentRows = clientDocuments.map((doc, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(doc.title || 'مستند')}</td>
    <td>${escapeHtml(doc.case_no || 'مستند خاص بالموكل')}</td>
    <td>${escapeHtml(doc.created_at ? formatDate(new Date(doc.created_at)) : '-')}</td>
  </tr>`).join('');

  const html = wrapA4RtlDocument(
    `بطاقة ومعلومات الموكل - ${client.name}`,
    `
    ${getLetterheadHtml(profile, 'ملف وبيانات الموكل الشاملة')}

    <div class="info-grid">
      <div class="info-row"><span class="info-label">اسم الموكل:</span><span class="info-value">${escapeHtml(client.name)}</span></div>
      <div class="info-row"><span class="info-label">رقم الهاتف:</span><span class="info-value">${escapeHtml(client.phone || 'غير مسجل')}</span></div>
      <div class="info-row"><span class="info-label">الرقم القومي:</span><span class="info-value">${escapeHtml(client.national || 'غير مسجل')}</span></div>
      <div class="info-row"><span class="info-label">رقم وسنة التوكيل:</span><span class="info-value">${escapeHtml(client.poa || 'غير مسجل')}</span></div>
      <div class="info-row" style="grid-column: span 2;"><span class="info-label">العنوان:</span><span class="info-value">${escapeHtml(client.address || 'غير محدد')}</span></div>
      <div class="info-row"><span class="info-label">البريد الإلكتروني:</span><span class="info-value">${escapeHtml(client.email || 'غير مسجل')}</span></div>
      <div class="info-row"><span class="info-label">حالة الموكل:</span><span class="info-value">${escapeHtml(statusLabel(client.status, 'نشط'))}</span></div>
      <div class="info-row"><span class="info-label">حالة التسوية:</span><span class="info-value">${settlement?.isSettled ? `تمت التسوية${settlement.settledDate ? ` بتاريخ ${escapeHtml(settlement.settledDate)}` : ''}` : 'غير مسوّى'}</span></div>
      ${settlement?.notes ? `<div class="info-row" style="grid-column:span 2;"><span class="info-label">ملاحظات التسوية:</span><span class="info-value">${escapeHtml(settlement.notes)}</span></div>` : ''}
      ${client.notes ? `<div class="info-row" style="grid-column:span 2;"><span class="info-label">ملاحظات الموكل:</span><span class="info-value">${escapeHtml(client.notes)}</span></div>` : ''}
    </div>

    <div class="kpi-row">
      <div class="kpi-box"><span class="kpi-label">إجمالي القضايا</span><span class="kpi-num">${clientCases.length}</span></div>
      <div class="kpi-box"><span class="kpi-label">الجلسات المسجلة</span><span class="kpi-num">${clientSessions.length}</span></div>
      <div class="kpi-box"><span class="kpi-label">إعلانات وإعارات وملاحظات</span><span class="kpi-num">${clientExecs.length + clientBorrows.length + clientNotes.length}</span></div>
    </div>

    <div class="section-title">قضايا الموكل في المكتب (${clientCases.length})</div>
    ${
      clientCases.length > 0
        ? `<table><thead><tr><th>م</th><th>رقم الدعوى</th><th>الخصوم وصفاتهم</th><th>نوع / موضوع الدعوى</th><th>المحكمة</th><th>الحالة</th></tr></thead><tbody>${casesRows}</tbody></table>`
        : `<div class="empty-msg">لا توجد قضايا مسجلة لهذا الموكل.</div>`
    }

    <div class="section-title">جلسات الموكل (${clientSessions.length})</div>
    ${
      clientSessions.length > 0
        ? `<table><thead><tr><th>م</th><th>التاريخ</th><th>رقم الجلسة</th><th>الدرجة</th><th>نوع / موضوع الدعوى</th><th>المحكمة</th><th>الإجراء</th><th>الحالة</th></tr></thead><tbody>${sessionsRows}</tbody></table>`
        : `<div class="empty-msg">لا توجد جلسات مسجلة لهذا الموكل.</div>`
    }

    <div class="section-title">الحساب المالي للموكل (${clientFinanceTransactions.length})</div>
    ${
      clientFinanceTransactions.length > 0
        ? `<table><thead><tr><th>م</th><th>التاريخ</th><th>النوع</th><th>البند</th><th>القضية</th><th>البيان</th><th>المبلغ</th></tr></thead><tbody>${financialRows}</tbody></table>
          <div class="kpi-row">
            <div class="kpi-box"><span class="kpi-label">إجمالي الإيراد</span><span class="kpi-num">${formatNumber(clientIncomeTotal)}</span></div>
            <div class="kpi-box"><span class="kpi-label">إجمالي المصروف</span><span class="kpi-num">${formatNumber(clientExpenseTotal)}</span></div>
            <div class="kpi-box"><span class="kpi-label">المتبقي من الأتعاب</span><span class="kpi-num">${formatNumber(remainingFee)}</span></div>
          </div>`
        : `<div class="empty-msg">لا توجد حركات مالية مسجلة لهذا الموكل.</div>`
    }

    <div class="section-title">كل قضية على حدة — وآخر ما وصلت إليه (${clientCases.length})</div>
    ${
      clientCases.length > 0
        ? clientCaseCards
        : `<div class="empty-msg">لا توجد قضايا مسجلة لهذا الموكل.</div>`
    }

    ${
      execRows
        ? `<div class="section-title">الإعلانات القضائية والمستندات المعارة</div>
           <table><thead><tr><th>النوع / المستند</th><th>القضية / المستعير</th><th>التاريخ</th><th>الحالة / الإجراء</th></tr></thead><tbody>${execRows}</tbody></table>`
        : ''
    }

    ${
      notesBlock
        ? `<div class="section-title">الملاحظات ومذكرات المفكرة (${clientNotes.length})</div>${notesBlock}`
        : ''
    }

    <div class="section-title">مستندات الموكل والقضايا المرتبطة (${clientDocuments.length})</div>
    ${clientDocuments.length ? `<table><thead><tr><th>م</th><th>اسم المستند</th><th>القضية / النطاق</th><th>التاريخ</th></tr></thead><tbody>${documentRows}</tbody></table>` : '<div class="empty-msg">لا توجد مستندات مرتبطة مسجلة.</div>'}

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>تم إصدار التقرير آلياً من نظام إدارة مكتب المحاماة</span>
      <span>الموكل: ${escapeHtml(client.name)}</span>
    </div>
    `
  );

  return printHtmlDocument({
    html,
    fileName: `معلومات_الموكل_${client.name}`,
    title: `معلومات الموكل - ${client.name}`,
    onNotify,
  });
}

/**
 * 2) Print Full Case Summary & Sessions Timeline (طباعة ملخص القضية PDF)
 */
export async function printCaseSummaryPdf({
  caseItem,
  sessions,
  notes = [],
  documents = [],
  executions = [],
  borrowings = [],
  financeTransactions = [],
  profile,
  onNotify,
}: {
  caseItem: CaseItem;
  sessions: Session[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
  executions?: ExecutionItem[];
  borrowings?: BorrowItem[];
  financeTransactions?: FinanceTransaction[];
  profile?: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const todayStr = getTodayDateStr();
  const timeline = getCaseSessionsTimeline(caseItem, sessions.filter((session) => !session.isDeleted), true);
  const endedCount = timeline.filter((s) => isSessionEndedOrArchived(s, todayStr)).length;
  const upcomingCount = timeline.length - endedCount;
  const appealNoTrimmed = (caseItem.appealNo || '').trim();
  const matchesCaseNo = (val?: string | null) => {
    const trimmed = String(val || '').trim();
    return Boolean(trimmed && (trimmed === caseItem.no.trim() || (appealNoTrimmed && trimmed === appealNoTrimmed)));
  };
  const linkedNotes = notes.filter((n) => !n.isDeleted && (n.caseId === caseItem.id || matchesCaseNo(n.caseNo)));
  const caseDocuments = documents.filter((doc) =>
    !doc.isDeleted && (doc.case_id === caseItem.id || matchesCaseNo(doc.case_no))
  );
  const caseExecutions = executions.filter((item) =>
    !item.isDeleted && matchesCaseNo(item.caseNo)
  );
  const caseClientNames = new Set([
    normalizePartyName(caseItem.client),
    ...getCaseClientsList(caseItem).map((party) => normalizePartyName(party.name)),
  ].filter(Boolean));
  const caseBorrowings = borrowings.filter((item) =>
    !item.isDeleted && caseClientNames.has(normalizePartyName(item.client))
  );
  const caseTransactions = financeTransactions.filter((tx) => !tx.isDeleted &&
    ((tx.caseId && tx.caseId === caseItem.id) || matchesCaseNo(tx.caseNo))
  );
  const caseTransactionRows = caseTransactions.map((tx, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(tx.date || '-')}</td><td>${escapeHtml(tx.type === 'income' ? 'إيراد' : 'مصروف')}</td>
    <td>${escapeHtml(tx.category || '-')}</td><td>${escapeHtml(tx.description || tx.notes || '-')}</td><td>${escapeHtml(formatNumber(tx.amount))}</td>
  </tr>`).join('');

  const clientsText = formatPartiesSummary(getCaseClientsList(caseItem), caseItem.client || 'غير محدد');
  const oppsText = formatPartiesSummary(getCaseOpponentsList(caseItem), caseItem.opp || 'غير محدد');

  // الترتيب اللي طلبه: أقرب جلسة قادمة الأول، وبعدها اللي بعدها بترتيب زمني،
  // والجلسات اللي عدّت في قسم لوحده تحت — مش مدسوسة في النص.
  const upcomingSessions = timeline.filter((s) => String(s.date || '') >= todayStr);
  const pastSessions = timeline.filter((s) => String(s.date || '') < todayStr);
  const renderSessionRows = (list: Session[]) =>
    list
      .map((s, idx) => {
        const ended = isSessionEndedOrArchived(s, todayStr);
        const degree = getSessionLitigationDegree(s, caseItem);
        const degreeLabel = degree === 'appeal' ? `استئناف (${s.no || caseItem.appealNo || '-'})` : `أول درجة (${s.no || caseItem.no})`;
        return `<tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(s.date)}</strong><br/><small>${escapeHtml(getArabicDayName(s.date))}</small></td>
        <td><span class="badge ${degree === 'appeal' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(degreeLabel)}</span></td>
        <td>${escapeHtml(s.court || caseItem.court || '-')}${s.chamber ? `<br/><small>${escapeHtml(s.chamber)}</small>` : ''}</td>
        <td>${escapeHtml(s.status || 'متداولة')}</td>
        <td>${escapeHtml(s.action || 'لا يوجد قرار مسجل')}${s.decision ? `<br/><small style="color:#0f172a;">القرار: ${escapeHtml(s.decision)}</small>` : ''}</td>
        <td><span class="badge ${ended ? 'badge-green' : 'badge-blue'}">${ended ? 'منتهية' : 'قادمة'}</span></td>
      </tr>`;
      })
      .join('');
  const rows = renderSessionRows(upcomingSessions);
  const pastRows = renderSessionRows(pastSessions);
  const sessionTableHead = '<table><thead><tr><th>م</th><th>التاريخ واليوم</th><th>الدرجة والرقم</th><th>المحكمة والدائرة</th><th>حالة الجلسة</th><th>القرار / المطلوب</th><th>الوضع</th></tr></thead><tbody>';
  const sessionTable = (body: string) => `${sessionTableHead}${body}</tbody></table>`;

  const notesHtml = linkedNotes
    .map(
      (n) => `<div class="note-box"><strong>${escapeHtml(n.title)}</strong> <small>(${escapeHtml(n.category || 'ملاحظة')})</small><br/>${escapeHtml(n.content)}</div>`
    )
    .join('');
  const documentRows = caseDocuments.map((doc, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(doc.title || 'مستند')}</td>
    <td>${escapeHtml(doc.document_category || doc.file_type || 'مستند قضية')}</td>
    <td>${escapeHtml(doc.created_at ? formatDate(new Date(doc.created_at)) : '-')}</td>
  </tr>`).join('');
  const executionRows = caseExecutions.map((item, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(item.type || 'إجراء')}</td><td>${escapeHtml(item.date || '-')}</td>
    <td>${escapeHtml(item.expertName || item.court || '-')}</td><td>${escapeHtml(item.action || '-')}</td><td>${escapeHtml(item.caseType || '-')}</td>
  </tr>`).join('');
  const borrowingRows = caseBorrowings.map((item, index) => `<tr>
    <td>${index + 1}</td><td>${escapeHtml(item.doc || '-')}</td><td>${escapeHtml(item.client || '-')}</td>
    <td>${escapeHtml(item.person || '-')}</td><td>${escapeHtml(item.date || '-')}</td><td>${escapeHtml(item.returnDate || '-')}</td><td>${escapeHtml(item.status || '-')}</td>
  </tr>`).join('');

  const html = wrapA4RtlDocument(
    `ملخص القضية وخط السير - ${caseItem.no}`,
    `
    ${getLetterheadHtml(profile, 'ملف القضية وخط سير الجلسات')}

    <div class="info-grid">
      <div class="info-row"><span class="info-label">رقم الدعوى (أول درجة):</span><span class="info-value">${escapeHtml(caseItem.no)}</span></div>
      <div class="info-row"><span class="info-label">الحالة الحالية:</span><span class="info-value">${escapeHtml(caseItem.status || 'متداولة')}</span></div>
      <div class="info-row"><span class="info-label">الموكلون وصفاتهم:</span><span class="info-value">${escapeHtml(clientsText)}</span></div>
      <div class="info-row"><span class="info-label">الخصوم وصفاتهم:</span><span class="info-value">${escapeHtml(oppsText)}</span></div>
      <div class="info-row"><span class="info-label">المحكمة والدائرة:</span><span class="info-value">${escapeHtml(caseItem.court || 'غير محددة')}</span></div>
      <div class="info-row"><span class="info-label">الدائرة:</span><span class="info-value">${escapeHtml(caseItem.chamber || 'غير محددة')}</span></div>
      ${caseItem.appealNo || caseItem.appealClientRole || caseItem.appealOpponentRole ? `
        <div class="info-row"><span class="info-label">رقم الطعن الاستئنافي:</span><span class="info-value" style="color:#6d28d9;font-weight:bold;">${escapeHtml(caseItem.appealNo || 'غير مقيد')}</span></div>
        <div class="info-row"><span class="info-label">محكمة الاستئناف:</span><span class="info-value">${escapeHtml(caseItem.appealCourt || 'غير محددة')}</span></div>
        <div class="info-row"><span class="info-label">الدائرة الاستئنافية:</span><span class="info-value">${escapeHtml(caseItem.appealChamber || 'غير محددة')}</span></div>
        <div class="info-row"><span class="info-label">تاريخ الطعن بالاستئناف:</span><span class="info-value">${escapeHtml(caseItem.appealDate || 'غير مسجل')}</span></div>
        ${caseItem.appealClientRole ? `<div class="info-row"><span class="info-label">صفة الموكل في الاستئناف:</span><span class="info-value" style="color:${paletteAccent().primary};font-weight:bold;">${escapeHtml(caseItem.appealClientRole)}</span></div>` : ''}
        ${caseItem.appealOpponentRole ? `<div class="info-row"><span class="info-label">صفة الخصم في الاستئناف:</span><span class="info-value" style="color:#be123c;font-weight:bold;">${escapeHtml(caseItem.appealOpponentRole)}</span></div>` : ''}
      ` : ''}
      <div class="info-row"><span class="info-label">نوع / موضوع الدعوى:</span><span class="info-value">${escapeHtml(caseItem.sub || 'غير محدد')}</span></div>
      <div class="info-row"><span class="info-label">حالة الحفظ:</span><span class="info-value">${caseItem.isArchived ? 'مؤرشفة' : 'ملف نشط'}</span></div>
      ${caseItem.finalRuling ? `<div class="info-row" style="grid-column:span 2;"><span class="info-label">منطوق الحكم النهائي:</span><span class="info-value">${escapeHtml(caseItem.finalRuling)}</span></div>` : ''}
      ${caseItem.notes ? `<div class="info-row" style="grid-column:span 2;"><span class="info-label">ملاحظات القضية:</span><span class="info-value">${escapeHtml(caseItem.notes)}</span></div>` : ''}
    </div>

    <div class="kpi-row">
      <div class="kpi-box"><span class="kpi-label">إجمالي الجلسات</span><span class="kpi-num">${timeline.length}</span></div>
      <div class="kpi-box"><span class="kpi-label">الجلسات المنتهية</span><span class="kpi-num">${endedCount}</span></div>
      <div class="kpi-box"><span class="kpi-label">الجلسات القادمة</span><span class="kpi-num">${upcomingCount}</span></div>
    </div>

    <div class="section-title">الجلسات القادمة — الأقرب أولاً (${upcomingSessions.length})</div>
    ${upcomingSessions.length > 0 ? sessionTable(rows) : '<div class="empty-msg">لا توجد جلسات قادمة مقيدة لهذه الدعوى.</div>'}

    <div class="section-title">الجلسات السابقة بترتيب زمني (${pastSessions.length})</div>
    ${pastSessions.length > 0 ? sessionTable(pastRows) : '<div class="empty-msg">لا توجد جلسات سابقة لهذه الدعوى.</div>'}

    ${
      linkedNotes.length > 0
        ? `<div class="section-title">الملاحظات ومذكرات الدفاع المرتبطة (${linkedNotes.length})</div>${notesHtml}`
        : ''
    }

    ${caseDocuments.length ? `<div class="section-title">المستندات المرتبطة بالقضية (${caseDocuments.length})</div><table><thead><tr><th>م</th><th>المستند</th><th>التصنيف</th><th>التاريخ</th></tr></thead><tbody>${documentRows}</tbody></table>` : ''}

    ${caseExecutions.length ? `<div class="section-title">إجراءات التنفيذ والإعلانات والخبراء (${caseExecutions.length})</div><table><thead><tr><th>م</th><th>النوع</th><th>التاريخ</th><th>الجهة / الخبير</th><th>الإجراء المطلوب</th><th>الموضوع</th></tr></thead><tbody>${executionRows}</tbody></table>` : ''}

    ${caseBorrowings.length ? `<div class="section-title">إعارات مستندات موكلي القضية (${caseBorrowings.length})</div><table><thead><tr><th>م</th><th>المستند</th><th>الموكل</th><th>المستعير</th><th>تاريخ الإعارة</th><th>موعد الرد</th><th>الحالة</th></tr></thead><tbody>${borrowingRows}</tbody></table>` : ''}

    ${caseTransactionRows ? `<div class="section-title">الحركات المالية المرتبطة بالقضية (${caseTransactions.length})</div><table><thead><tr><th>م</th><th>التاريخ</th><th>النوع</th><th>البند</th><th>البيان</th><th>المبلغ</th></tr></thead><tbody>${caseTransactionRows}</tbody></table>` : ''}

    ${(caseDocuments.length + caseExecutions.length + caseBorrowings.length + caseTransactions.length) === 0
      ? '<div class="empty-msg">لا توجد مستندات أو إجراءات تنفيذ أو إعارات أو حركات مالية مرتبطة بهذه القضية.</div>'
      : ''}

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>نظام إدارة مكاتب المحاماة الذكي</span>
      <span>ملف القضية: ${escapeHtml(caseItem.no)}</span>
    </div>
    `
  );

  return printHtmlDocument({
    html,
    fileName: `ملخص_قضية_${caseItem.no}`,
    title: `ملخص القضية - ${caseItem.no}`,
    onNotify,
  });
}

/**
 * 3) Print Sessions Roll / Tomorrow's Roll (طباعة رول جلسات الغد أو أي رول محدد PDF)
 */
export async function printSessionsRollPdf({
  title,
  targetDateLabel,
  sessions,
  executions = [],
  cases = [],
  profile,
  fileName,
  onNotify,
}: {
  title: string;
  targetDateLabel: string;
  sessions: Session[];
  executions?: ExecutionItem[];
  cases?: CaseItem[];
  profile?: LawyerProfile;
  fileName?: string;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  if (sessions.length === 0 && executions.length === 0) {
    onNotify?.('ℹ️ لا توجد جلسات أو مواعيد مسجلة في هذا الرول للطباعة');
    return false;
  }

  // الرول أسبوع كامل: من السبت للجمعة، مرتب من أول الأسبوع لآخره، وكل يوم
  // بعنوانه، والجلسات جوه اليوم بترتيبها.
  const rollOrdered = [...sessions].sort((a, b) => {
    const byDate = String(a.date || '').localeCompare(String(b.date || ''));
    if (byDate !== 0) return byDate;
    return String(a.court || '').localeCompare(String(b.court || ''));
  });
  const rollDates = rollOrdered.map((row) => String(row.date || '')).filter(Boolean);
  const rollRangeText = rollDates.length === 0
    ? 'لا توجد جلسات في النطاق'
    : rollDates[0] === rollDates[rollDates.length - 1]
      ? rollDates[0]
      : `من ${rollDates[0]} إلى ${rollDates[rollDates.length - 1]}`;
  const renderRollTable = () => {
    let lastDate = '';
    let index = 0;
    const body = rollOrdered
      .map((row) => {
        const dateKey = String(row.date || '');
        const matched = findCaseForSession(row, cases);
        const degree = getSessionLitigationDegree(row, matched);
        const resolvedCaseType = row.caseType || matched?.sub || '-';
        let dayHeader = '';
        if (dateKey !== lastDate) {
          lastDate = dateKey;
          const dayName = getArabicDayName(dateKey);
          // الجمعة أجازة: بتظهر في الرول بس لو فيه جلسة عليها، ومعلّمة إنها أجازة.
          const holidayNote = dayName === 'الجمعة' ? ' — أجازة (فيه جلسة مسجلة)' : '';
          dayHeader = `<tr class="roll-day"><td colspan="8"><strong>${escapeHtml(dateKey)} — ${escapeHtml(dayName)}${escapeHtml(holidayNote)}</strong></td></tr>`;
        }
        index += 1;
        return `${dayHeader}<tr>
        <td>${index}</td>
        <td>${escapeHtml(dateKey)}</td>
        <td><strong>${escapeHtml(row.no)}</strong><br/><small>${degree === 'appeal' ? 'استئناف (ثاني درجة)' : 'أول درجة'}</small></td>
        <td>${escapeHtml(row.client || '-')}</td>
        <td>${escapeHtml(resolvedCaseType)}</td>
        <td>${escapeHtml(row.court || '-')}${row.chamber ? `<br/><small>${escapeHtml(row.chamber)}</small>` : ''}</td>
        <td><span class="badge badge-amber">${escapeHtml(row.status || matched?.status || 'متداولة')}</span></td>
        <td>${escapeHtml(row.action || '-')}${row.decision ? `<br/><small>القرار: ${escapeHtml(row.decision)}</small>` : ''}</td>
      </tr>`;
      })
      .join('');
    return `<table><thead><tr><th>م</th><th>التاريخ</th><th>رقم الدعوى</th><th>اسم الموكل</th><th>نوع القضية</th><th>المحكمة والدائرة</th><th>الحالة</th><th>القرار / المطلوب</th></tr></thead><tbody>${body}</tbody></table>`;
  };

  const execRows = executions
    .map(
      (e, idx) => `<tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(e.date)}</td>
        <td><span class="badge badge-blue">${escapeHtml(e.type)}</span></td>
        <td>${escapeHtml(e.caseNo || '-')}</td>
        <td>${escapeHtml(e.client || '-')}</td>
        <td>${escapeHtml(e.expertName || e.court || '-')}</td>
        <td>${escapeHtml(e.action || '-')}</td>
      </tr>`
    )
    .join('');

  const html = wrapA4RtlDocument(
    title,
    `
    ${getLetterheadHtml(profile, title)}

    <div class="kpi-row">
      <div class="kpi-box"><span class="kpi-label">عدد جلسات المحاكم</span><span class="kpi-num">${sessions.length}</span></div>
      <div class="kpi-box"><span class="kpi-label">إعلانات ومأموريات</span><span class="kpi-num">${executions.length}</span></div>
      <div class="kpi-box"><span class="kpi-label">نطاق الرول</span><span class="kpi-num" style="font-size:12px;">${escapeHtml(rollRangeText)}</span></div>
    </div>

    <div class="section-title">رول الأسبوع — من السبت للجمعة (${sessions.length})</div>
    ${sessions.length > 0 ? renderRollTable() : '<div class="empty-msg">لا توجد جلسات في هذا الأسبوع.</div>'}

    ${
      executions.length > 0
        ? `<div class="section-title">ثانياً: مواعيد الإعلانات والخبراء والتنفيذ (${executions.length})</div>
           <table>
             <thead>
               <tr><th>م</th><th>التاريخ</th><th>نوع الإجراء</th><th>رقم الدعوى</th><th>الموكل</th><th>الجهة / الخبير</th><th>المطلوب</th></tr>
             </thead>
             <tbody>${execRows}</tbody>
           </table>`
        : ''
    }

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>رول الجلسات الرسمي — جاهز للعرض في المحكمة</span>
      <span>نطاق الرول: ${escapeHtml(rollRangeText)}</span>
    </div>
    `
  );

  return printHtmlDocument({
    html,
    fileName: fileName || `رول_الجلسات_${targetDateLabel}`,
    title,
    onNotify,
  });
}

/**
 * 4) Print Legal Note / Memo (طباعة الملاحظة أو المذكرة القانونية PDF)
 */
export async function printNotePdf({
  note,
  profile,
  onNotify,
}: {
  note: NoteItem;
  profile?: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const html = wrapA4RtlDocument(
    `ملاحظة قانونية - ${note.title}`,
    `
    ${getLetterheadHtml(profile, note.category || 'ملاحظة قانونية')}

    <div class="info-grid">
      <div class="info-row" style="grid-column: span 2;"><span class="info-label">عنوان الملاحظة:</span><span class="info-value">${escapeHtml(note.title)}</span></div>
      ${note.caseNo ? `<div class="info-row"><span class="info-label">رقم القضية:</span><span class="info-value">${escapeHtml(note.caseNo)}</span></div>` : ''}
      ${note.clientName ? `<div class="info-row"><span class="info-label">اسم الموكل:</span><span class="info-value">${escapeHtml(note.clientName)}</span></div>` : ''}
      ${note.court ? `<div class="info-row"><span class="info-label">المحكمة:</span><span class="info-value">${escapeHtml(note.court)}</span></div>` : ''}
      <div class="info-row"><span class="info-label">تاريخ التدوين:</span><span class="info-value">${escapeHtml(note.created_at ? formatDate(new Date(note.created_at)) : '')}</span></div>
    </div>

    <div class="section-title">نص الملاحظة والمضمون</div>
    <div class="note-box" style="font-size:13.5px; line-height:1.9; min-height:240px;">${escapeHtml(note.content)}</div>

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>المفكرة القانونية للمكتب</span>
      <span>${escapeHtml(note.title)}</span>
    </div>
    `
  );

  return printHtmlDocument({
    html,
    fileName: `ملاحظة_${note.title}`,
    title: `ملاحظة - ${note.title}`,
    onNotify,
  });
}

/**
 * 5) Print Legal Notice Template (طباعة الصيغ والإعلانات القانونية PDF)
 */
export async function printLegalNoticePdf({
  title,
  article,
  type,
  content,
  profile,
  onNotify,
}: {
  title: string;
  article: string;
  type: string;
  content: string;
  profile?: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const html = wrapA4RtlDocument(
    title,
    `
    ${getLetterheadHtml(profile, type || 'صيغة إعلان قانوني')}

    <div class="info-grid">
      <div class="info-row" style="grid-column: span 2;"><span class="info-label">مسمى الإجراء / الصحيفة:</span><span class="info-value">${escapeHtml(title)}</span></div>
      <div class="info-row"><span class="info-label">السند القانوني:</span><span class="info-value">${escapeHtml(article)}</span></div>
      <div class="info-row"><span class="info-label">التصنيف:</span><span class="info-value">${escapeHtml(type)}</span></div>
    </div>

    <div class="note-box" style="font-size:13.5px; line-height:2; text-align:justify;">${escapeHtml(content)}</div>

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>وكيل الطالب / ${escapeHtml(profile?.name || 'الأستاذ المحامي')}</span>
      <span>صيغة رسمية للطباعة</span>
    </div>
    `
  );

  return printHtmlDocument({
    html,
    fileName: title,
    title,
    onNotify,
  });
}

function collectInlinePrintStyles(): string {
  const chunks: string[] = [];
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  try {
    for (const sheet of Array.from(document.styleSheets || [])) {
      const href = sheet.href || '';
      // Skip external CDN links (such as fonts.googleapis.com) so offline/PDF rendering never stalls
      if (href && /^https?:/i.test(href) && origin && !href.startsWith(origin)) {
        continue;
      }
      // Keep linked stylesheets as links. Copying every generated Tailwind rule
      // into each report iframe made large stylesheets expensive to serialize
      // and parse, especially when printing several pages of financial records.
      if (href) {
        chunks.push(`<link rel="stylesheet" href="${escapeHtml(href)}" />`);
        continue;
      }
      try {
        const rules = Array.from(sheet.cssRules || []);
        if (rules.length > 0) {
          chunks.push(`<style>${rules.map((r) => r.cssText).join('\n')}</style>`);
          continue;
        }
      } catch {
        // Ignore cross-origin cssRules access restrictions
      }
      if (!href && sheet.ownerNode instanceof HTMLStyleElement) {
        chunks.push(sheet.ownerNode.outerHTML);
      }
    }
  } catch {
    for (const el of Array.from(document.querySelectorAll('style'))) {
      chunks.push(el.outerHTML);
    }
  }

  return chunks.join('\n');
}

/**
 * 6) Print Rendered HTML Sheet (e.g. Client Financial Statement / Receipt) into clean A4 PDF
 */
export async function printRenderedElementPdf({
  element,
  title,
  fileName,
  onNotify,
}: {
  element: HTMLElement | null;
  title: string;
  fileName?: string;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  if (!element) {
    onNotify?.('⚠️ لا يوجد مستند متاح للطباعة');
    return false;
  }

  const styleTags = collectInlinePrintStyles();

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  ${styleTags}
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    html, body {
      height: auto !important;
      overflow: visible !important;
      background: #ffffff !important;
      color: #0f172a !important;
      padding: 0 !important;
      margin: 0 !important;
      direction: rtl !important;
    }
    .print-sheet-container {
      width: 100%;
      background: #ffffff;
      color: #0f172a;
      padding: 16px;
    }
  </style>
</head>
<body>
  <div class="print-sheet-container">${element.innerHTML}</div>
</body>
</html>`;

  return printHtmlDocument({
    html,
    fileName: fileName || title,
    title,
    onNotify,
  });
}

/**
 * 7) Print Cases Under Review Report (طباعة تقرير قضايا قيد الاطلاع PDF)
 */
export async function printReviewCasesReportPdf({
  items,
  profile,
  reportTitle = UI.t15,
  onNotify,
}: {
  items: ReviewCaseItem[];
  profile?: LawyerProfile;
  reportTitle?: string;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  if (!items || items.length === 0) {
    onNotify?.('ℹ️ أضف قضايا إلى قائمة قيد الاطلاع أولاً قبل الطباعة');
    return false;
  }

  const todayDisplay = formatDate(new Date());

  // ورقة لكل قضية: كل واحدة في صفحتها، بترقيم متصل وبياناتها كاملة.
  const caseSheets = items
    .map((item, idx) => `
      <div class="review-sheet${idx < items.length - 1 ? ' review-sheet-break' : ''}">
        <div class="review-sheet-head">
          <span>ورقة ${idx + 1} من ${items.length}</span>
          <span>قضية قيد الاطلاع رقم ${escapeHtml(item.caseNo || '-')}</span>
        </div>
        <div class="info-grid">
          <div class="info-row"><span class="info-label">رقم الدعوى:</span><span class="info-value">${escapeHtml(item.caseNo || 'غير مسجل')}</span></div>
          <div class="info-row"><span class="info-label">الموكل:</span><span class="info-value">${escapeHtml(item.clientName || 'غير مسجل')}</span></div>
          <div class="info-row"><span class="info-label">المحكمة:</span><span class="info-value">${escapeHtml(item.court || 'غير محددة')}</span></div>
          <div class="info-row"><span class="info-label">نوع القضية:</span><span class="info-value">${escapeHtml(item.caseType || 'غير محدد')}</span></div>
          <div class="info-row"><span class="info-label">الحالة:</span><span class="info-value">${escapeHtml(statusLabel(item.status, 'قيد الاطلاع'))}</span></div>
          <div class="info-row" style="grid-column:span 2;"><span class="info-label">المطلوب:</span><span class="info-value">${escapeHtml(item.requiredAction || 'غير مسجل')}</span></div>
          <div class="info-row" style="grid-column:span 2;"><span class="info-label">القرار:</span><span class="info-value">${escapeHtml(item.decision || 'غير مسجل')}</span></div>
        </div>
      </div>`)
    .join('');

  const html = wrapA4RtlDocument(
    reportTitle,
    `
    ${getLetterheadHtml(profile, reportTitle, todayDisplay)}

    <div class="kpi-row">
      <div class="kpi-box"><span class="kpi-label">عدد القضايا قيد الاطلاع</span><span class="kpi-num">${items.length}</span></div>
      <div class="kpi-box"><span class="kpi-label">تاريخ التقرير</span><span class="kpi-num" style="font-size:12px;">${escapeHtml(todayDisplay)}</span></div>
      <div class="kpi-box"><span class="kpi-label">إعداد التقرير</span><span class="kpi-num" style="font-size:12px;">${escapeHtml(profile?.name || 'مكتب المحاماة')}</span></div>
    </div>

    <div class="section-title">قضايا قيد الاطلاع — ورقة لكل قضية (${items.length})</div>
    ${caseSheets}

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>تقرير قضايا قيد الاطلاع — نظام إدارة مكتب المحاماة</span>
      <span>إجمالي القضايا: ${items.length}</span>
    </div>
    `
  );

  const dateStamp = getTodayDateStr();
  return printHtmlDocument({
    html,
    fileName: `تقرير_قضايا_قيد_الاطلاع_${dateStamp}`,
    title: reportTitle,
    onNotify,
  });
}

/**
 * 8) Print Official Lawyer Profile Card (طباعة بطاقة بيانات المحامي والمكتب PDF)
 */
export async function printLawyerProfilePdf({
  profile,
  onNotify,
}: {
  profile: LawyerProfile;
  onNotify?: (msg: string) => void;
}): Promise<boolean> {
  const hasAnyData = Boolean(
    profile?.name?.trim() ||
      profile?.title?.trim() ||
      profile?.union?.trim() ||
      profile?.national?.trim() ||
      profile?.phone?.trim() ||
      profile?.address?.trim()
  );

  if (!hasAnyData) {
    onNotify?.('⚠️ يرجى تسجيل بيانات المحامي أولاً من لوحة إعدادات واجهة المستخدم');
    return false;
  }

  const todayDisplay = formatDate(new Date());

  const html = wrapA4RtlDocument(
    `بطاقة بيانات المحامي - ${profile.name || 'المكتب'}`,
    `
    ${getLetterheadHtml(profile, 'بطاقة بيانات المحامي الرسمية', todayDisplay)}

    <div class="section-title">البيانات الرسمية والشخصية للأستاذ المحامي</div>
    <div class="info-grid">
      <div class="info-row"><span class="info-label">اسم المحامي:</span><span class="info-value">${escapeHtml(profile.name || '— غير مسجل —')}</span></div>
      <div class="info-row"><span class="info-label">اللقب القضائي / الصفة:</span><span class="info-value">${escapeHtml(profile.title || '— غير مسجل —')}</span></div>
      <div class="info-row"><span class="info-label">رقم القيد بالنقابة:</span><span class="info-value">${escapeHtml(profile.union || '— غير مسجل —')}</span></div>
      <div class="info-row"><span class="info-label">الرقم القومي:</span><span class="info-value">${escapeHtml(profile.national || '— غير مسجل —')}</span></div>
      <div class="info-row"><span class="info-label">رقم الهاتف / WhatsApp:</span><span class="info-value" dir="ltr" style="display:inline-block;">${escapeHtml(profile.phone || '— غير مسجل —')}</span></div>
      <div class="info-row"><span class="info-label">تاريخ الإصدار:</span><span class="info-value">${escapeHtml(todayDisplay)}</span></div>
      <div class="info-row" style="grid-column: span 2;"><span class="info-label">عنوان المكتب الرئيسي:</span><span class="info-value">${escapeHtml(profile.address || '— غير مسجل —')}</span></div>
      ${profile.officeSubtitleAr ? `<div class="info-row" style="grid-column: span 2;"><span class="info-label">التعريف العربي للمكتب:</span><span class="info-value">${escapeHtml(profile.officeSubtitleAr)}</span></div>` : ''}
      ${profile.officeNameEn ? `<div class="info-row"><span class="info-label">اسم المكتب (بالإنجليزية):</span><span class="info-value" dir="ltr" style="display:inline-block;">${escapeHtml(profile.officeNameEn)}</span></div>` : ''}
      ${profile.officeSubtitleEn ? `<div class="info-row"><span class="info-label">التعريف الإنجليزي للمكتب:</span><span class="info-value" dir="ltr" style="display:inline-block;">${escapeHtml(profile.officeSubtitleEn)}</span></div>` : ''}
    </div>

    <div style="margin-top: 34px; display: flex; justify-content: flex-end;">
      <div style="text-align: center; min-width: 220px; padding-top: 10px; border-top: 1px dashed #94a3b8;">
        <div style="font-weight: 800; color: #0f172a; font-size: 12px;">توقيع وخاتم الأستاذ المحامي</div>
        <div style="color: ${paletteAccent().primary}; font-weight: 700; font-size: 11px; margin-top: 3px;">${escapeHtml(profile.name || 'مكتب المحاماة')}</div>
      </div>
    </div>

    ${getSignatureBlockHtml()}
    <div class="doc-footer">
      <span>بطاقة بيانات المحامي الرسمية — نظام إدارة مكتب المحاماة</span>
      <span>${escapeHtml(profile.union ? `قيد نقابي: ${profile.union}` : todayDisplay)}</span>
    </div>
    `
  );

  const safeName = (profile.name || 'المحامي').replace(/[^\u0600-\u06FF\w-]+/g, '_');
  return printHtmlDocument({
    html,
    fileName: `بيانات_المحامي_${safeName}`,
    title: `بيانات المحامي - ${profile.name || 'المكتب'}`,
    onNotify,
  });
}
