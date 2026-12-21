import { parsePairingQr } from './pairingQr';

/**
 * اللي التليفون بيعمله بعد المسح: يفك كود الربط، ويطلّع الحقول اللي بتتحط في
 * الشاشة (العنوان والكود) والعناوين اللي هيجرّبها. دالة واحدة، عشان الاختبار
 * يشتغل على نفس المسار اللي الشاشة بتستخدمه بالحرف.
 *
 * العنوان بيفضل زي ما هو بالبورت (192.168.1.10:3000)، والكود بيتطابق مع اللي
 * في الكود بالحرف — أي قراءة مش كود ربط (أو كود مش على شكله) بتترفض بالاسم
 * بدل ما تتحط في الخانات وتفشل بعدين بلا سبب واضح.
 */
export interface PairingFields {
  address: string;
  code: string;
  candidates: string[];
  role: string;
  displayName: string;
  expiresAt: string;
}

export type PairingFillResult =
  | { ok: true; fields: PairingFields; message?: undefined }
  | { ok: false; error: string; message: string };

/** كود الربط شكله: ثلاث خانات، شرطة، ثلاث خانات (زي VN7-ZKH). */
export const PAIRING_CODE_SHAPE = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/;

export function pairingFieldsFromScan(raw: string, options?: { now?: number; expectedOfficeId?: string }): PairingFillResult {
  const parsed = parsePairingQr(raw, options);
  if (parsed.ok === false) return { ok: false, error: parsed.error, message: parsed.message };
  const address = String(parsed.data.hub || '').trim();
  const code = String(parsed.data.code || '').trim();
  if (!address) {
    return { ok: false, error: 'MISSING_ADDRESS', message: 'الكود مافيهوش عنوان للمكتب. اطلب كود جديد من المكتب.' };
  }
  if (!PAIRING_CODE_SHAPE.test(code)) {
    return {
      ok: false,
      error: 'BAD_CODE_SHAPE',
      message: `اللي اتقرا مش كود ربط صالح (${code || 'فاضي'}). جرّب تمسح الكود تاني من شاشة المكتب.`,
    };
  }
  const candidates = parsed.data.candidates && parsed.data.candidates.length
    ? parsed.data.candidates
    : [`http://${address}`];
  let role = '';
  let displayName = '';
  try {
    const payload = JSON.parse(raw);
    role = String(payload?.role || '');
    displayName = String(payload?.name || '');
  } catch {
    /* الكود اتأكد فوق؛ الحقول الاختيارية بس اللي بتضيع */
  }
  return {
    ok: true,
    fields: {
      address,
      code,
      candidates,
      role,
      displayName,
      expiresAt: String(parsed.data.expiresAt || ''),
    },
  };
}
