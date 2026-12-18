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
let officeCacheReadFailure = '';

/** سبب فشل قراءة كاش السجلات — فاضي يعني القراءة نجحت. الشاشة بتقراه وتعرضه. */
export function getOfficeCacheReadFailure(): string {
  return officeCacheReadFailure;
}

export function readOfficeCache(key: string): string | null {
  try {
    if (isOfficeHostEdition()) return null;
    return localStorage.getItem(key);
  } catch (err) {
    // فشل القراءة مش معناه «مفيش بيانات»: بنسجّل السبب عشان الشاشة تقوله
    // بدل ما المكتب يفتح فاضي ويبان كأن السجلات اتشالت.
    officeCacheReadFailure = String((err as Error)?.message || err) || 'unknown';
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

/**
 * تفضيلات الواجهة (لوحة الألوان، الوضع، التكبير، الصوت، المسارات، الملف الشخصي)
 * مش سجلات. القاعدة اللي كانت بتقفل الكاش على نسخة المكتب كانت بتقفل معاها
 * التفضيلات، فالمكتب ما كانش بياخد اللوحة اللي المستخدم اختارها (٤ لوحات من ٥
 * كانت بترجع للأزرق الافتراضي). التفضيل بيتقرأ ويتكتب على كل نسخة؛ اللي
 * بيتقفل على المكتب هو كاش السجلات بس، لأن المخزن هو الحقيقة هناك.
 */
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    /* التفضيل مش حقيقة: فشل الكتابة مايفشّلش العملية */
  }
}

export function removePreference(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * قراءة تفضيل بنتيجة صريحة. القاعدة اللي المستخدم طلبها: «مفيش بديل ساكت» —
 * لو القراءة فشلت، لازم يبان إنها فشلت، وممنوع نكتب القيمة الافتراضية فوق
 * قيمة قد تكون موجودة. اللي بيقرأ بالدالة دي بيعرف الفرق بين «مفيش قيمة»
 * و«مش قادر أقرأ».
 */
export type PreferenceRead = { value: string | null; ok: boolean; error?: string };

export function readPreferenceResult(key: string): PreferenceRead {
  try {
    return { value: localStorage.getItem(key), ok: true };
  } catch (err) {
    return { value: null, ok: false, error: String((err as Error)?.message || err) };
  }
}
