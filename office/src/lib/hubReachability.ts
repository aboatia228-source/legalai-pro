/**
 * ليه التليفون مش واصل للمكتب؟
 *
 * قبل كده كل الأسباب كانت بتطلع رسالة واحدة «المكتب غير متاح»، فما كانش
 * باين: مفيش إنترنت؟ Tailscale مقفول؟ العنوان غلط؟ التوكن مرفوض؟ المكتب
 * بيرد بخطأ؟ الدالة دي بتسأل المكتب سؤال واحد صغير وبترجّع سبب محدد بالعربي.
 */
import { getHubBaseUrl } from './hubEndpoint';

export interface HubReachability {
  at: string;
  hubUrl: string;
  ok: boolean;
  /** سبب قصير يتحط في شريط الحالة. */
  reason: string;
  /** تفاصيل تقنية للتقرير. */
  detail: string;
  status: number;
  ms: number;
}

const STORAGE_KEY = 'legalai_hub_reachability';
const PROBE_TIMEOUT_MS = 8000;

function isTailscaleAddress(host: string): boolean {
  return /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
}

export function saveHubReachability(report: HubReachability): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(report));
  } catch {
    /* best effort */
  }
}

export function readHubReachability(): HubReachability | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as HubReachability) : null;
  } catch {
    return null;
  }
}

export async function probeHubReachability(): Promise<HubReachability> {
  // عدّاد للاختبار: نسخة المكتب ممنوع تنده الفحص ده خالص.
  try {
    const w = window as unknown as Record<string, unknown>;
    w.__legalaiHubProbeCalls = Number(w.__legalaiHubProbeCalls || 0) + 1;
  } catch { /* ignore */ }
  const startedAt = Date.now();
  const base = String(getHubBaseUrl() || '').trim().replace(/\/+$/, '');
  const finish = (partial: Partial<HubReachability>): HubReachability => {
    const report: HubReachability = {
      at: new Date().toISOString(),
      hubUrl: base,
      ok: false,
      reason: '',
      detail: '',
      status: 0,
      ms: Date.now() - startedAt,
      ...partial,
    };
    saveHubReachability(report);
    return report;
  };

  if (!base) {
    return finish({
      reason: 'مفيش عنوان مكتب محفوظ — اربط الجهاز بكود من المكتب',
      detail: 'hub base url is empty',
    });
  }

  let host = '';
  try {
    host = new URL(base).hostname;
  } catch {
    return finish({ reason: 'عنوان المكتب غير صالح — راجع العنوان والمنفذ', detail: `bad url: ${base}` });
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return finish({ reason: 'مفيش إنترنت على التليفون', detail: 'navigator.onLine = false' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/health`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    const ms = Date.now() - startedAt;
    if (response.status === 401 || response.status === 403) {
      return finish({
        status: response.status,
        ms,
        reason: 'المكتب رفض الربط — أعد الربط من جديد',
        detail: `health ${response.status}`,
      });
    }
    if (!response.ok) {
      return finish({
        status: response.status,
        ms,
        reason: `المكتب رد بخطأ ${response.status}`,
        detail: `health ${response.status}`,
      });
    }
    let body: any = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!body || body.app !== 'legalai-hub') {
      return finish({
        status: response.status,
        ms,
        reason: 'العنوان بيرد بحاجة مش برنامج المكتب — راجع العنوان والمنفذ',
        detail: `unexpected body from ${base}/api/health`,
      });
    }
    return finish({
      ok: true,
      status: response.status,
      ms,
      reason: 'المكتب متاح',
      detail: `hub ${body?.hub?.version || '?'} started ${body?.hub?.startedAt || '?'}`,
    });
  } catch (error: any) {
    const ms = Date.now() - startedAt;
    if (controller.signal.aborted) {
      return finish({
        ms,
        reason: 'المكتب ماردّش في الوقت — الشبكة بطيئة أو المكتب مشغول',
        detail: `timeout after ${PROBE_TIMEOUT_MS}ms to ${base}`,
      });
    }
    if (isTailscaleAddress(host)) {
      return finish({
        ms,
        reason: 'العنوان عنوان Tailscale — اتأكد إن Tailscale شغال على التليفون والمكتب',
        detail: `fetch failed to ${base} (${String(error?.message || error)})`,
      });
    }
    return finish({
      ms,
      reason: 'مش لاقي المكتب على الشبكة — راجع العنوان والمنفذ والواي فاي',
      detail: `fetch failed to ${base} (${String(error?.message || error)})`,
    });
  } finally {
    clearTimeout(timer);
  }
}
