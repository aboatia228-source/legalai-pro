/**
 * التنسيق الوحيد في البرنامج: أرقام غربية (1234)، فاصلة آلاف (1,234,567.5)،
 * ونقطة عشرية. النص العربي يفضل عربي — الأرقام بس هي اللي غربية.
 *
 * السبب: قبل كده الشاشة كانت بتستخدم لغة الجهاز والطباعة كانت بتستخدم 'ar-EG'،
 * فالسند المطبوع كان ممكن يطلع ١٬٢٣٤ والشاشة 1,234. الورقة والشاشة لازم
 * يقولوا نفس الرقم بنفس الشكل، والمحكمة بتقرا 1234.
 */
const AR_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;
const AR_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/** أي أرقام عربية في نص بترجع غربية — للنصوص الجاية من المستخدم أو من ملف قديم. */
export function westernDigits(text: string): string {
  return String(text ?? '').replace(AR_DIGITS, (d) => AR_MAP[d] || d).replace(/\u066B/g, '.').replace(/\u066C/g, ',');
}

/** تحويل كل نص جوه سجل (بعمق) لأرقام غربية — للبيانات الجاية من ملف أو جهاز. */
export function westernizeDeep<T>(value: T): T {
  if (typeof value === 'string') return westernDigits(value) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => westernizeDeep(item)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = westernizeDeep(item);
    return out as unknown as T;
  }
  return value;
}

export function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = westernDigits(String(value ?? '')).replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** رقم بصيغة غربية: 1234.5 → "1,234.5"، و1234 → "1,234" */
export function formatNumber(value: unknown, maxDecimals = 2): string {
  const n = toNumber(value);
  const negative = n < 0;
  const abs = Math.abs(n);
  const fixed = abs.toFixed(maxDecimals);
  const [whole, fraction = ''] = fixed.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const out = group(whole) + (trimmed ? `.${trimmed}` : '');
  return negative ? `-${out}` : out;
}

/** مبلغ بالجنيه المصري: "1,234.5 ج.م" */
export function formatMoney(value: unknown, currency = 'ج.م'): string {
  return `${formatNumber(value)} ${currency}`;
}

/** التاريخ بصيغة يوم/شهر/سنة بأرقام غربية: 2026-12-16 → "16/12/2026" */
export function formatDate(value: unknown): string {
  if (!value) return '';
  const raw = westernDigits(String(value));
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  }
  return raw;
}

/** وقت فقط: "14:05" */
export function formatTime(value: unknown): string {
  if (!value) return '';
  const d = new Date(westernDigits(String(value)));
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** تاريخ ووقت: "16/12/2026 14:05" */
export function formatDateTime(value: unknown): string {
  if (!value) return '';
  const d = new Date(westernDigits(String(value)));
  if (Number.isNaN(d.getTime())) return formatDate(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** حجم ملف مقروء: "112.5 ميجابايت". الأرقام معزولة LTR جوّه الجملة العربية. */
export function formatFileSize(bytes: number): string {
  if (!bytes) return '';
  const value = bytes < 1048576 ? bytes / 1024 : bytes / 1048576;
  const unit = bytes < 1048576 ? 'كيلوبايت' : 'ميجابايت';
  return `\u2066${formatNumber(value, 1)}\u2069 ${unit}`;
}

/** وقت النسخة كما بتعرضه شاشات النسخ الاحتياطي: التاريخ الكامل أو «لسه مفيش». */
/** حجم بالعربي: بايت / ك.ب / م.ب — مصدر واحد لكل الشاشات. */
export function formatBytes(n?: number | null): string {
  const bytes = Number(n || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  if (bytes < 1024) return `${Math.round(bytes)} بايت`;
  if (bytes < 1048576) return `${formatNumber(bytes / 1024, 0)} ك.ب`;
  return `${formatNumber(bytes / 1048576, 1)} م.ب`;
}

export function formatWhen(iso?: string): string {
  const time = Date.parse(iso || '');
  return Number.isFinite(time) ? formatDateTime(new Date(time)) : 'لسه مفيش';
}

/** وقت آخر مزامنة: التاريخ الكامل، أو النص الخام لو القيمة مش تاريخ. */
export function formatSyncTime(value?: string | null): string {
  if (!value) return 'غير مسجّلة على المكتب';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return formatDateTime(new Date(ms));
}
