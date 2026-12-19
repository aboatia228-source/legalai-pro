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

/**
 * مساحة مفاتيح واحدة (قرار المستخدم ١:٠١): نسخة المكتب ونسخة المساعد مش
 * بيشتغلوا على نفس الجهاز، فالفصل بالبادئة مالوش لازمة. الفرق بين النسختين
 * بقى في هوية النسخة ودور الهب وسلطة المزامنة، مش في مكان تخزين الإعدادات.
 *
 * الهجرة مرة واحدة: لو المفتاح المجرّد مش موجود والنسخة اللي بتشتغل عندها
 * مفتاح قديم بالبادئة، بناخد قيمته ونكتبها بالمفتاح المجرّد، وبنسيب القديم
 * زي ما هو (ما بنمسحش حاجة ممكن تكون لسه مستخدمة في نسخة تانية).
 */
const LEGACY_PREFIXES = ['legalai-main::', 'legalai-assistant::'];

function withLegacyMigration(raw: Storage): Storage {
  const migrate = (key: string): string | null => {
    for (const prefix of LEGACY_PREFIXES) {
      try {
        const legacy = raw.getItem(prefix + key);
        if (legacy !== null) {
          try { raw.setItem(key, legacy); } catch { /* القراءة أهم من الهجرة */ }
          return legacy;
        }
      } catch { /* جرب البادئة التانية */ }
    }
    return null;
  };
  const shim = {
    get length() {
      return raw.length;
    },
    key(index: number) {
      return raw.key(index);
    },
    getItem(key: string) {
      const direct = raw.getItem(key);
      if (direct !== null) return direct;
      return migrate(key);
    },
    setItem(key: string, value: string) {
      raw.setItem(key, value);
    },
    removeItem(key: string) {
      raw.removeItem(key);
    },
    clear() {
      raw.clear();
    },
  };
  return shim as unknown as Storage;
}

let installed = false;

/** بيتنادى مرة واحدة قبل أي كود بيلمس التخزين. */
export function installStorageNamespace(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  try {
    const local = withLegacyMigration(window.localStorage);
    const session = withLegacyMigration(window.sessionStorage);
    Object.defineProperty(window, 'localStorage', { value: local, configurable: true });
    Object.defineProperty(window, 'sessionStorage', { value: session, configurable: true });
  } catch {
    /* لو المتصفح منع إعادة التعريف، الأصل نفسه (المنفذ + userData) بيفصل */
  }
}

export function storageNamespacePrefix(): string {
  return editionPrefix();
}
