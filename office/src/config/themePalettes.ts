import { Palette } from '../types';

export interface PaletteCssConfig {
  /** Theme name shown in settings. */
  label: string;
  /** Light or dark chrome; drives the glass recipe and Tailwind's dark variant. */
  mode: 'light' | 'dark';
  primary: string;
  primaryHover: string;
  glow: string;
  border: string;
  bgSubtle: string;
  text: string;
  rgb: string;
  /** Page / surface / sidebar / type colours for the whole app. */
  appBg: string;
  appSurface: string;
  appSidebar: string;
  appText: string;
  appMuted: string;
  appBorder: string;
  appOnPrimary: string;
  /** Fill used behind on-primary text on primary buttons. */
  buttonBg: string;
  /** Liquid-glass surfaces. */
  glassFill: string;
  glassFillSoft: string;
  glassEdge: string;
  glassShadow: string;
  glassInset: string;
  /** Sidebar sits on a dark plate in every theme, so it needs its own type colours. */
  sidebarText: string;
  sidebarMuted: string;
  /** نسخة الوضع الغامق من الأكسنت (لو اللوحة محتاجة درجة أغمق). */
  primaryDark?: string;
  primaryHoverDark?: string;
  textDark?: string;
  onPrimaryDark?: string;
  /** تدرّج معدني اختياري للأسطح الملوّنة (هيدر/زر) بدل التعبئة المسطحة. */
  gradient?: string;
  gradientDark?: string;
}

export const PALETTE_CONFIGS: Record<Palette, PaletteCssConfig> = {
  rgold: {
    // الذهبي اتشال بالكامل بكلام المستخدم (١٢:٠٤): بدله بني وقور هادي.
    // المفتاح فضل rgold عشان الإعدادات المحفوظة عند الناس تفضل تشتغل.
    label: 'البني الوقور',
    mode: 'dark',
    // بني وقور فاتح كفاية إن النص الغامق عليه يبقى مقروء (٥.٣:١ مقاسة).
    primary: '#B98A57',
    primaryHover: '#C09563',
    glow: 'rgba(185, 138, 87, 0.30)',
    border: 'rgba(185, 138, 87, 0.48)',
    bgSubtle: 'rgba(185, 138, 87, 0.16)',
    text: '#6B4526',
    rgb: '185, 138, 87',
    primaryDark: '#A9773F',
    primaryHoverDark: '#B98A57',
    textDark: '#E2C39B',
    onPrimaryDark: '#FFF6EC',
    gradient: 'linear-gradient(135deg, #C9A16B 0%, #B98A57 45%, #A9773F 100%)',
    gradientDark: 'linear-gradient(135deg, #B98A57 0%, #A9773F 55%, #8A5A33 100%)',
    appBg: '#0F1622',
    appSurface: '#18222F',
    appSidebar: '#0B111A',
    appText: '#F3EDE1',
    appMuted: '#8A94A6',
    appBorder: '#26313F',
    appOnPrimary: '#2A1D00',
    buttonBg: '#B98A57',
    glassFill: 'rgba(255, 255, 255, 0.09)',
    glassFillSoft: 'rgba(255, 255, 255, 0.06)',
    glassEdge: 'rgba(255, 255, 255, 0.14)',
    glassShadow: '0 18px 44px -20px rgba(0, 0, 0, 0.78), 0 2px 10px -4px rgba(0, 0, 0, 0.5)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.10)',
    sidebarText: '#F3EDE1',
    sidebarMuted: '#8A94A6',
  },
  elight: {
    label: 'الفاتح الأنيق',
    mode: 'light',
    primary: '#B8860B',
    primaryHover: '#96690A',
    glow: 'rgba(184, 134, 11, 0.22)',
    border: 'rgba(184, 134, 11, 0.40)',
    bgSubtle: 'rgba(184, 134, 11, 0.10)',
    text: '#8A6408',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#E6C46A',
    rgb: '184, 134, 11',
    appBg: '#F6F7F9',
    appSurface: '#FFFFFF',
    appSidebar: '#1B2330',
    appText: '#1D2430',
    appMuted: '#6C7688',
    appBorder: '#E4E8EF',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#96690A',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(16, 24, 40, 0.20), 0 2px 10px -4px rgba(16, 24, 40, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#E8EDF5',
    sidebarMuted: '#9AA7BC',
  },
  lgreen: {
    label: 'الأخضر القانوني',
    mode: 'light',
    primary: '#1F5136',
    primaryHover: '#17402A',
    glow: 'rgba(31, 81, 54, 0.20)',
    border: 'rgba(31, 81, 54, 0.38)',
    bgSubtle: 'rgba(31, 81, 54, 0.09)',
    text: '#1F5136',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#9FD8B4',
    rgb: '31, 81, 54',
    appBg: '#F3F6F1',
    appSurface: '#FFFFFF',
    appSidebar: '#16301F',
    appText: '#1B2A22',
    appMuted: '#61705F',
    appBorder: '#DEE6DC',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#1F5136',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(20, 42, 30, 0.22), 0 2px 10px -4px rgba(20, 42, 30, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#EAF1EC',
    sidebarMuted: '#9DB0A3',
  },
  cblue: {
    label: 'الأزرق المؤسسي',
    mode: 'light',
    primary: '#1B2B4B',
    primaryHover: '#142138',
    glow: 'rgba(30, 58, 95, 0.20)',
    border: 'rgba(30, 58, 95, 0.38)',
    bgSubtle: 'rgba(30, 58, 95, 0.09)',
    text: '#1B2B4B',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#9EC1E8',
    rgb: '30, 58, 95',
    appBg: '#F2F5FA',
    appSurface: '#FFFFFF',
    appSidebar: '#14243B',
    appText: '#16233A',
    appMuted: '#63708A',
    appBorder: '#DDE4EF',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#1B2B4B',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(18, 32, 56, 0.22), 0 2px 10px -4px rgba(18, 32, 56, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#E9EEF7',
    sidebarMuted: '#9BA8C0',
  },
  rburgundy: {
    label: 'البرجندي الملكي',
    mode: 'light',
    // برجندي حريري (١٢:٤٨): أغمق وأنضف، ولمعة حرير في التدرّج.
    primary: '#5C1A2B',
    primaryHover: '#75223A',
    glow: 'rgba(126, 31, 46, 0.22)',
    border: 'rgba(126, 31, 46, 0.40)',
    bgSubtle: 'rgba(126, 31, 46, 0.10)',
    text: '#5C1A2B',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#E9A9B6',
    gradient: 'linear-gradient(135deg, #7A2740 0%, #5C1A2B 55%, #451320 100%)',
    rgb: '126, 31, 46',
    appBg: '#FAF4F2',
    appSurface: '#FFFFFF',
    appSidebar: '#3B1019',
    appText: '#2A1519',
    appMuted: '#7C6166',
    appBorder: '#EDDFDC',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#5C1A2B',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(60, 20, 26, 0.22), 0 2px 10px -4px rgba(60, 20, 26, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#F6E9EA',
    sidebarMuted: '#C09AA1',
  },
};

