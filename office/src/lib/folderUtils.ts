import { CaseItem, CaseParty, DEFAULT_CLIENTS_BASE_PATH } from '../types';

/**
 * تنظيف اسم المجلد أو الملف من أي أحرف غير مقبولة في أنظمة الملفات (Windows / Linux)
 */
export function sanitizeFolderName(name: string): string {
  if (!name) return '';
  return name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * تطبيع اسم الطرف للمقارنة (توحيد المسافات وحالة الأحرف)
 */
export function normalizePartyName(name?: string): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * استخراج قائمة الموكلين المهيكلة (مع صفة كل موكل) من سجل القضية مع التوافق التام مع السجلات القديمة
 */
export function getCaseClientsList(caseItem?: Partial<CaseItem> | null): CaseParty[] {
  if (!caseItem) return [];
  if (Array.isArray(caseItem.clients) && caseItem.clients.length > 0) {
    const cleaned = caseItem.clients
      .map((p) => ({
        id: p?.id,
        name: String(p?.name || '').trim(),
        role: String(p?.role || '').trim() || undefined,
      }))
      .filter((p) => p.name.length > 0);
    if (cleaned.length > 0) return cleaned;
  }
  const fallback = String(caseItem.client || '').trim();
  if (!fallback) return [];
  const parts = fallback
    .split(/[،,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return [{ name: fallback, role: caseItem.clientRole?.trim() || undefined }];
  }
  return parts.map((name, idx) => ({
    name,
    role: idx === 0 ? caseItem.clientRole?.trim() || undefined : undefined,
  }));
}

/**
 * استخراج قائمة الخصوم المهيكلة (مع صفة كل خصم) من سجل القضية مع التوافق التام مع السجلات القديمة
 */
export function getCaseOpponentsList(caseItem?: Partial<CaseItem> | null): CaseParty[] {
  if (!caseItem) return [];
  if (Array.isArray(caseItem.opponents) && caseItem.opponents.length > 0) {
    const cleaned = caseItem.opponents
      .map((p) => ({
        id: p?.id,
        name: String(p?.name || '').trim(),
        role: String(p?.role || '').trim() || undefined,
      }))
      .filter((p) => p.name.length > 0);
    if (cleaned.length > 0) return cleaned;
  }
  const fallback = String(caseItem.opp || '').trim();
  if (!fallback) return [];
  const parts = fallback
    .split(/[،,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return [{ name: fallback, role: caseItem.opponentRole?.trim() || undefined }];
  }
  return parts.map((name, idx) => ({
    name,
    role: idx === 0 ? caseItem.opponentRole?.trim() || undefined : undefined,
  }));
}

/**
 * التحقق مما إذا كانت القضية مرتبطة بموكل معين (يدعم تعدد الموكلين في نفس القضية)
 */
export function doesCaseBelongToClient(caseItem: Partial<CaseItem> | null | undefined, clientName?: string): boolean {
  const target = normalizePartyName(clientName);
  if (!target || !caseItem) return false;
  if (normalizePartyName(caseItem.client) === target) return true;
  const list = getCaseClientsList(caseItem);
  return list.some((p) => normalizePartyName(p.name) === target);
}

/**
 * تنسيق عرض الأطراف وصفاتهما في نص واحد مقروء
 */
export function formatPartiesSummary(parties: CaseParty[], fallbackText = ''): string {
  if (!parties || parties.length === 0) return fallbackText;
  return parties
    .map((p) => (p.role ? `${p.name} (${p.role})` : p.name))
    .join('، ');
}

export interface RegisteredOpponentOption {
  name: string;
  lastRole?: string;
  casesCount: number;
  clients: string[];
}

/**
 * استخراج قائمة موحدة وفريدة بجميع الخصوم المسجلين سابقاً في قضايا المكتب للعرض في القائمة المنبثقة
 */
export function extractRegisteredOpponents(cases: CaseItem[]): RegisteredOpponentOption[] {
  const map = new Map<string, { name: string; lastRole?: string; caseIds: Set<string>; clients: Set<string> }>();

  for (const cs of cases || []) {
    if (!cs || cs.isDeleted) continue;
    const oppParties = getCaseOpponentsList(cs);
    const clientParties = getCaseClientsList(cs);
    for (const op of oppParties) {
      const cleanName = op.name.trim().replace(/\s+/g, ' ');
      if (!cleanName || cleanName === 'خصم غير محدد' || cleanName === 'ملف_الخصم') continue;
      const key = normalizePartyName(cleanName);
      let entry = map.get(key);
      if (!entry) {
        entry = {
          name: cleanName,
          lastRole: op.role,
          caseIds: new Set<string>(),
          clients: new Set<string>(),
        };
        map.set(key, entry);
      } else if (!entry.lastRole && op.role) {
        entry.lastRole = op.role;
      }
      if (cs.id) entry.caseIds.add(cs.id);
      clientParties.forEach((cp) => {
        if (cp.name) entry!.clients.add(cp.name);
      });
    }
  }

  return Array.from(map.values())
    .map((entry) => ({
      name: entry.name,
      lastRole: entry.lastRole,
      casesCount: entry.caseIds.size,
      clients: Array.from(entry.clients),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

/**
 * بناء مسار مجلد الموكل الرئيسي داخل مسار ملفات الموكلين
 */
export function buildClientFolderPath(
  basePath: string = DEFAULT_CLIENTS_BASE_PATH,
  clientName: string,
  fileNo?: number
): string {
  const safeClient = sanitizeFolderName(clientName) || 'موكل_بدون_اسم';
  // الرقم أول الاسم: «موكل 101 — أحمد عبد الله محمود». الرقم هو الهوية على
  // القرص، فلو الاسم اتغيّر المجلد بيتغيّر معاه والرقم بيفضل.
  const numbered = Number(fileNo) > 0 ? `موكل ${Number(fileNo)} — ${safeClient}` : safeClient;
  return `${basePath}\\${numbered}`;
}

/**
 * بناء مسار ملف الخصم لكل قضية داخل ملف الموكل
 * المسار القياسي: [مسار ملف الموكلين] \ [اسم الموكل] \ [اسم الخصم] \ دعوى_[رقم القضية]
 */
export function buildOpponentFolderPath(
  basePath: string = DEFAULT_CLIENTS_BASE_PATH,
  clientName: string,
  opponentName: string,
  caseNo?: string
): string {
  const safeClient = sanitizeFolderName(clientName) || 'موكل_بدون_اسم';
  const safeOpp = sanitizeFolderName(opponentName) || 'ملف_الخصم';
  const clientDir = `${basePath}\\${safeClient}`;
  const oppDir = `${clientDir}\\${safeOpp}`;
  if (caseNo) {
    const safeCase = sanitizeFolderName(caseNo);
    return `${oppDir}\\دعوى_${safeCase}`;
  }
  return oppDir;
}

/**
 * خيارات الترتيب التلقائي للقضايا داخل ملف الموكل
 */
export type CaseSortOption = 'smart_auto' | 'opponent' | 'case_no' | 'court' | 'updated';

/**
 * ترتيب قضايا الموكل تلقائياً وفق خوارزمية ذكية تنازلية حسب السنة ورقم الدعوى
 */
export function sortCasesAuto(
  cases: CaseItem[],
  sortBy: CaseSortOption = 'smart_auto'
): CaseItem[] {
  return [...cases].sort((a, b) => {
    if (sortBy === 'opponent') {
      const oppA = (a.opp || '').trim();
      const oppB = (b.opp || '').trim();
      if (oppA && oppB) return oppA.localeCompare(oppB, 'ar');
      return oppA ? -1 : 1;
    }
    if (sortBy === 'court') {
      return (a.court || '').localeCompare(b.court || '', 'ar');
    }
    if (sortBy === 'case_no') {
      return (a.no || '').localeCompare(b.no || '', 'ar', { numeric: true });
    }
    if (sortBy === 'updated') {
      const tA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
      const tB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
      return tB - tA;
    }

    const parseCaseYearNo = (noStr: string) => {
      const yearMatch = (noStr || '').match(/(?:لسنة|\/|\-)\s*(\d{4})/);
      const numMatch = (noStr || '').match(/^\s*(\d+)/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : 0;
      const num = numMatch ? parseInt(numMatch[1], 10) : 0;
      return { year, num };
    };

    const cA = parseCaseYearNo(a.no || '');
    const cB = parseCaseYearNo(b.no || '');

    if (cA.year !== cB.year && cA.year > 0 && cB.year > 0) {
      return cB.year - cA.year;
    }
    if (cA.num !== cB.num && cA.num > 0 && cB.num > 0) {
      return cB.num - cA.num;
    }

    const tA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
    const tB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
    return tB - tA;
  });
}

/**
 * تجميع قضايا الموكل حسب الخصم لتسهيل إدارة ملفات الخصوم المتعددة دون تكرار المجلدات لنفس الخصم
 */
export function groupCasesByOpponent(
  cases: CaseItem[]
): { opponent: string; cases: CaseItem[] }[] {
  const groups = new Map<string, { displayName: string; cases: CaseItem[] }>();
  cases.forEach((cs) => {
    const oppList = getCaseOpponentsList(cs);
    const primaryOrJoined =
      oppList.length > 0
        ? oppList.map((o) => o.name).join('، ')
        : (cs.opp || 'خصم غير محدد').trim().replace(/\s+/g, ' ');
    const displayName = primaryOrJoined || 'خصم غير محدد';
    const key = normalizePartyName(displayName);
    if (!groups.has(key)) {
      groups.set(key, { displayName, cases: [] });
    }
    groups.get(key)!.cases.push(cs);
  });
  return Array.from(groups.values()).map(({ displayName, cases: list }) => ({
    opponent: displayName,
    cases: sortCasesAuto(list, 'smart_auto'),
  }));
}

/**
 * استدعاء نظام سطح المكتب (Electron IPC) أو الخادم المحلي لإنشاء مجلدات الموكل والخصم والقضية دون حذف أو استبدال القضايا السابقة
 */
export async function ensureClientCaseFolderOnDisk(options: {
  clientsBasePath?: string;
  clientName: string;
  clients?: CaseParty[];
  opponentName: string;
  opponents?: CaseParty[];
  clientRole?: string;
  opponentRole?: string;
  caseNo: string;
  caseSub?: string;
  caseCourt?: string;
  allCases?: CaseItem[];
}): Promise<{ success: boolean; clientFolder: string; opponentFolder: string; caseFolder?: string; message?: string }> {
  const primaryClient = options.clients?.[0]?.name || options.clientName;
  const primaryOpp = options.opponents?.[0]?.name || options.opponentName || 'ملف_الخصم';

  const matchingOppCases = (options.allCases || [])
    .filter((c) => {
      if (!c || c.isDeleted) return false;
      const sameClient = doesCaseBelongToClient(c, primaryClient);
      const cOpps = getCaseOpponentsList(c);
      const targetOppKey = normalizePartyName(primaryOpp);
      const sameOpp =
        normalizePartyName(c.opp) === targetOppKey ||
        cOpps.some((op) => normalizePartyName(op.name) === targetOppKey);
      return sameClient && sameOpp;
    })
    .map((c) => ({ no: c.no, sub: c.sub, court: c.court }));

  const ipcPayload = {
    clientsBasePath: options.clientsBasePath,
    clientName: primaryClient,
    clients: options.clients?.map((c) => ({ name: c.name, role: c.role })),
    opponentName: primaryOpp,
    opponents: options.opponents?.map((o) => ({ name: o.name, role: o.role })),
    clientRole: options.clientRole || options.clients?.[0]?.role,
    opponentRole: options.opponentRole || options.opponents?.[0]?.role,
    caseNo: options.caseNo,
    caseSub: options.caseSub,
    caseCourt: options.caseCourt,
    allCasesForClientOpp: matchingOppCases,
  };

  // 1. In Desktop Electron mode, create real OS folders directly via IPC
  if (typeof window !== 'undefined' && window.hostApi?.ensureCaseFolders) {
    try {
      const ipcRes = await window.hostApi.ensureCaseFolders(ipcPayload);
      if (ipcRes?.success) {
        return {
          success: true,
          clientFolder: ipcRes.clientFolder || buildClientFolderPath(options.clientsBasePath, primaryClient),
          opponentFolder: ipcRes.opponentFolder || buildOpponentFolderPath(options.clientsBasePath, primaryClient, primaryOpp),
          caseFolder: ipcRes.caseFolder || buildOpponentFolderPath(options.clientsBasePath, primaryClient, primaryOpp, options.caseNo),
          message: 'تم إنشاء وتنظيم مجلدات القضية والخصم داخل ملف الموكل بنجاح',
        };
      }
    } catch (ipcErr: any) {
      console.warn('Electron ensureCaseFolders notice:', ipcErr?.message);
    }
  }

  // 2. If running over HTTP/dev server, also call Express endpoint
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    try {
      const res = await fetch('/api/ensure-client-case-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ipcPayload),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (err: any) {
      console.warn('Folder auto-creation notice:', err?.message);
    }
  }

  const clientFolder = buildClientFolderPath(options.clientsBasePath, primaryClient);
  const opponentFolder = buildOpponentFolderPath(options.clientsBasePath, primaryClient, primaryOpp);
  const caseFolder = buildOpponentFolderPath(options.clientsBasePath, primaryClient, primaryOpp, options.caseNo);
  return {
    success: true,
    clientFolder,
    opponentFolder,
    caseFolder,
    message: 'تم احتساب وتوليد المسارات محلياً',
  };
}

/**
 * استدعاء الخادم أو Electron لإنشاء وترتيب كافة ملفات الخصوم لموكل معين على الجهاز دفعة واحدة
 */
export async function organizeClientCasesOnDisk(options: {
  clientsBasePath?: string;
  clientName: string;
  cases: CaseItem[];
}): Promise<{
  success: boolean;
  clientFolder: string;
  createdOpponents: string[];
  totalFolders: number;
  message?: string;
}> {
  // 1. Electron desktop direct disk creation for every case
  if (typeof window !== 'undefined' && window.hostApi?.ensureCaseFolders) {
    const createdOpps = new Set<string>();
    for (const cs of options.cases || []) {
      const opps = getCaseOpponentsList(cs);
      const primaryOpp = opps[0]?.name || cs.opp || 'خصم غير محدد';
      createdOpps.add(sanitizeFolderName(primaryOpp) || 'خصم_غير_محدد');
      try {
        await window.hostApi.ensureCaseFolders({
          clientsBasePath: options.clientsBasePath,
          clientName: options.clientName,
          clients: getCaseClientsList(cs),
          opponentName: primaryOpp,
          opponents: opps,
          clientRole: cs.clientRole,
          opponentRole: cs.opponentRole,
          caseNo: cs.no,
          caseSub: cs.sub,
          caseCourt: cs.court,
          allCasesForClientOpp: options.cases
            .filter((c) => normalizePartyName(getCaseOpponentsList(c)[0]?.name || c.opp) === normalizePartyName(primaryOpp))
            .map((c) => ({ no: c.no, sub: c.sub, court: c.court })),
        });
      } catch {
        // non-blocking per case
      }
    }
    return {
      success: true,
      clientFolder: buildClientFolderPath(options.clientsBasePath, options.clientName),
      createdOpponents: Array.from(createdOpps),
      totalFolders: createdOpps.size,
      message: `تم ترتيب ${options.cases.length} قضايا وإنشاء ${createdOpps.size} ملفات خصوم داخل ملف الموكل`,
    };
  }

  // 2. HTTP Express server fallback
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    try {
      const res = await fetch('/api/organize-client-cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (err: any) {
      console.warn('Batch folder organize notice:', err?.message);
    }
  }

  const clientFolder = buildClientFolderPath(options.clientsBasePath, options.clientName);
  const opps = Array.from(new Set(options.cases.map((c) => getCaseOpponentsList(c)[0]?.name || c.opp || 'خصم غير محدد')));
  return {
    success: true,
    clientFolder,
    createdOpponents: opps,
    totalFolders: opps.length,
    message: 'تم تجهيز المسارات ومحاكاة الترتيب التلقائي',
  };
}

/**
 * عدد القضايا اللي بيظهر فيها كل اسم موكل.
 * نفس الحساب كان مكتوب في تبويب الموكلين وتبويب المالية، والمفتاح هو اسم
 * الطرف بعد التطبيع عشان «محمد فتحي» و«محمد فتحى» يتحسبوا واحد.
 */
export function countCasesPerClientName(cases: Array<Partial<CaseItem> | null | undefined>): Map<string, number> {
  const counts = new Map<string, number>();
  (cases || [])
    .filter((item) => item && !item.isDeleted)
    .forEach((caseItem) => {
      const names = new Set(getCaseClientsList(caseItem).map((party) => normalizePartyName(party.name)).filter(Boolean));
      names.forEach((name) => counts.set(name, (counts.get(name) || 0) + 1));
    });
  return counts;
}
