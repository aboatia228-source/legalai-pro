/**
 * شيت واحد مفتوح في المرة.
 * أي شيت بيعلن إنه اتفتح، وكل الشيتات التانية بتقفل نفسها.
 */
const EVENT = 'app:sheet-open';

export function announceSheetOpen(id: string): void {
  try {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: id }));
  } catch {
    /* بيئة بدون window (اختبارات/رندر) */
  }
}

/** يستدعي close لما أي شيت تاني يتفتح. بيرجع دالة الفك. */
export function onOtherSheetOpen(id: string | string[], close: () => void): () => void {
  const own = Array.isArray(id) ? id : [id];
  const handler = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (!own.includes(detail)) close();
  };
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
