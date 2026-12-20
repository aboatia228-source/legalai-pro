/** الربط من كود QR مقروء: مكان واحد للمنطق اللي بيستخدمه النموذج وزر المسح. */
import { hubPairDevice } from './hubClient';
import { setHubBaseUrl } from '../lib/hubEndpoint';
import { parsePairingQr } from '../lib/pairingQr';
import { pickReachableHub, probeHubHealth } from '../lib/hubCandidatePick';

export async function pairFromQrPayload(text: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const parsed = parsePairingQr(text);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  // الكود بيحمل كل عناوين المكتب. بنجرّبهم بالترتيب ونربط باللي بيرد فعلًا،
  // وبنسيب العنوان الشغال مخزّن للمزامنة بعد كده — مش أول واحد في اللستة.
  const candidates = parsed.data.candidates && parsed.data.candidates.length > 0
    ? parsed.data.candidates
    : [parsed.data.hub];
  const reachable = await pickReachableHub(candidates, (url) => probeHubHealth(url));
  if (!reachable) {
    return {
      ok: false,
      message: 'مفيش عنوان من عناوين المكتب رد على التليفون. اتأكد إن التليفون والمكتب على نفس الشبكة أو على Tailscale، وإن البرنامج مفتوح على جهاز المكتب.',
    };
  }
  setHubBaseUrl(reachable);
  const result = await hubPairDevice({ hubUrl: reachable, code: parsed.data.code, deviceName: '' });
  return result.ok ? { ok: true } : { ok: false, message: result.message || 'تعذر ربط الجهاز.' };
}
