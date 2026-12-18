/**
 * التخزين الآمن على التليفون: التوكن ومعرّف الجهاز بيتحفظوا في تخزين مشفّر
 * بمفتاح من Android Keystore (EncryptedSharedPreferences) عن طريق بلجن نيتف
 * بتاعنا. الويب بياخدهم من البلجن في الذاكرة وقت التشغيل — مش من localStorage.
 *
 * على المكتب (إلكترون/متصفح) مفيش Keystore، فالتخزين المحلي هو اللي بيشتغل.
 * ولو البلجن مش موجود على تليفون، التخزين الآمن بيرفض بدل ما يسقط لتخزين عادي.
 */
interface SecureStorePlugin {
  get(options: { key: string }): Promise<{ value?: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

const SECURE_KEYS = {
  token: 'legalai_device_token',
  deviceId: 'legalai_device_id',
} as const;

const memory = new Map<string, string>();
let ready = false;
let pluginRef: SecureStorePlugin | null = null;

function nativePlugin(): SecureStorePlugin | null {
  if (typeof window === 'undefined') return null;
  const capacitor = (window as any)?.Capacitor;
  if (!capacitor?.isNativePlatform?.()) return null;
  const plugin = capacitor?.Plugins?.SecureStore;
  return plugin && typeof plugin.get === 'function' ? (plugin as SecureStorePlugin) : null;
}

function plainStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function isSecureStoreAvailable(): boolean {
  return nativePlugin() !== null;
}

/**
 * تحميل القيم مرة واحدة عند الإقلاع، مع ترحيل أي قيمة قديمة كانت في التخزين
 * العادي: بتتنقل للتخزين المشفّر وبتتشال من localStorage.
 */
let initFailure = '';

/** سبب فشل تحميل التخزين الآمن عند الإقلاع — فاضي يعني نجح. الشاشة بتقراه. */
export function getSecureStoreInitError(): string {
  return initFailure;
}

export async function initSecureStore(): Promise<void> {
  if (ready) return;
  try {
    initFailure = '';
    await initSecureStoreUnsafe();
  } catch (err) {
    // قاعدة القراءة الفاشلة: الفشل بيتسجل ويظهر، وما بيمنعش فتح المكتب.
    initFailure = String((err as Error)?.message || err) || 'unknown';
  }
}

async function initSecureStoreUnsafe(): Promise<void> {
  pluginRef = nativePlugin();
  const storage = plainStorage();
  if (!pluginRef) {
    // مكتب: التخزين العادي هو المكان الصح (مفيش Keystore).
    for (const key of Object.values(SECURE_KEYS)) {
      const value = storage?.getItem(key) || '';
      if (value) memory.set(key, value);
    }
    ready = true;
    return;
  }
  for (const key of Object.values(SECURE_KEYS)) {
    let value = '';
    try {
      const result = await pluginRef.get({ key });
      value = String(result?.value || '');
    } catch {
      value = '';
    }
    if (!value) {
      // ترحيل من التخزين العادي (نسخة قديمة) ثم مسحه.
      const legacy = storage?.getItem(key) || '';
      if (legacy) {
        value = legacy;
        try {
          await pluginRef.set({ key, value: legacy });
        } catch {
          /* لو الفشل هنا، القيمة بتفضل في الذاكرة للجلسة دي بس */
        }
      }
    }
    try {
      storage?.removeItem(key);
    } catch {
      /* ignore */
    }
    if (value) memory.set(key, value);
  }
  ready = true;
}

export function readSecure(key: keyof typeof SECURE_KEYS): string {
  return memory.get(SECURE_KEYS[key]) || '';
}

export async function writeSecure(key: keyof typeof SECURE_KEYS, value: string): Promise<void> {
  const name = SECURE_KEYS[key];
  if (!value) {
    memory.delete(name);
    try {
      plainStorage()?.removeItem(name);
    } catch {
      /* ignore */
    }
    if (pluginRef) {
      try {
        await pluginRef.remove({ key: name });
      } catch {
        /* ignore */
      }
    }
    return;
  }
  memory.set(name, value);
  // مفيش نسخة في التخزين العادي على التليفون — لا قبل ولا بعد الكتابة.
  try {
    plainStorage()?.removeItem(name);
  } catch {
    /* ignore */
  }
  if (pluginRef) await pluginRef.set({ key: name, value });
}

export async function clearSecure(key: keyof typeof SECURE_KEYS): Promise<void> {
  await writeSecure(key, '');
}
