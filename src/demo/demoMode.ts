/**
 * وضع العرض: يفتح التطبيق ببيانات تجريبية من غير ربط بالمكتب.
 * بيتفعّل بـ VITE_DEMO_MODE=1 وقت البناء أو ?demo=1 في العنوان،
 * وبيستخدم في لقطات الموقع والنسخة التجريبية بس.
 */

import { DEMO_CLIENTS, DEMO_CASES, DEMO_SESSIONS, DEMO_EXECUTION, DEMO_NOTES, DEMO_FINANCE } from './demoData';

export function isDemoMode(): boolean {
  try {
    const env = (import.meta as any).env?.VITE_DEMO_MODE;
    if (env === '1' || env === 'true') return true;
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1') {
      window.localStorage.setItem('legalai_demo_mode', '1');
      return true;
    }
    return window.localStorage.getItem('legalai_demo_mode') === '1';
  } catch {
    return false;
  }
}

export function demoProfile() {
  return {
    uid: 'demo-user',
    email: 'demo@office.example',
    displayName: 'مدير المكتب',
    role: 'general_manager' as const,
    branchId: 'main',
  };
}

/** يزرع بيانات العرض مرة واحدة، وبيسيب أي بيانات موجودة زي ما هي. */
export function seedDemoData(): void {
  try {
    const write = (key: string, value: unknown) => {
      if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, JSON.stringify(value));
    };
    write('pro_clients', DEMO_CLIENTS);
    write('pro_cases', DEMO_CASES);
    write('pro_sessions', DEMO_SESSIONS);
    write('pro_execution', DEMO_EXECUTION);
    write('pro_notes', DEMO_NOTES);
    write('pro_finance_transactions', DEMO_FINANCE);
    window.localStorage.setItem('app_lawyer_profile', JSON.stringify({ name: 'مكتب المحامي', title: 'محامٍ بالنقض', union: '١٢٣٤٥', national: '', phone: '01000000000', address: 'أسيوط' }));
  } catch {
    /* وضع العرض أفضل جهد */
  }
}
