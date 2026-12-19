/** هل الرابط آمن للعرض كميديا؟ المكان الوحيد للدالة دي في الشجرة. */
export function isSafeMediaUrl(url?: string): boolean {
  if (!url) return false;
  return /^(https?:\/\/|data:(audio|image|application\/pdf)|blob:|\/)/i.test(url.trim());
}
