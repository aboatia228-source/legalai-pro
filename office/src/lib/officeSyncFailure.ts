export type SyncFailureKind = 'offline' | 'unreachable' | 'auth' | 'server' | 'endpoint' | 'permissions' | 'payload' | 'unknown';

export class OfficeSyncError extends Error {
  constructor(
    readonly kind: SyncFailureKind,
    readonly status = 0,
    readonly replyCode = '',
    /** الرسالة العربية اللي جهاز المكتب بعتها — بتتعرض زي ما هي بدل نص عام. */
    readonly serverMessage = ''
  ) {
    super(`${kind}${status ? ` (${status})` : ''}`);
  }
}

export function classifySyncFailure(error: unknown, online = typeof navigator === 'undefined' || navigator.onLine !== false): SyncFailureKind {
  if (error instanceof OfficeSyncError) return error.kind;
  if (!online) return 'offline';
  const message = String((error as { message?: string })?.message || error || '');
  if (/DEVICE_NOT_PAIRED|DEVICE_REVOKED|\b401\b|UNAUTHORIZED/i.test(message)) return 'auth';
  if (/\b403\b|FORBIDDEN|DEVICE_TEMPORARILY_BLOCKED/i.test(message)) return 'permissions';
  if (/\b404\b|<!doctype|<html/i.test(message)) return 'endpoint';
  if (/\b413\b/i.test(message)) return 'payload';
  if (/\b5\d\d\b/i.test(message)) return 'server';
  if (/failed to fetch|networkerror|err_network|load failed|timeout|aborted|offline|fetch failed/i.test(message)) return 'unreachable';
  return 'unknown';
}

const texts: Record<SyncFailureKind, string> = {
  offline: 'التليفون مفيهوش إنترنت دلوقتي. البيانات المحلية لسه موجودة.',
  unreachable: 'التليفون ما وصلش لجهاز المكتب. اتأكد إن البرنامج مفتوح على الجهاز وإن التليفون على نفس الشبكة أو متصل بشبكة المكتب.',
  auth: 'المكتب ما قبلش ربط الجهاز. راجع الربط من الإعدادات.',
  permissions: 'المكتب رد، لكنه رفض الطلب بسبب صلاحية الجهاز. راجع حساب الجهاز من المكتب.',
  endpoint: 'العنوان رد، بس مش بردّ المزامنة المتوقع. اتأكد من عنوان جهاز المكتب والمنفذ في الإعدادات.',
  server: 'جهاز المكتب رد بخطأ من السيرفر. جرّب تاني أو راجع حالة البرنامج على جهاز المكتب.',
  payload: 'جهاز المكتب رفض الطلب لأنه كبير. البيانات لسه على جهازك.',
  unknown: 'التليفون ما وصلش للمكتب دلوقتي. الجهاز لسه مربوط، والبيانات المحلية موجودة، والمحاولة بتتكرر لوحدها.',
};

export function describeSyncFailure(error: unknown): string {
  const kind = classifySyncFailure(error);
  const status = error instanceof OfficeSyncError ? error.status : 0;
  // رسالة المكتب العربي أولى: بتقول السبب الحقيقي (الجهاز مش مربوط بحساب، ملغي، محظور…)
  const fromHub = error instanceof OfficeSyncError ? String(error.serverMessage || '').trim() : '';
  if (fromHub) return fromHub;
  return `${texts[kind]}${status ? ` (HTTP ${status})` : ''}`;
}

export interface SyncResponseMeta {
  url: string;
  status: number;
  bytes: number;
  ms: number;
  aborted: boolean;
}

export async function requestOfficeSync(
  path: string,
  init: RequestInit,
  fetcher: typeof fetch = fetch,
  onMeta?: (meta: SyncResponseMeta) => void
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  const startedAt = Date.now();
  try {
    const response = await fetcher(path, { ...init, signal: controller.signal });
    const code = response.status;
    const isJson = (response.headers.get('content-type') || '').toLowerCase().includes('application/json');
    if (!response.ok) {
      const data = isJson ? await response.json().catch(() => null) : null;
      const replyCode = typeof data?.error === 'string' && /^[A-Z_0-9]+$/.test(data.error) ? data.error : '';
      const kind = code === 401 ? 'auth' : code === 403 ? 'permissions' : code === 404 ? 'endpoint' : code === 413 ? 'payload' : code >= 500 ? 'server' : 'unknown';
      const serverMessage = data && typeof data.message === 'string' ? data.message : '';
      throw new OfficeSyncError(kind, code, replyCode, serverMessage);
    }
    if (!isJson) throw new OfficeSyncError('endpoint');
    const rawText = await response.text().catch(() => '');
    let data: any = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }
    // تقرير التشخيص بياخد الحجم والحالة والزمن الحقيقي للرد.
    try {
      onMeta?.({ url: path, status: code, bytes: rawText.length, ms: Date.now() - startedAt, aborted: false });
    } catch {
      /* diagnostics never break a sync */
    }
    if (!data || typeof data !== 'object' || data.success === false) throw new OfficeSyncError('server');
    return data;
  } catch (e) {
    if (e instanceof OfficeSyncError) throw e;
    if (controller.signal.aborted) {
      try {
        onMeta?.({ url: path, status: 0, bytes: 0, ms: Date.now() - startedAt, aborted: true });
      } catch {
        /* ignore */
      }
      throw new OfficeSyncError('unreachable');
    }
    try {
      onMeta?.({ url: path, status: 0, bytes: 0, ms: Date.now() - startedAt, aborted: false });
    } catch {
      /* ignore */
    }
    throw e;
  } finally { clearTimeout(timer); }
}
