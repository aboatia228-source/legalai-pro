import { UI } from './uiText';
import { Session, CaseItem, LitigationDegree } from '../types';

/**
 * Formats a Date into local YYYY-MM-DD (avoids UTC midnight day-shift issues)
 */
export function formatLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns today's local date in YYYY-MM-DD string
 */
export function getTodayDateStr(): string {
  return formatLocalDateStr(new Date());
}

/**
 * Returns tomorrow's local date in YYYY-MM-DD string
 */
export function getTomorrowDateStr(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return formatLocalDateStr(d);
}

/**
 * Normalize Arabic text and case numbers for flexible matching
 */
export function normalizeCaseNumber(no: string = ''): string {
  return no
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function doesSessionNoMatchTarget(
  session: Session,
  targetNo: string | undefined,
  caseItem: CaseItem
): boolean {
  const sNo = normalizeCaseNumber(session.no);
  const cNo = normalizeCaseNumber(targetNo || '');
  if (!sNo || !cNo) return false;

  if (sNo === cNo) return true;
  if (sNo.includes(cNo) || cNo.includes(sNo)) return true;

  // Check matching parts (e.g. number and year like "1234" and "2026")
  const sNumbers = sNo.match(/\d+/g) || [];
  const cNumbers = cNo.match(/\d+/g) || [];
  if (sNumbers.length >= 2 && cNumbers.length >= 2) {
    if (sNumbers[0] === cNumbers[0] && sNumbers[1] === cNumbers[1]) {
      // Also verify client if available to prevent collision
      if (
        session.client &&
        caseItem.client &&
        (session.client.includes(caseItem.client) || caseItem.client.includes(session.client))
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Checks whether a session belongs to a case (by caseId, primary case number, or linked appeal number)
 */
export function doesSessionMatchCase(session: Session, caseItem: CaseItem): boolean {
  if (!session || !caseItem) return false;

  if (session.caseId && caseItem.id && session.caseId === caseItem.id) {
    return true;
  }

  if (doesSessionNoMatchTarget(session, caseItem.no, caseItem)) {
    return true;
  }

  if (caseItem.appealNo && doesSessionNoMatchTarget(session, caseItem.appealNo, caseItem)) {
    return true;
  }

  return false;
}

/**
 * Resolves the parent CaseItem for a given session
 */
export function findCaseForSession(session: Session, cases: CaseItem[] = []): CaseItem | undefined {
  if (!session || !Array.isArray(cases) || cases.length === 0) return undefined;
  if (session.caseId) {
    const byId = cases.find((c) => !c.isDeleted && c.id === session.caseId);
    if (byId) return byId;
  }
  return cases.find((c) => !c.isDeleted && doesSessionMatchCase(session, c));
}

/**
 * Determines whether a session belongs to First Instance or Appeal (Second Degree)
 */
export function getSessionLitigationDegree(
  session: Session,
  caseItem?: CaseItem | null
): LitigationDegree {
  if (session.litigationDegree === 'appeal') return 'appeal';
  if (session.litigationDegree === 'first_instance') return 'first_instance';

  if (caseItem?.appealNo) {
    const matchesAppeal = doesSessionNoMatchTarget(session, caseItem.appealNo, caseItem);
    const matchesPrimary = doesSessionNoMatchTarget(session, caseItem.no, caseItem);
    if (matchesAppeal && !matchesPrimary) {
      return 'appeal';
    }
    if (matchesAppeal && matchesPrimary) {
      const sNorm = normalizeCaseNumber(session.no);
      const aNorm = normalizeCaseNumber(caseItem.appealNo);
      if (sNorm === aNorm) return 'appeal';
    }
  }

  const sNoNorm = normalizeCaseNumber(session.no);
  const cNoNorm = normalizeCaseNumber(caseItem?.no || '');
  if (
    (sNoNorm.includes('استئناف') || sNoNorm.includes('مستأنف')) &&
    !cNoNorm.includes('استئناف') &&
    !cNoNorm.includes('مستأنف')
  ) {
    return 'appeal';
  }

  return 'first_instance';
}

/**
 * Determines if a session is concluded/past and should be archived automatically
 */
export function isSessionEndedOrArchived(session: Session, referenceDate?: string): boolean {
  if (session.isArchived) return true;

  const todayStr = referenceDate || getTodayDateStr();
  const act = (session.action || '').toLowerCase();
  const st = (session.status || '').toLowerCase();

  // Explicit concluded / final rulings
  if (
    st === 'تمت' ||
    st.includes('محكوم') ||
    st.includes('مشطوب') ||
    st.includes('انقضاء') ||
    st.includes('حكم قطعي') ||
    st.includes('منتهي') ||
    st.includes('انتهت') ||
    act.includes('حكم قطعي') ||
    act.includes('قضت المحكمة') ||
    act.includes('محكوم فيها')
  ) {
    return true;
  }

  // Any session whose date has strictly passed is automatically ended / archived
  if (session.date && session.date < todayStr) {
    return true;
  }

  return false;
}

/**
 * Retrieves all sessions belonging to a specific case, sorted chronologically
 */
/**
 * ترتيب العرض اللي طلبه صاحب المكتب: أقرب جلسة قادمة الأول، وبعدها اللي بعدها
 * بترتيب زمني، والجلسات اللي عدّت بتيجي بعدهم بترتيبها الزمني — مش مدسوسة في
 * النص. نفس القاعدة مستخدمة في المستندات المطبوعة.
 */
export function orderSessionsNearestFirst<T extends { date?: string }>(list: T[], todayStr: string): T[] {
  const byDate = (a: T, b: T) => String(a?.date || '').localeCompare(String(b?.date || ''));
  const upcoming = list.filter((s) => String(s?.date || '') >= todayStr).sort(byDate);
  const past = list.filter((s) => String(s?.date || '') < todayStr).sort(byDate);
  return [...upcoming, ...past];
}

export function getCaseSessionsTimeline(
  caseItem: CaseItem,
  allSessions: Session[],
  sortAscending: boolean = true
): Session[] {
  const matched = allSessions.filter((s) => doesSessionMatchCase(s, caseItem));
  return matched.sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    return sortAscending ? cmp : -cmp;
  });
}

/**
 * Returns the Arabic day name for a YYYY-MM-DD date
 */
export function getArabicDayName(dateStr: string): string {
  try {
    const d = new Date(dateStr + 'T12:00:00');
    const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    return days[d.getDay()] || '';
  } catch {
    return '';
  }
}

/**
 * Returns human-readable relative timing (e.g. "اليوم", "غداً", "منذ 3 أيام", "بعد 5 أيام")
 */
export function getSessionRelativeTime(dateStr: string, todayStr: string = getTodayDateStr()): {
  label: string;
  isToday: boolean;
  isTomorrow: boolean;
  isPast: boolean;
  daysDiff: number;
} {
  try {
    const target = new Date(dateStr + 'T00:00:00').getTime();
    const today = new Date(todayStr + 'T00:00:00').getTime();
    const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      return { label: 'اليوم', isToday: true, isTomorrow: false, isPast: false, daysDiff: 0 };
    }
    if (diffDays === 1) {
      return { label: 'غداً', isToday: false, isTomorrow: true, isPast: false, daysDiff: 1 };
    }
    if (diffDays === -1) {
      return { label: 'أمس (منتهية)', isToday: false, isTomorrow: false, isPast: true, daysDiff: -1 };
    }
    if (diffDays < 0) {
      return {
        label: `منذ ${Math.abs(diffDays)} يوم (منتهية ومؤرشفة)`,
        isToday: false,
        isTomorrow: false,
        isPast: true,
        daysDiff: diffDays,
      };
    }
    return {
      label: `بعد ${diffDays} يوم`,
      isToday: false,
      isTomorrow: false,
      isPast: false,
      daysDiff: diffDays,
    };
  } catch {
    return { label: dateStr, isToday: false, isTomorrow: false, isPast: false, daysDiff: 0 };
  }
}

/**
 * Generate formatted text report of the case and its session timeline
 */
export function generateCaseTimelineReport(caseItem: CaseItem, sessions: Session[]): string {
  const sortedSessions = getCaseSessionsTimeline(caseItem, sessions, true);
  const todayStr = getTodayDateStr();
  const total = sortedSessions.length;
  const endedCount = sortedSessions.filter((s) => isSessionEndedOrArchived(s, todayStr)).length;
  const nextSession = sortedSessions.find((s) => !isSessionEndedOrArchived(s, todayStr));
  const firstInstanceCount = sortedSessions.filter(
    (s) => getSessionLitigationDegree(s, caseItem) === 'first_instance'
  ).length;
  const appealCount = sortedSessions.filter(
    (s) => getSessionLitigationDegree(s, caseItem) === 'appeal'
  ).length;

  let report = `⚖️ *تقرير بيانات القضية وخط سير الجلسات*
──────────────────────
📌 *بيانات الدعوى الأساسية (أول درجة):*
• رقم الدعوى: ${caseItem.no}
• الموكل: ${caseItem.client}
• الخصم: ${caseItem.opp || 'غير محدد'}
• موضوع الدعوى: ${caseItem.sub || 'غير محدد'}
• المحكمة / الدائرة: ${caseItem.court || 'غير محددة'}
• الحالة الحالية: ${caseItem.status || 'متداولة'}
• مسار المجلد المحلي: ${caseItem.dir || 'غير محدد'}`;

  if (caseItem.appealNo || caseItem.appealClientRole || caseItem.appealOpponentRole) {
    report += `

🏛️ *بيانات الطعن بالاستئناف (الدرجة الثانية):*
• رقم الطعن الاستئنافي: ${caseItem.appealNo || 'غير مقيد'}
• محكمة الاستئناف: ${caseItem.appealCourt || 'غير محددة'}
• الدائرة الاستئنافية: ${caseItem.appealChamber || 'غير محددة'}
• تاريخ الطعن: ${caseItem.appealDate || 'غير محدد'}`;
    if (caseItem.appealClientRole) {
      report += `\n• صفة الموكل في الاستئناف: ${caseItem.appealClientRole}`;
    }
    if (caseItem.appealOpponentRole) {
      report += `\n• صفة الخصم في الاستئناف: ${caseItem.appealOpponentRole}`;
    }
  }

  report += `

📊 *إحصائية الجلسات:*
• إجمالي الجلسات: ${total} (أول درجة: ${firstInstanceCount} • استئناف: ${appealCount})
• الجلسات المنتهية (المؤرشفة تلقائياً): ${endedCount}
• الجلسة القادمة: ${nextSession ? `${nextSession.date} (${getArabicDayName(nextSession.date)}) - المطلوب: ${nextSession.action}` : UI.t25}

📅 *خط سير الجلسات والقرارات التراكمي:*
`;

  if (sortedSessions.length === 0) {
    report += `• لا توجد جلسات مقيدة لهذه القضية حتى الآن.\n`;
  } else {
    sortedSessions.forEach((s, idx) => {
      const isEnded = isSessionEndedOrArchived(s, todayStr);
      const dayName = getArabicDayName(s.date);
      const degree = getSessionLitigationDegree(s, caseItem);
      const degreeTag = degree === 'appeal' ? 'استئناف - ثاني درجة' : 'أول درجة';
      const statusTag = isEnded ? '[جلسة سابقة مؤرشفة]' : '[جلسة قادمة متداولة]';
      report += `\n${idx + 1}. ${statusTag} [${degreeTag}] رقم: ${s.no} | تاريخ: ${s.date} (${dayName})\n   المحكمة: ${s.court || caseItem.court}${s.chamber ? ` — ${s.chamber}` : ''}\n   القرار / المطلوب: ${s.action || 'لا يوجد قرار مسجل'}\n`;
    });
  }

  report += `\n──────────────────────\nتم استخراج التقرير آلياً عبر نظام إدارة مكاتب المحاماة الذكي.`;
  return report;
}
