import { UI } from './uiText';
import { CaseItem, Client, Session } from '../types';
import { getCaseClientsList, getCaseOpponentsList, formatPartiesSummary } from './folderUtils';
import {
  doesSessionMatchCase,
  getCaseSessionsTimeline,
  getSessionLitigationDegree,
  getArabicDayName,
  getTodayDateStr,
  isSessionEndedOrArchived,
} from './sessionUtils';

/**
 * Normalize Egyptian and international phone numbers for WhatsApp links.
 */
export function normalizeWhatsAppPhone(phone?: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    return digits.slice(2);
  }
  if (digits.startsWith('0')) {
    return `2${digits}`;
  }
  return digits;
}

/**
 * Build a standard WhatsApp share/chat URL (works with or without a recipient phone).
 */
export function buildWhatsAppUrl(phone?: string, message?: string): string {
  const waPhone = normalizeWhatsAppPhone(phone);
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return waPhone ? `https://wa.me/${waPhone}${query}` : `https://wa.me/${query}`;
}

/**
 * Opens WhatsApp natively in Electron via OS shell (preventing blank Electron child windows)
 * or via clean external tab in web browsers, with silent clipboard fallback.
 */
export async function openWhatsApp({
  phone,
  message,
  onNotify,
}: {
  phone?: string;
  message?: string;
  onNotify?: (msg: string) => void;
}): Promise<void> {
  let copied = false;
  if (message) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message);
        copied = true;
      }
    } catch {
      // Try the legacy clipboard API for desktop webviews without clipboard permission.
    }
    if (!copied && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = message;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      textarea.remove();
    }
  }

  // Count the encoded URL length because Arabic text expands when percent-encoded.
  // Keep the full report copied and open the recipient chat without truncation.
  const fullMessageUrl = buildWhatsAppUrl(phone, message);
  const longMessage = Boolean(message && fullMessageUrl.length > 1800);
  const url = longMessage ? buildWhatsAppUrl(phone) : fullMessageUrl;
  const waPhone = normalizeWhatsAppPhone(phone);

  if (typeof window !== 'undefined' && window.electronAPI?.openExternal) {
    try {
      const res = await window.electronAPI.openExternal(url);
      if (res?.success) {
        onNotify?.(longMessage
          ? (copied ? 'تم فتح واتساب ونسخ التقرير الكامل. الصقه في المحادثة لإرساله.' : 'التقرير طويل على رابط واتساب. افتح المحادثة وانسخ التقرير من التطبيق يدوياً.')
          : waPhone ? '💬 تم فتح واتساب وإعداد الرسالة للموكل بنجاح' : '💬 تم فتح واتساب ونسخ الرسالة لاختيار جهة الاتصال');
        return;
      }
    } catch {
      // fall through to browser fallback
    }
  }

  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
    onNotify?.(longMessage
      ? (copied ? 'تم فتح واتساب ونسخ التقرير الكامل. الصقه في المحادثة لإرساله.' : 'التقرير طويل على رابط واتساب. افتح المحادثة وانسخ التقرير من التطبيق يدوياً.')
      : waPhone ? '💬 تم فتح محادثة واتساب مع الموكل' : '💬 تم فتح واتساب لإرسال الرسالة');
  }
}

/**
 * Format full case summary + session timeline as a structured WhatsApp message for the client.
 */
