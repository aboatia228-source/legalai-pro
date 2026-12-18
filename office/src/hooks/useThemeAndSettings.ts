import { UI } from '../lib/uiText';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { readOfficeCache, readPreference, readPreferenceResult, writePreference, removePreference, writeOfficeCache, removeOfficeCache } from '../renderer/core/officeCache';
import {
  LawyerProfile,
  Palette,
  ThemeMode,
  ClientSettlementRecord,
  DEFAULT_APP_BASE_PATH,
  DEFAULT_CLIENTS_BASE_PATH,
  DEFAULT_UI_ZOOM,
  MIN_UI_ZOOM,
  MAX_UI_ZOOM,
} from '../types';

function clampUiZoom(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_UI_ZOOM;
  const factor = num > 3 ? num / 100 : num;
  return Math.max(MIN_UI_ZOOM, Math.min(MAX_UI_ZOOM, Math.round(factor * 100) / 100));
}
import { DEFAULT_LAWYER_PROFILE } from '../data/defaultData';
import {
  PALETTE_CONFIGS,
  PALETTE_LABELS,
  ORB_BACKGROUNDS_BY_PALETTE,
  THEME_ORDER,
  LEGACY_PALETTE_MAP,
} from '../config/themePalettes';
import { applyNativeAppBars } from '../lib/appBars';

