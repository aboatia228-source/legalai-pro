/**
 * اختيار عنوان المكتب من لستة المرشحين اللي جوه كود الربط.
 *
 * الكود بيحمل عنوان أساسي + LAN + Tailscale + كل العناوين اللي المكتب شايفها.
 * العنوان الأساسي هو أول واحد في ترتيب المكتب، وده مش دايمًا اللي التليفون
 * يقدر يوصله: جهاز فيه Hyper-V أو WSL أو VPN ممكن يكون أول عنوان عنده وهمي.
 * قبل كده كنا بناخد الأول وخلاص — فشل واحد = التليفون يقعد «مستني الاتصال».
 * هنا بنجرّب بالترتيب وبناخد أول واحد بيرد فعلًا.
 */
export type CandidateProbe = (url: string) => Promise<boolean>;

export async function pickReachableHub(candidates: string[], probe: CandidateProbe): Promise<string | null> {
  const seen = new Set<string>();
  for (const entry of candidates || []) {
    const url = String(entry || '').trim().replace(/\/+$/, '');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    try {
      if (await probe(url)) return url;
    } catch {
      /* مرشح بيرمي استثناء = مش متاح، نكمل */
    }
  }
  return null;
}

/** فحص عنوان واحد: /api/health بيرد JSON سليم. */
export async function probeHubHealth(base: string, timeoutMs = 4000): Promise<boolean> {
  const url = `${String(base || '').replace(/\/+$/, '')}/api/health`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { signal: controller ? controller.signal : undefined, headers: { Accept: 'application/json' } });
    if (!res.ok) return false;
    const body = await res.json().catch(() => null);
    return Boolean(body) && body.success !== false;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