export function buildCaseWhatsAppSummary(
  caseItem: CaseItem,
  sessions: Session[],
  officeName?: string
): string {
  const todayStr = getTodayDateStr();
  const sortedSessions = getCaseSessionsTimeline(caseItem, sessions, true);
  const endedCount = sortedSessions.filter((s) => isSessionEndedOrArchived(s, todayStr)).length;
  const upcomingSessions = sortedSessions.filter((s) => !isSessionEndedOrArchived(s, todayStr));
  const nextSession = upcomingSessions[0] || null;

  const clientParties = getCaseClientsList(caseItem);
  const oppParties = getCaseOpponentsList(caseItem);
  const clientsLine = formatPartiesSummary(clientParties, caseItem.client || 'غير محدد');
  const opponentsLine = formatPartiesSummary(oppParties, caseItem.opp || 'غير محدد');

  let msg = `⚖️ *ملخص وتقرير القضية وخط سير الجلسات*\n`;
  if (officeName?.trim()) {
    msg += `🏛 *${officeName.trim()}*\n`;
  }
  msg += `────────────────────\n`;
  msg += `📌 *بيانات الدعوى الأساسية:*\n`;
  msg += `• رقم الدعوى: *${caseItem.no}*\n`;
  msg += `• الموكل: ${clientsLine}\n`;
  msg += `• الخصم: ${opponentsLine}\n`;
  msg += `• نوع / موضوع الدعوى: ${caseItem.sub || 'غير محدد'}\n`;
  msg += `• المحكمة والدائرة: ${caseItem.court || 'غير محددة'}${caseItem.chamber ? ` (${caseItem.chamber})` : ''}\n`;
  msg += `• الحالة الحالية: *${caseItem.status || 'متداولة'}*\n`;
  if (caseItem.appealNo || caseItem.appealClientRole || caseItem.appealOpponentRole) {
    msg += `\n🏛️ *بيانات الطعن بالاستئناف (الدرجة الثانية):*\n`;
    if (caseItem.appealNo) msg += `• رقم الطعن الاستئنافي: *${caseItem.appealNo}*\n`;
    if (caseItem.appealCourt) msg += `• محكمة الاستئناف: ${caseItem.appealCourt}\n`;
    if (caseItem.appealChamber) msg += `• الدائرة الاستئنافية: ${caseItem.appealChamber}\n`;
    if (caseItem.appealDate) msg += `• تاريخ الطعن: ${caseItem.appealDate}\n`;
    if (caseItem.appealClientRole) msg += `• صفة الموكل في الاستئناف: ${caseItem.appealClientRole}\n`;
    if (caseItem.appealOpponentRole) msg += `• صفة الخصم في الاستئناف: ${caseItem.appealOpponentRole}\n`;
  }
  msg += `\n`;
  if (caseItem.notes?.trim()) msg += `📝 *ملاحظات القضية:*\n${caseItem.notes.trim()}\n\n`;

  msg += `📊 *موقف الجلسات:*\n`;
  msg += `• إجمالي الجلسات المقيدة: ${sortedSessions.length}\n`;
  msg += `• الجلسات السابقة المنتهية: ${endedCount}\n`;
  msg += `• الجلسة القادمة: ${
    nextSession
      ? `*${nextSession.date}* (${getArabicDayName(nextSession.date)}) — المطلوب: ${nextSession.action || 'متابعة'}`
      : UI.t25
  }\n\n`;

  msg += `📅 *خط سير الجلسات والقرارات:*\n`;
  if (sortedSessions.length === 0) {
    msg += `• لم تُقيد جلسات لهذه الدعوى حتى الآن.\n`;
  } else {
    sortedSessions.forEach((s, idx) => {
      const isEnded = isSessionEndedOrArchived(s, todayStr);
      const dayName = getArabicDayName(s.date);
      const tag = isEnded ? '✅ سابقة' : '⏳ قادمة';
      const degreeTag = getSessionLitigationDegree(s, caseItem) === 'appeal' ? 'استئناف' : 'أول درجة';
      msg += `\n${idx + 1}) [${tag} • ${degreeTag} (${s.no})] *${s.date}* (${dayName})\n`;
      if (s.court) msg += `   المحكمة: ${s.court}${s.chamber ? ` — ${s.chamber}` : ''}\n`;
      msg += `   ${isEnded ? 'القرار' : 'المطلوب'}: ${s.action || 'لا يوجد بيان مدون'}\n`;
    });
  }

  msg += `\n────────────────────\n`;
  msg += `مع خالص التحيات والتقدير،`;
  return msg;
}

/**
 * Format client dossier summary as a clean WhatsApp message.
 */
export function buildClientWhatsAppMessage(
  client: Client,
  clientCases: CaseItem[],
  officeName?: string,
  clientSessions: Session[] = []
): string {
  let msg = `👤 *بطاقة وملخص بيانات الموكل*\n`;
  if (officeName?.trim()) {
    msg += `🏛 *${officeName.trim()}*\n`;
  }
  msg += `────────────────────\n`;
  msg += `• الاسم: *${client.name}*\n`;
  if (client.phone) msg += `• الهاتف: ${client.phone}\n`;
  if (client.email) msg += `• البريد الإلكتروني: ${client.email}\n`;
  if (client.national) msg += `• الرقم القومي: ${client.national}\n`;
  if (client.poa) msg += `• التوكيل: ${client.poa}\n`;
  if (client.address) msg += `• العنوان: ${client.address}\n`;
  if (client.notes) msg += `• ملاحظات الموكل: ${client.notes}\n`;
  if (client.status) msg += `• الحالة: ${client.status}\n`;
  msg += `• إجمالي القضايا المسجلة: *${clientCases.length}*\n`;

  if (clientCases.length > 0) {
    msg += `\n📁 *القضايا المرتبطة:*\n`;
    clientCases.forEach((cs, idx) => {
      const opps = formatPartiesSummary(getCaseOpponentsList(cs), cs.opp || 'غير محدد');
      msg += `\n${idx + 1}) دعوى *${cs.no}*${cs.appealNo ? ` (استئناف: *${cs.appealNo}*)` : ''} — ${cs.sub || 'قضية'} (${cs.court || 'محكمة'}) | ضد: ${opps}\n`;
      if (cs.appealClientRole || cs.appealOpponentRole) {
        msg += `   الصفة في الاستئناف: ${cs.appealClientRole ? `الموكل (${cs.appealClientRole})` : ''}${cs.appealClientRole && cs.appealOpponentRole ? ' — ' : ''}${cs.appealOpponentRole ? `الخصم (${cs.appealOpponentRole})` : ''}\n`;
      }
      msg += `   الحالة: ${cs.status || 'متداولة'}\n`;
      const caseSessions = clientSessions
        .filter((session) => doesSessionMatchCase(session, cs))
        .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
      if (caseSessions.length === 0) {
        msg += '   لا توجد جلسات مسجلة.\n';
      } else {
        msg += `   الجلسات والقرارات (${caseSessions.length}):\n`;
        caseSessions.forEach((session) => {
          const deg = getSessionLitigationDegree(session, cs) === 'appeal' ? '[استئناف]' : '[أول درجة]';
          msg += `   • ${deg} ${session.date || 'بلا تاريخ'}${session.court ? ` — ${session.court}` : ''}: ${session.action || 'لا يوجد قرار أو مطلوب مدون'}\n`;
        });
      }
    });
  }

  msg += `\n────────────────────`;
  return msg;
}
