/**
 * قراءة كود الربط بالكاميرا. البلجن النيتف (BarcodeScanner) هو اللي بيفتح
 * الكاميرا ويرجّع النص؛ لو الجهاز مش أندرويد أو البلجن مش متاح، الفشل بيطلع
 * باسمه — مش شاشة ساكتة.
 */
interface BarcodeScannerPlugin {
  scan(options?: { formats?: string[]; prompt?: string }): Promise<{ text?: string; cancelled?: boolean }>;
}

function scannerPlugin(): BarcodeScannerPlugin | null {
  const capacitor = (window as any)?.Capacitor;
  if (!capacitor?.isNativePlatform?.()) return null;
  const plugin = capacitor?.Plugins?.BarcodeScanner;
  return plugin && typeof plugin.scan === 'function' ? (plugin as BarcodeScannerPlugin) : null;
}

export type PairingScanResult =
  | { ok: true; text: string; message?: undefined }
  | { ok: false; error: 'NO_CAMERA_PLUGIN' | 'CANCELLED' | 'EMPTY'; message: string };

export async function scanPairingCode(): Promise<PairingScanResult> {
  const plugin = scannerPlugin();
  if (!plugin) {
    return {
      ok: false,
      error: 'NO_CAMERA_PLUGIN',
      message: 'قراءة الكود بالكاميرا مش متاحة على الجهاز ده. انسخ كود الربط والصقه هنا.',
    };
  }
  try {
    const result = await plugin.scan({ formats: ['QR_CODE'], prompt: 'وجّه الكاميرا على كود الربط اللي على شاشة المكتب' });
    if (result?.cancelled) return { ok: false, error: 'CANCELLED', message: 'اتلغى المسح.' };
    const text = String(result?.text || '').trim();
    if (!text) return { ok: false, error: 'EMPTY', message: 'الكود اللي اتقرا فاضي. جرّب تاني.' };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: 'NO_CAMERA_PLUGIN', message: String((err as Error)?.message || err) };
  }
}
