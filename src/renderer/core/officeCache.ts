import { isOfficeHostEdition } from '../../lib/hubEndpoint';

/**
 * الكاش الوحيد على الجهاز.
 *
 * على المكتب مفيش كاش خالص: المخزن هو الحقيقة، وأي نسخة تانية على القرص بتخلي
 * الشاشة تفتح على بيانات قديمة. على جهاز، الكاش هو نسخة العمل وقت انقطاع
 * الشبكة — عشان كده بيُقرأ ويُكتب هناك بس.
 *
 * كل قراءة وكتابة للكاش في البرنامج بتمر من هنا؛ مفيش localStorage.setItem
 * مباشر لمفاتيح pro_* في أي مكان تاني.
 */
export function readOfficeCache(key: string): string | null {
  try {
    if (isOfficeHostEdition()) return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeOfficeCache(key: string, value: unknown): void {
  try {
    if (isOfficeHostEdition()) return;
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    /* الكاش مش حقيقة: فشل الكتابة عليه مايفشّلش العملية */
  }
}

export function removeOfficeCache(key: string): void {
  try {
    if (isOfficeHostEdition()) return;
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
