/**
 * عزل مفاتيح التخزين بين النسختين.
 *
 * المكتب الرئيسي ونسخة المساعد بيتشاركوا نفس الواجهة، فلو الجهاز شغّل النسختين
 * على نفس الأصل (نفس البروتوكول والمنفذ، أو نسخة قديمة من التطبيق) أي مفتاح
 * زي `legalai_hub_url` أو `app_role_profile_cache` بيتكتب في نفس المكان،
 * والنتيجة إن نسخة المساعد تبوّظ إعدادات المكتب (وده سبب رسالة
 * "انتهت الجلسة" و"غير متصل بجهاز المكتب").
 *
 * الحل: كل نسخة ليها بادئة خاصة بيها على كل مفاتيح localStorage و
 * sessionStorage، فالنسختين ما بيشوفوش مفاتيح بعض أبداً.
 */

const PREFIXES: Record<string, string> = {
  main: 'legalai-main::',
  assistant: 'legalai-assistant::',
};

function editionPrefix(): string {
  let edition = 'main';
  try {
    const api = (window as any).electronAPI;
    if (api?.isElectron && api.edition) edition = String(api.edition);
  } catch {
    /* مش في إلكترون: النسخة الافتراضية */
  }
  return PREFIXES[edition] || PREFIXES.main;
}

function namespacedStorage(raw: Storage, prefix: string): Storage {
  const realKey = (key: string) => `${prefix}${key}`;
  const shim = {
    get length() {
      let count = 0;
      for (let i = 0; i < raw.length; i++) {
        const k = raw.key(i);
        if (k && k.startsWith(prefix)) count++;
      }
      return count;
    },
    key(index: number) {
      const keys: string[] = [];
      for (let i = 0; i < raw.length; i++) {
        const k = raw.key(i);
        if (k && k.startsWith(prefix)) keys.push(k.slice(prefix.length));
      }
      return keys[index] ?? null;
    },
    getItem(key: string) {
      return raw.getItem(realKey(key));
    },
    setItem(key: string, value: string) {
      raw.setItem(realKey(key), value);
    },
    removeItem(key: string) {
      raw.removeItem(realKey(key));
    },
    clear() {
      const doomed: string[] = [];
      for (let i = 0; i < raw.length; i++) {
        const k = raw.key(i);
        if (k && k.startsWith(prefix)) doomed.push(k);
      }
      doomed.forEach((k) => raw.removeItem(k));
    },
  };
  return shim as unknown as Storage;
}

let installed = false;

/** بيتنادى مرة واحدة قبل أي كود بيلمس التخزين. */
export function installStorageNamespace(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const prefix = editionPrefix();
  try {
    const local = namespacedStorage(window.localStorage, prefix);
    const session = namespacedStorage(window.sessionStorage, prefix);
    Object.defineProperty(window, 'localStorage', { value: local, configurable: true });
    Object.defineProperty(window, 'sessionStorage', { value: session, configurable: true });
  } catch {
    /* لو المتصفح منع إعادة التعريف، الأصل نفسه (المنفذ + userData) بيفصل */
  }
}

export function storageNamespacePrefix(): string {
  return editionPrefix();
}
