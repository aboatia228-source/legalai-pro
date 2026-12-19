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
  | {
      ok: false;
      error: 'NO_CAMERA_PLUGIN' | 'CANCELLED' | 'EMPTY' | 'SCAN_FAILED' | 'NO_RESULT';
      message: string;
      /** اللي الكاميرا رجعته لو رجعت حاجة قبل الفشل. */
      raw?: string;
    };

/**
 * الكاميرا لو ما رجعتش نتيجة خالص، الكول بيفضل معلّق. بنقفل الباب ده بمهلة
 * صريحة، فالواجهة تقول «ما رجعتش نتيجة» بدل ما تفضل ساكتة.
 */
export const SCAN_TIMEOUT_MS = 120_000;

/**
 * هل المسح بالكاميرا متاح على الجهاز ده؟ على تليفون أندرويد بس (بلجن أصلي).
 * على الكمبيوتر بيرجع false، والزرار ما بيتعرضش خالص — مش معطّل ولا بيشرح نفسه.
 */
export function hasPairingCamera(): boolean {
  return scannerPlugin() !== null;
}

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
    const scanned = await Promise.race([
      plugin.scan({ formats: ['QR_CODE'], prompt: 'وجّه الكاميرا على كود الربط اللي على شاشة المكتب' }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(Object.assign(new Error('SCAN_TIMEOUT'), { code: 'SCAN_TIMEOUT' })), SCAN_TIMEOUT_MS)
      ),
    ]);
    if (scanned?.cancelled) return { ok: false, error: 'CANCELLED', message: 'اتلغى المسح.' };
    const text = String(scanned?.text || '').trim();
    if (!text) return { ok: false, error: 'EMPTY', message: 'الكاميرا ما رجعتش أي نص. جرّب تمسح الكود تاني.' };
    return { ok: true, text };
  } catch (err: any) {
    // مهلة أو استثناء من البلجن: السبب الحقيقي بيتقال، مش «مفيش كاميرا».
    if (err?.code === 'SCAN_TIMEOUT' || err?.message === 'SCAN_TIMEOUT') {
      return {
        ok: false,
        error: 'NO_RESULT',
        message: 'الكاميرا ما رجعتش نتيجة (استنينا دقيقتين). اقفل الكاميرا وجرّب تاني، أو الصق كود الربط بيدك.',
      };
    }
    return {
      ok: false,
      error: 'SCAN_FAILED',
      message: `المسح فشل: ${String(err?.message || err || 'سبب غير معروف')}`,
    };
  }
}