export const THEME_ORDER: Palette[] = ['rgold', 'elight', 'lgreen', 'cblue', 'rburgundy'];

export const PALETTE_LABELS: Record<Palette, string> = THEME_ORDER.reduce(
  (acc, id) => {
    acc[id] = PALETTE_CONFIGS[id].label;
    return acc;
  },
  {} as Record<Palette, string>
);

/** Old saved values from before the five-theme set. */
export const LEGACY_PALETTE_MAP: Record<string, Palette> = {
  gold: 'rgold',
  blue: 'cblue',
  emerald: 'lgreen',
  crimson: 'rburgundy',
};

export const ORB_BACKGROUNDS_BY_PALETTE: Record<Palette, { orb1: string; orb2: string; orb3: string }> = {
  rgold: {
    orb1: 'radial-gradient(circle, rgba(212, 160, 23, 0.55) 0%, rgba(212, 160, 23, 0.14) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(126, 96, 24, 0.45) 0%, rgba(60, 48, 20, 0.12) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(243, 237, 225, 0.18) 0%, rgba(212, 160, 23, 0.10) 60%, transparent 80%)',
  },
  elight: {
    orb1: 'radial-gradient(circle, rgba(184, 134, 11, 0.35) 0%, rgba(184, 134, 11, 0.08) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(148, 163, 184, 0.30) 0%, rgba(148, 163, 184, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(226, 232, 240, 0.55) 0%, rgba(203, 213, 225, 0.10) 60%, transparent 80%)',
  },
  lgreen: {
    orb1: 'radial-gradient(circle, rgba(31, 81, 54, 0.28) 0%, rgba(31, 81, 54, 0.07) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(120, 145, 120, 0.28) 0%, rgba(120, 145, 120, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(222, 230, 220, 0.55) 0%, rgba(190, 205, 188, 0.10) 60%, transparent 80%)',
  },
  cblue: {
    orb1: 'radial-gradient(circle, rgba(30, 58, 95, 0.28) 0%, rgba(30, 58, 95, 0.07) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(125, 145, 175, 0.28) 0%, rgba(125, 145, 175, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(221, 228, 239, 0.55) 0%, rgba(190, 202, 220, 0.10) 60%, transparent 80%)',
  },
  rburgundy: {
    orb1: 'radial-gradient(circle, rgba(126, 31, 46, 0.28) 0%, rgba(126, 31, 46, 0.07) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(160, 120, 125, 0.28) 0%, rgba(160, 120, 125, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(237, 223, 220, 0.55) 0%, rgba(214, 194, 190, 0.10) 60%, transparent 80%)',
  },
};
