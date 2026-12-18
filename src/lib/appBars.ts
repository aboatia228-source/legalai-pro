/**
 * ألوان شريط الحالة وشريط التنقل في أندرويد.
 *
 * الواجهة هي اللي عارفة اللوحة اللونية والثيم، فبنحسب اللون هنا من الـCSS variables
 * ونبعته للمكوّن الأصلي (AppBarsPlugin) — عشان الشريطين يتغيروا مع أي لوحة يختارها
 * المستخدم، وأيقونات النظام تتقلب غامق/فاتح حسب سطوع اللون.
 */
import { isNativeShell } from './hubEndpoint';

type Rgb = { r: number; g: number; b: number };

function parseColor(value: string): Rgb | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    };
  }
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  return null;
}

function toHex({ r, g, b }: Rgb): string {
  const part = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** يمزج لونين: weight = نسبة اللون الأول. */
function mix(a: Rgb, b: Rgb, weight: number): Rgb {
  const w = Math.max(0, Math.min(1, weight));
  return { r: a.r * w + b.r * (1 - w), g: a.g * w + b.g * (1 - w), b: a.b * w + b.b * (1 - w) };
}

function luminance({ r, g, b }: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * يظبط ألوان الشرائط على اللوحة الحالية: الشريط العلوي والسفلي في الواجهة
 * (مقاس الويب والديسكتوب والتليفون)، وشريط الحالة وشريط التنقل في أندرويد.
 *
 * لون النص على الشريط بيتحدد من سطوع اللون نفسه مش من الوضع فاتح/غامق — عشان
 * اللوحة الزرقا أو البرجندي (ألوان غامقة) تاخد نص فاتح، واللوحة الذهبية تاخد نص غامق.
 */
export function applyNativeAppBars(themeMode: string): void {
  let bar = { r: 245, g: 158, b: 11 };
  try {
    const styles = getComputedStyle(document.documentElement);
    const accent = parseColor(styles.getPropertyValue('--accent-primary')) || bar;
    // نفس قاعدة شريط التطبيق: في الوضع الغامق درجة أغمق من الأكسنت.
    bar = themeMode === 'dark' ? mix(accent, { r: 11, g: 18, b: 32 }, 0.62) : accent;

    const lightIcons = luminance(bar) < 0.5;
    const root = document.documentElement;
    root.style.setProperty('--appbar-bg', toHex(bar));
    root.style.setProperty('--appbar-fg', lightIcons ? '#f8fafc' : '#0f172a');
    root.style.setProperty('--appbar-fg-dim', lightIcons ? 'rgba(248, 250, 252, 0.72)' : 'rgba(15, 23, 42, 0.62)');
    root.style.setProperty('--appbar-line', lightIcons ? 'rgba(248, 250, 252, 0.18)' : 'rgba(15, 23, 42, 0.18)');

    if (isNativeShell()) {
      const plugin = (window as any).Capacitor?.Plugins?.AppBars;
      plugin?.setBars?.({
        statusColor: toHex(bar),
        navColor: toHex(bar),
        lightIcons,
      });
    }
  } catch {
    /* الأندرويد غير متاح: الشريط بيفضل على لونه الافتراضي */
  }
}
