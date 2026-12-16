/**
 * كود الربط اللي المكتب بيطلعه: QR فيه كل حاجة الجهاز محتاجها عشان يربط من
 * غير كتابة. التوكن والمفتاح العام مش هنا — بيرجعوا في رد الربط نفسه لأنهم
 * بيتولدوا في اللحظة دي.
 *
 * الحقول: نسخة البروتوكول، عنوان المكتب على الشبكة المحلية، عنوان Tailscale،
 * كود الربط، ووقت الانتهاء. أي حقل ناقص أو كود قديم أو من مكتب تاني بيترفض
 * باسمه قبل ما الشاشة تتملى نص-نص.
 */
export const PAIRING_QR_PROTOCOL = 'legalai-pair-v1';

export interface PairingQrData {
  protocol: string;
  hub: string;
  lan: string;
  tailscale: string;
  code: string;
  token: string;
  expiresAt: string;
  officeId: string;
  /** كل العناوين اللي التليفون ممكن يوصل بيها المكتب، بالترتيب. */
  candidates: string[];
}

export type PairingQrResult =
  | { ok: true; data: PairingQrData; message?: undefined }
  | { ok: false; error: 'NOT_A_PAIRING_CODE' | 'UNSUPPORTED_VERSION' | 'MISSING_FIELD' | 'EXPIRED' | 'OTHER_OFFICE'; message: string };

const normalizeAddress = (value: unknown): string =>
  String(value || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

export function parsePairingQr(raw: string, options?: { now?: number; expectedOfficeId?: string }): PairingQrResult {
  let payload: any = null;
  try {
    payload = JSON.parse(String(raw || ''));
  } catch (err) {
    // الفك نفسه فشل: السبب بيتقال بالحرف، لأن ده معناه إن اللي وصل مش JSON
    // أصلاً (قراءة مشوّهة أو كود تاني) — مش إن الكود «مش كود ربط» وخلاص.
    const reason = String((err as Error)?.message || err || '').slice(0, 120);
    return {
      ok: false,
      error: 'NOT_A_PAIRING_CODE',
      message: `اللي اتقرا مش JSON صالح${reason ? ` (${reason})` : ''}. جرّب تمسح الكود تاني.`,
    };
  }
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'NOT_A_PAIRING_CODE', message: 'ده مش كود ربط من المكتب.' };
  }
  if (String(payload.proto || '') !== PAIRING_QR_PROTOCOL) {
    return {
      ok: false,
      error: 'UNSUPPORTED_VERSION',
      message: 'كود الربط ده من نسخة تانية من البرنامج. حدّث نسخة المكتب أو التليفون.',
    };
  }
  const hub = normalizeAddress(payload.hub);
  const lan = normalizeAddress(payload.lan);
  const tailscale = normalizeAddress(payload.tailscale);
  const code = String(payload.code || '').trim().toUpperCase();
  if (!code) {
    return { ok: false, error: 'MISSING_FIELD', message: 'الكود ناقص: مفيش كود ربط جواه.' };
  }
  if (!hub && !lan && !tailscale) {
    return { ok: false, error: 'MISSING_FIELD', message: 'الكود ناقص: مفيش عنوان للمكتب جواه.' };
  }
  const officeId = String(payload.officeId || '').trim();
  const expectedOfficeId = String(options?.expectedOfficeId || '').trim();
  if (expectedOfficeId && officeId && officeId !== expectedOfficeId) {
    return { ok: false, error: 'OTHER_OFFICE', message: 'كود الربط ده من مكتب تاني. امسح كود مكتبك.' };
  }
  const expiresAt = String(payload.expiresAt || '');
  const expiryMs = Date.parse(expiresAt);
  const now = options?.now ?? Date.now();
  if (!expiryMs) {
    return { ok: false, error: 'MISSING_FIELD', message: 'الكود ناقص: مفيش وقت انتهاء جواه.' };
  }
  if (expiryMs <= now) {
    return { ok: false, error: 'EXPIRED', message: 'كود الربط انتهت صلاحيته. اطلب كود جديد من المكتب.' };
  }
  // العناوين اللي التليفون هيجرّبها بالترتيب: اللي المكتب شايف إنه الأساسي،
  // وبعده LAN، وبعده Tailscale، وبعدهم أي مرشحين تانيين. العنوان اللي مش
  // متاح على تليفونه بيترمي، واللي بيرد هو اللي يتم الربط بيه.
  const candidates: string[] = [];
  const pushCandidate = (value: unknown) => {
    const address = normalizeAddress(value);
    if (!address) return;
    const url = /^https?:\/\//i.test(address) ? address : `http://${address}`;
    if (!candidates.includes(url)) candidates.push(url);
  };
  pushCandidate(hub);
  pushCandidate(lan);
  pushCandidate(tailscale);
  if (Array.isArray(payload.hubCandidates)) {
    for (const entry of payload.hubCandidates) pushCandidate(entry);
  }
  return {
    ok: true,
    data: {
      protocol: PAIRING_QR_PROTOCOL,
      hub: hub || lan || tailscale,
      lan,
      tailscale,
      code,
      token: String(payload.token || ''),
      expiresAt,
      officeId,
      candidates,
    },
  };
}