export function useThemeAndSettings(showToast: (msg: string) => void) {
  const [profile, setProfile] = useState<LawyerProfile>(() => {
    try {
      const saved = readPreference('app_lawyer_profile');
      if (saved) {
        const parsed = JSON.parse(saved);
        // النسخة القديمة كانت بتحفظ ملف شخصي افتراضي بأرقام مش صاحب المكتب؛
        // بنمسحه بالاسم الافتراضي بس، عشان ما يبقاش في البناء أرقام شخص بعينه.
        if (parsed.name === 'المستشار رئيس المكتب') {
          removePreference('app_lawyer_profile');
          return DEFAULT_LAWYER_PROFILE;
        }
        return parsed;
      }
      return DEFAULT_LAWYER_PROFILE;
    } catch {
      return DEFAULT_LAWYER_PROFILE;
    }
  });

  const [welcomeUser, setWelcomeUser] = useState<string>(() => {
    const saved = readPreference('app_welcome_user');
    if (saved === 'المستشار رئيس المكتب') {
      removePreference('app_welcome_user');
      return '';
    }
    return saved || '';
  });

  const [welcomeRole, setWelcomeRole] = useState<string>(() => {
    return (
      readPreference('app_welcome_role') ||
      UI.t30
    );
  });

  const [basePath, setBasePath] = useState<string>(() => {
    const saved = readPreference('app_base_encyclopedia_path');
    if (saved && saved.includes('speedlink')) {
      removePreference('app_base_encyclopedia_path');
      return DEFAULT_APP_BASE_PATH;
    }
    return saved || DEFAULT_APP_BASE_PATH;
  });

  const [clientsBasePath, setClientsBasePath] = useState<string>(() => {
    const saved = readPreference('app_clients_base_path');
    if (saved && saved.includes('speedlink')) {
      removePreference('app_clients_base_path');
      return DEFAULT_CLIENTS_BASE_PATH;
    }
    return saved || DEFAULT_CLIENTS_BASE_PATH;
  });

  // لو قراءة التفضيلات فشلت، بنسجّلها: الشاشة لازم تعرف، وممنوع نكتب الافتراضي
  // فوق قيمة قد تكون موجودة (قاعدة «مفيش بديل ساكت»).
  const initialPreferenceReads = useRef<{ ok: boolean; error?: string }>({ ok: true });
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const read = readPreferenceResult('app_active_theme');
    if (!read.ok) initialPreferenceReads.current = { ok: false, error: read.error };
    return (read.value as ThemeMode) || 'light';
  });
  const [preferencesReadable] = useState<boolean>(() => initialPreferenceReads.current.ok);

  const [palette, setPalette] = useState<Palette>(() => {
    const read = readPreferenceResult('app_system_palette');
    if (!read.ok) initialPreferenceReads.current = { ok: false, error: read.error };
    const saved = read.value || '';
    if (THEME_ORDER.includes(saved as Palette)) return saved as Palette;
    // الافتراضي بقى الأزرق المؤسسي بدل الذهبي (المستخدم ما بيطيقش الكهرماني).
    return LEGACY_PALETTE_MAP[saved] || 'cblue';
  });

  const [opacity, setOpacity] = useState<number>(() => {
    const saved = readPreference('app_glass_opacity');
    if (saved !== null) {
      const parsed = parseFloat(saved);
      if (Number.isFinite(parsed)) return Math.max(0, Math.min(1, parsed));
    }
    return 0.5;
  });

  const [uiZoom, setUiZoom] = useState<number>(() => {
    try {
      const saved = readPreference('app_ui_zoom');
      if (saved !== null) {
        return clampUiZoom(saved);
      }
    } catch {}
    return DEFAULT_UI_ZOOM;
  });

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return readPreference('app_sidebar_collapsed') === 'true';
  });

  const [clientAgreedFees, setClientAgreedFees] = useState<Record<string, number>>(() => {
    try {
      const saved = readOfficeCache('pro_client_agreed_fees');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [clientSettlements, setClientSettlements] = useState<Record<string, ClientSettlementRecord>>(() => {
    try {
      const saved = readOfficeCache('pro_client_settlements');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [pushSoundEnabled, setPushSoundEnabled] = useState<boolean>(() => {
    try {
      return readPreference('pro_push_sound') !== 'disabled';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const handleSoundChanged = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      if (typeof enabled === 'boolean') setPushSoundEnabled(enabled);
    };
    window.addEventListener('legalai:push-sound-changed', handleSoundChanged);
    return () => window.removeEventListener('legalai:push-sound-changed', handleSoundChanged);
  }, []);

  const desktopStorageHydratedRef = useRef(false);
  const rendererSettingsRef = useRef({
    profile,
    clientAgreedFees,
    clientSettlements,
    basePath,
    clientsBasePath,
    themeMode,
    palette,
    preferencesReadable,
    preferencesReadError: initialPreferenceReads.current.error || '',
    opacity,
    uiZoom,
    isSidebarCollapsed,
    welcomeUser,
    welcomeRole,
    pushSoundEnabled,
    updatedAt: Date.now(),
  });

  const applyRendererSettings = useCallback((value: any, options?: { forceReplace?: boolean }) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const forceReplace = Boolean(options?.forceReplace);
    const next = { ...rendererSettingsRef.current };
    let changed = false;

    const updateIfChanged = (key: string, nextValue: any, setter: (value: any) => void, storageWriter?: (val: any) => void) => {
      if (!forceReplace && JSON.stringify((rendererSettingsRef.current as any)[key]) === JSON.stringify(nextValue)) return;
      (next as any)[key] = nextValue;
      setter(nextValue);
      if (storageWriter) {
        try { storageWriter(nextValue); } catch {}
      }
      changed = true;
    };

    if (value.profile && typeof value.profile === 'object' && !Array.isArray(value.profile)) {
      updateIfChanged('profile', value.profile, setProfile, (v) => writePreference('app_lawyer_profile', v));
    }
    if (value.clientAgreedFees && typeof value.clientAgreedFees === 'object' && !Array.isArray(value.clientAgreedFees)) {
      updateIfChanged('clientAgreedFees', value.clientAgreedFees, setClientAgreedFees, (v) => writeOfficeCache('pro_client_agreed_fees', v));
    }
    if (value.clientSettlements && typeof value.clientSettlements === 'object' && !Array.isArray(value.clientSettlements)) {
      updateIfChanged('clientSettlements', value.clientSettlements, setClientSettlements, (v) => writeOfficeCache('pro_client_settlements', v));
    }
    if (typeof value.basePath === 'string') {
      updateIfChanged('basePath', value.basePath, setBasePath, (v) => localStorage.setItem('app_base_encyclopedia_path', v));
    }
    if (typeof value.clientsBasePath === 'string') {
      updateIfChanged('clientsBasePath', value.clientsBasePath, setClientsBasePath, (v) => localStorage.setItem('app_clients_base_path', v));
    }
    if (value.themeMode === 'light' || value.themeMode === 'dark') {
      updateIfChanged('themeMode', value.themeMode, setThemeMode, (v) => localStorage.setItem('app_active_theme', v));
    }
    if (THEME_ORDER.includes(value.palette)) {
      updateIfChanged('palette', value.palette, setPalette, (v) => localStorage.setItem('app_system_palette', v));
    }
    if (value.opacity !== undefined && Number.isFinite(Number(value.opacity))) {
      updateIfChanged('opacity', Math.max(0, Math.min(1, Number(value.opacity))), setOpacity, (v) => localStorage.setItem('app_glass_opacity', String(v)));
    }
    if (value.uiZoom !== undefined && Number.isFinite(Number(value.uiZoom))) {
      updateIfChanged('uiZoom', clampUiZoom(value.uiZoom), setUiZoom, (v) => localStorage.setItem('app_ui_zoom', String(v)));
    }
    if (typeof value.isSidebarCollapsed === 'boolean') {
      updateIfChanged('isSidebarCollapsed', value.isSidebarCollapsed, setIsSidebarCollapsed, (v) => localStorage.setItem('app_sidebar_collapsed', String(v)));
    }
    if (typeof value.welcomeUser === 'string') {
      updateIfChanged('welcomeUser', value.welcomeUser, setWelcomeUser, (v) => localStorage.setItem('app_welcome_user', v));
    }
    if (typeof value.welcomeRole === 'string') {
      updateIfChanged('welcomeRole', value.welcomeRole, setWelcomeRole, (v) => localStorage.setItem('app_welcome_role', v));
    }
    if (typeof value.pushSoundEnabled === 'boolean') {
      updateIfChanged('pushSoundEnabled', value.pushSoundEnabled, setPushSoundEnabled, (v) => {
        localStorage.setItem('pro_push_sound', v ? 'enabled' : 'disabled');
        window.dispatchEvent(new CustomEvent('legalai:push-sound-sync', { detail: { enabled: v } }));
      });
    }

    if (!changed) return false;
    next.updatedAt = Number(value.updatedAt) || Date.now();
    rendererSettingsRef.current = next;
    return true;
  }, []);

  // Apply ThemeMode, Palette, and Glass Opacity to DOM & CSS variables
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('theme-light', 'theme-dark');
    root.classList.add(`theme-${themeMode}`);

    // خلفية الصفحة نفسها (body) بلون الثيم بشكل معتم. قواعد CSS كانت بتتغلب
    // عليها طبقات تايلويند، فمنطقة البادينج أسفل المحتوى فوق شريط التنقل كانت
    // تطلع رمادية/بيضا على كل شاشات التليفون. هنا بنحطها inline بأولوية important.
    try {
      document.body.style.setProperty(
        'background-color',
        themeMode === 'dark' ? '#030712' : '#f6f7f9',
        'important'
      );
    } catch {}

    THEME_ORDER.forEach((id) => root.classList.remove(`palette-${id}`));
    root.classList.add(`palette-${palette}`);

    const level = Math.max(0, Math.min(1, Number.isFinite(opacity) ? opacity : 0.5));
    const glassAlpha = (0.04 + level * 0.5).toFixed(3);
    const glassAlphaSecondary = (0.02 + level * 0.38).toFixed(3);
    const glassAlphaStrip = (0.05 + level * 0.44).toFixed(3);
    const glassAlphaInput = (0.1 + level * 0.48).toFixed(3);
    const glassBlur = `${Math.round(18 + level * 10)}px`;

    root.style.setProperty('--glass-level', level.toFixed(3));
    root.style.setProperty('--glass-opacity', glassAlpha);
    root.style.setProperty('--glass-alpha', glassAlpha);
    root.style.setProperty('--glass-alpha-secondary', glassAlphaSecondary);
    root.style.setProperty('--glass-alpha-strip', glassAlphaStrip);
    root.style.setProperty('--glass-alpha-input', glassAlphaInput);
    root.style.setProperty('--glass-blur', glassBlur);

    const cfg = PALETTE_CONFIGS[palette] || PALETTE_CONFIGS.rgold;
    // اللوحة ممكن يكون لها نسخة أغمق للوضع الغامق (الذهب مثلًا) عشان ما تلمعش.
    const isDarkMode = themeMode === 'dark';
    root.style.setProperty('--accent-primary', (isDarkMode && cfg.primaryDark) || cfg.primary);
    root.style.setProperty('--accent-primary-hover', (isDarkMode && cfg.primaryHoverDark) || cfg.primaryHover);
    root.style.setProperty('--accent-glow', cfg.glow);
    root.style.setProperty('--accent-border', cfg.border);
    root.style.setProperty('--accent-bg-subtle', cfg.bgSubtle);
    root.style.setProperty('--accent-text', (isDarkMode && cfg.textDark) || cfg.text);
    root.style.setProperty('--accent-rgb', cfg.rgb);
    root.style.setProperty(
      '--accent-gradient',
      (isDarkMode ? cfg.gradientDark || cfg.gradient : cfg.gradient) || 'none'
    );
    root.style.setProperty('--app-on-primary', (isDarkMode && cfg.onPrimaryDark) || cfg.appOnPrimary);

    // Surfaces and type for the five-theme glass set.
    // الوضع فاتح = أسطح فاتحة في كل اللوحات، وغامق = أسطح غامقة في كل اللوحات.
    // لون اللوحة يفضل في الأكسنت والهيدر والأزرار والشرائح بس، مش في خلفية الكروت.
    const surfaces =
      isDarkMode === (cfg.mode === 'dark')
        ? { bg: cfg.appBg, surface: cfg.appSurface, text: cfg.appText, muted: cfg.appMuted, border: cfg.appBorder, glass: cfg.glassFill, glassSoft: cfg.glassFillSoft, edge: cfg.glassEdge }
        : isDarkMode
        ? { bg: '#080D16', surface: '#111A27', text: '#F5F7FA', muted: '#94A3B8', border: '#22303F', glass: 'rgba(255,255,255,0.08)', glassSoft: 'rgba(255,255,255,0.05)', edge: 'rgba(255,255,255,0.12)' }
        : { bg: '#F7F7F4', surface: '#FFFFFF', text: '#101828', muted: '#5C6472', border: '#E6E6E0', glass: 'rgba(255,255,255,0.72)', glassSoft: 'rgba(255,255,255,0.58)', edge: 'rgba(255,255,255,0.66)' };
    root.style.setProperty('--app-bg', surfaces.bg);
    root.style.setProperty('--app-surface', surfaces.surface);
    root.style.setProperty('--app-sidebar', cfg.appSidebar);
    root.style.setProperty('--app-text', surfaces.text);
    root.style.setProperty('--app-muted', surfaces.muted);
    root.style.setProperty('--app-border', surfaces.border);
    root.style.setProperty('--app-on-primary', cfg.appOnPrimary);
    root.style.setProperty('--accent-button', cfg.buttonBg || cfg.primary);
    root.style.setProperty('--glass-fill', surfaces.glass);
    root.style.setProperty('--glass-fill-soft', surfaces.glassSoft);
    root.style.setProperty('--glass-edge', surfaces.edge);
    root.style.setProperty('--glass-shadow', cfg.glassShadow);
    root.style.setProperty('--glass-inset', cfg.glassInset);
    root.style.setProperty('--sidebar-text', cfg.sidebarText);
    root.style.setProperty('--sidebar-muted', cfg.sidebarMuted);
    root.dataset.themeMode = cfg.mode;

    // شريطا النظام في أندرويد بياخدوا نفس لون اللوحة المختارة.
    applyNativeAppBars(themeMode);
  }, [themeMode, palette, opacity]);

  // Apply UI display zoom (native ZoomFactor in Electron, CSS root zoom in Web mode)
  useEffect(() => {
    const clamped = clampUiZoom(uiZoom);
    const root = document.documentElement;
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    if (api?.setZoomFactor) {
      root.style.setProperty('--ui-zoom', '1');
      void api.setZoomFactor(clamped).catch(() => {});
    } else {
      root.style.setProperty('--ui-zoom', String(clamped));
    }
  }, [uiZoom]);

  // Persist settings to Electron desktop store + localStorage
  useEffect(() => {
    const next = {
      ...rendererSettingsRef.current,
      profile,
      clientAgreedFees,
      clientSettlements,
      basePath,
      clientsBasePath,
      themeMode,
      palette,
      opacity,
      uiZoom,
      isSidebarCollapsed,
      welcomeUser,
      welcomeRole,
      pushSoundEnabled,
      updatedAt: Date.now(),
    };
    rendererSettingsRef.current = next;
    if (!desktopStorageHydratedRef.current) return;
    const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;
    if (api?.saveAllData) void api.saveAllData({ applicationSettings: next }).catch(() => {});
  }, [profile, clientAgreedFees, clientSettlements, basePath, clientsBasePath, themeMode, palette, opacity, uiZoom, isSidebarCollapsed, welcomeUser, welcomeRole, pushSoundEnabled]);

  // قاعدة القراءة الفاشلة: لو القراءة فشلت مفيش أي كتابة، لأن الكتابة دي هتطمس قيمة موجودة في التخزين.
  useEffect(() => { if (!preferencesReadable) return; writePreference('app_lawyer_profile', profile); }, [profile, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_clients_base_path', clientsBasePath); }, [clientsBasePath, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_base_encyclopedia_path', basePath); }, [basePath, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_active_theme', themeMode); }, [themeMode, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_system_palette', palette); }, [palette, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_glass_opacity', String(opacity)); }, [opacity, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_ui_zoom', String(uiZoom)); }, [uiZoom, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; writeOfficeCache('pro_client_agreed_fees', clientAgreedFees); }, [clientAgreedFees, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; writeOfficeCache('pro_client_settlements', clientSettlements); }, [clientSettlements, preferencesReadable]);

  const orbBackgrounds = useMemo(() => {
    return ORB_BACKGROUNDS_BY_PALETTE[palette] || ORB_BACKGROUNDS_BY_PALETTE.rgold;
  }, [palette]);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('app_sidebar_collapsed', String(next));
      return next;
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setThemeMode((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('app_active_theme', next);
      return next;
    });
  }, []);

  const handleUpdateThemeMode = useCallback((mode: ThemeMode) => {
    setThemeMode(mode);
    localStorage.setItem('app_active_theme', mode);
  }, []);

  const handleUpdatePalette = useCallback((pal: Palette) => {
    setPalette(pal);
    localStorage.setItem('app_system_palette', pal);
    const mode = PALETTE_CONFIGS[pal]?.mode || 'light';
    setThemeMode(mode);
    localStorage.setItem('app_active_theme', mode);
    showToast(`🎨 تم تفعيل الثيم: ${PALETTE_LABELS[pal] || pal}`);
  }, [showToast]);

  const handleUpdateOpacity = useCallback((val: number) => {
    setOpacity(val);
    localStorage.setItem('app_glass_opacity', val.toString());
    showToast(`✨ تم ضبط شفافية الزجاج السائل: ${Math.round(val * 100)}%`);
  }, [showToast]);

  const handleUpdateUiZoom = useCallback((val: number, options?: { silent?: boolean }) => {
    const clamped = clampUiZoom(val);
    setUiZoom(clamped);
    localStorage.setItem('app_ui_zoom', String(clamped));
    if (!options?.silent) {
      showToast(`🖥️ تم ضبط نسبة عرض الواجهة: ${Math.round(clamped * 100)}%`);
    }
  }, [showToast]);

  const handleResetUiZoom = useCallback(() => {
    setUiZoom(DEFAULT_UI_ZOOM);
    localStorage.setItem('app_ui_zoom', String(DEFAULT_UI_ZOOM));
    showToast(`🖥️ تم استعادة نسبة العرض الافتراضية (${Math.round(DEFAULT_UI_ZOOM * 100)}%)`);
  }, [showToast]);

  const handleSaveWelcome = useCallback((u: string, r: string) => {
    setWelcomeUser(u);
    setWelcomeRole(r);
    localStorage.setItem('app_welcome_user', u);
    localStorage.setItem('app_welcome_role', r);
    showToast('✅ تم حفظ لوحة الترحيب بنجاح');
  }, [showToast]);

  const handleSaveBasePath = useCallback((p: string) => {
    setBasePath(p);
    localStorage.setItem('app_base_encyclopedia_path', p);
    showToast('✅ تم حفظ مسار الموسوعة بنجاح');
  }, [showToast]);

  const handleSaveClientsBasePath = useCallback((p: string) => {
    setClientsBasePath(p);
    localStorage.setItem('app_clients_base_path', p);
    showToast('✅ تم حفظ مسار ملفات الموكلين بنجاح');
  }, [showToast]);

  const handleSaveProfile = useCallback((prof: LawyerProfile) => {
    setProfile(prof);
    writePreference('app_lawyer_profile', prof);
    showToast('✅ تم حفظ بيانات بطاقة المحامي بنجاح');
  }, [showToast]);

  const handleUpdateAgreedFee = useCallback((clientId: string, amount: number) => {
    setClientAgreedFees((prev) => ({
      ...prev,
      [clientId]: amount,
    }));
  }, []);

  const handleToggleSettlement = useCallback((clientId: string, isSettled: boolean, notes?: string) => {
    setClientSettlements((prev) => ({
      ...prev,
      [clientId]: {
        isSettled,
        settledDate: isSettled ? new Date().toISOString().split('T')[0] : undefined,
        notes,
      },
    }));
    showToast(isSettled ? '✅ تم اعتماد تصفية الحساب للموكل' : 'تم إلغاء التصفية وإعادة فتح الحساب');
  }, [showToast]);

  return {
    preferencesReadable,
    preferencesReadError: initialPreferenceReads.current.error || '',
    profile,
    setProfile,
    welcomeUser,
    setWelcomeUser,
    welcomeRole,
    setWelcomeRole,
    basePath,
    setBasePath,
    clientsBasePath,
    setClientsBasePath,
    themeMode,
    setThemeMode,
    palette,
    setPalette,
    opacity,
    setOpacity,
    uiZoom,
    setUiZoom,
    isSidebarCollapsed,
    setIsSidebarCollapsed,
    clientAgreedFees,
    setClientAgreedFees,
    clientSettlements,
    setClientSettlements,
    pushSoundEnabled,
    setPushSoundEnabled,
    desktopStorageHydratedRef,
    rendererSettingsRef,
    applyRendererSettings,
    orbBackgrounds,
    handleToggleSidebar,
    handleToggleTheme,
    handleUpdateThemeMode,
    handleUpdatePalette,
    handleUpdateOpacity,
    handleUpdateUiZoom,
    handleResetUiZoom,
    handleSaveWelcome,
    handleSaveBasePath,
    handleSaveClientsBasePath,
    handleSaveProfile,
    handleUpdateAgreedFee,
    handleToggleSettlement,
  };
}
