// التخزين الآمن: التوكن مش في localStorage، والترحيل شغال، ومسح بيانات التطبيق
// بيرجّع الجهاز لمرحلة «مش مربوط».
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};

// بيئة مزيفة: localStorage + بلجن SecureStore نيتف في الذاكرة.
const makeEnv = (opts: { native: boolean; local: Record<string, string>; secure: Record<string, string> }) => {
  const local = { ...opts.local };
  const secure = { ...opts.secure };
  const storage = {
    getItem: (k: string) => (k in local ? local[k] : null),
    setItem: (k: string, v: string) => {
      local[k] = String(v);
    },
    removeItem: (k: string) => {
      delete local[k];
    },
  };
  const plugin = {
    get: async ({ key }: { key: string }) => ({ value: secure[key] ?? '' }),
    set: async ({ key, value }: { key: string; value: string }) => {
      secure[key] = value;
    },
    remove: async ({ key }: { key: string }) => {
      delete secure[key];
    },
  };
  (globalThis as any).window = {
    localStorage: storage,
    dispatchEvent: () => true,
    Capacitor: opts.native ? { isNativePlatform: () => true, Plugins: { SecureStore: plugin } } : undefined,
  };
  return { local, secure };
};

// ١) الترحيل: توكن قديم في localStorage بيتنقل للمشفّر ويتشال من العادي.
{
  const env = makeEnv({ native: true, local: { legalai_device_token: 'lai1.old.token', legalai_device_id: 'dev_old' }, secure: {} });
  const { initSecureStore, readSecure } = await import('../../src/lib/secureStore.ts');
  await initSecureStore();
  check('التوكن القديم اتنقل للتخزين المشفّر', env.secure['legalai_device_token'] === 'lai1.old.token' && readSecure('token') === 'lai1.old.token', env.secure);
  check('واتشال من localStorage', !('legalai_device_token' in env.local) && !('legalai_device_id' in env.local), env.local);
}

// ٢) بعد الربط: التوكن في المشفّر بس، ومفيش أي أثر في localStorage.
{
  const env = makeEnv({ native: true, local: {}, secure: {} });
  const mod = await import('../../src/lib/secureStore.ts?case2');
  await mod.initSecureStore();
  await mod.writeSecure('token', 'lai1.new.token');
  await mod.writeSecure('deviceId', 'dev_new');
  check('التوكن في التخزين المشفّر', env.secure['legalai_device_token'] === 'lai1.new.token', env.secure);
  check('ومفيش توكن ولا معرّف في localStorage', !('legalai_device_token' in env.local) && !('legalai_device_id' in env.local), env.local);
  check('والقراءة المتزامنة بترجّع التوكن من الذاكرة', mod.readSecure('token') === 'lai1.new.token');
}

// ٣) مسح بيانات التطبيق (أو إعادة تثبيت): مفيش توكن في أي مكان → الجهاز مش مربوط.
{
  const env = makeEnv({ native: true, local: {}, secure: {} });
  const mod = await import('../../src/lib/secureStore.ts?case3');
  await mod.initSecureStore();
  check('بعد المسح: مفيش توكن في المشفّر', mod.readSecure('token') === '' && !env.secure['legalai_device_token'], env.secure);
  check('وبعد المسح: مفيش توكن في localStorage', !('legalai_device_token' in env.local), env.local);
}

// ٤) المكتب (مفيش Keystore): التخزين العادي هو المسار، والبلجن مش مطلوب.
{
  const env = makeEnv({ native: false, local: { legalai_device_token: 'desk.token' }, secure: {} });
  const mod = await import('../../src/lib/secureStore.ts?case4');
  await mod.initSecureStore();
  check('المكتب بيقرا من تخزينه العادي', mod.readSecure('token') === 'desk.token' && env.local['legalai_device_token'] === 'desk.token', env.local);
  check('والتخزين الآمن مش متاح على المكتب', mod.isSecureStoreAvailable() === false);
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
