/** سطر واحد لكل مرحلة في الإقلاع — بيتجمع في boot.log عشان نقيس الأربع دقايق. */
const BOOT_T0 = Date.now();
export function bootLog(message: string): void {
  try {
    console.log(`[boot] ${message} +${Date.now() - BOOT_T0}ms`);
  } catch {
    /* ignore */
  }
}
