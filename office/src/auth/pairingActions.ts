/** الربط من كود QR مقروء: مكان واحد للمنطق اللي بيستخدمه النموذج وزر المسح. */
import { hubPairDevice } from './hubClient';
import { setHubBaseUrl } from '../lib/hubEndpoint';
import { parsePairingQr } from '../lib/pairingQr';

export async function pairFromQrPayload(text: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const parsed = parsePairingQr(text);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  setHubBaseUrl(parsed.data.hub);
  const result = await hubPairDevice({ hubUrl: parsed.data.hub, code: parsed.data.code, deviceName: '' });
  return result.ok ? { ok: true } : { ok: false, message: result.message || 'تعذر ربط الجهاز.' };
}
