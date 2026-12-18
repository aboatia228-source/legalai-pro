/**
 * بيانات العرض فقط: أسماء وأرقام ملفقة تُستخدم في لقطات الموقع والنسخة التجريبية.
 * مفيش أي بيانات من أرشيف المكتب هنا، وكل الأرقام غير حقيقية.
 */

const today = new Date();
const day = (offset: number) => {
  const d = new Date(today.getTime() + offset * 86400000);
  return d.toISOString().slice(0, 10);
};

export const DEMO_CLIENTS = [
  { id: 'demo-c1', name: 'محمود عبد الرحمن', phone: '01000000001', national: '29001010000001', poa: '١٢٣ / ٢٠٢٦ — توثيق أسيوط', address: 'شارع الجمهورية — أسيوط', status: 'نشط' },
  { id: 'demo-c2', name: 'سارة إبراهيم حسن', phone: '01000000002', national: '29505050000002', poa: '٤٥٦ / ٢٠٢٦ — توثيق أسيوط', address: 'حي الأربعين — أسيوط', status: 'نشط' },
  { id: 'demo-c3', name: 'شركة النيل للتجارة', phone: '01000000003', national: '', poa: '٧٨٩ / ٢٠٢٥ — توثيق القاهرة', address: 'وسط البلد — القاهرة', status: 'نشط' },
  { id: 'demo-c4', name: 'كريم فتحي السيد', phone: '01000000004', national: '28808080000004', poa: '٣٢١ / ٢٠٢٦ — توثيق منفلوط', address: 'منفلوط — أسيوط', status: 'نشط' },
];

export const DEMO_CASES = [
  { id: 'demo-k1', no: '١٢٣٤ لسنة ٢٠٢٦ مدني كلي', client: 'محمود عبد الرحمن', opp: 'ورثة علي حسن', court: 'محكمة أسيوط الابتدائية', caseType: 'صحة ونفاذ', status: 'متداولة', notes: 'ملف تجريبي للعرض فقط' },
  { id: 'demo-k2', no: '٨٧٦ لسنة ٢٠٢٦ أسرة', client: 'سارة إبراهيم حسن', opp: 'أحمد سمير', court: 'محكمة الأسرة بأسيوط', caseType: 'نفقة', status: 'متداولة', notes: 'ملف تجريبي للعرض فقط' },
  { id: 'demo-k3', no: '٥٤٣ لسنة ٢٠٢٦ تجاري', client: 'شركة النيل للتجارة', opp: 'مؤسسة الدلتا', court: 'محكمة أسيوط الاقتصادية', caseType: 'منازعة تجارية', status: 'متداولة', notes: 'ملف تجريبي للعرض فقط' },
  { id: 'demo-k4', no: '٢٢١ لسنة ٢٠٢٦ جنح', client: 'كريم فتحي السيد', opp: 'النيابة العامة', court: 'محكمة جنح أسيوط', caseType: 'جنحة مباشرة', status: 'متداولة', notes: 'ملف تجريبي للعرض فقط' },
];

export const DEMO_SESSIONS = [
  { id: 'demo-s1', date: day(1), no: '١٢٣٤ لسنة ٢٠٢٦ مدني كلي', client: 'محمود عبد الرحمن', court: 'محكمة أسيوط الابتدائية', action: 'مرافعة', caseType: 'صحة ونفاذ', status: 'قادمة' },
  { id: 'demo-s2', date: day(3), no: '٨٧٦ لسنة ٢٠٢٦ أسرة', client: 'سارة إبراهيم حسن', court: 'محكمة الأسرة بأسيوط', action: 'استكمال مرافعة', caseType: 'نفقة', status: 'قادمة' },
  { id: 'demo-s3', date: day(6), no: '٥٤٣ لسنة ٢٠٢٦ تجاري', client: 'شركة النيل للتجارة', court: 'محكمة أسيوط الاقتصادية', action: 'حجز للحكم', caseType: 'منازعة تجارية', status: 'قادمة' },
  { id: 'demo-s4', date: day(-4), no: '٢٢١ لسنة ٢٠٢٦ جنح', client: 'كريم فتحي السيد', court: 'محكمة جنح أسيوط', action: 'مرافعة', caseType: 'جنحة مباشرة', status: 'تمت' },
];

export const DEMO_EXECUTION = [
  { id: 'demo-e1', type: 'إعلان', category: 'إعلان', caseNo: '١٢٣٤ لسنة ٢٠٢٦', client: 'محمود عبد الرحمن', opponentName: 'ورثة علي حسن', authorityName: 'قلم محضرين أسيوط', notes: 'إعلان تجريبي' },
  { id: 'demo-e2', type: 'تنفيذ', category: 'تنفيذ', caseNo: '٥٤٣ لسنة ٢٠٢٦', client: 'شركة النيل للتجارة', opponentName: 'مؤسسة الدلتا', authorityName: 'إدارة التنفيذ بأسيوط', notes: 'تنفيذ تجريبي' },
  { id: 'demo-e3', type: 'خبراء', category: 'خبراء', caseNo: '٨٧٦ لسنة ٢٠٢٦', client: 'سارة إبراهيم حسن', opponentName: 'أحمد سمير', authorityName: 'مكتب خبراء وزارة العدل', notes: 'خبرة تجريبية' },
];

export const DEMO_NOTES = [
  { id: 'demo-n1', title: 'تحضير مذكرة الرد', body: 'مراجعة مستندات الدعوى وتجهيز مذكرة الرد قبل الجلسة.', caseNo: '١٢٣٤ لسنة ٢٠٢٦' },
  { id: 'demo-n2', title: 'مستندات ناقصة', body: 'طلب صورة رسمية من عقد الملكية من الشهر العقاري.', caseNo: '٥٤٣ لسنة ٢٠٢٦' },
  { id: 'demo-n3', title: 'متابعة إعلان', body: 'الاتصال بقلم المحضرين لمتابعة تسليم الإعلان.', caseNo: '٢٢١ لسنة ٢٠٢٦' },
];

export const DEMO_FINANCE = [
  { id: 'demo-f1', type: 'income', amount: 15000, client: 'محمود عبد الرحمن', description: 'دفعة أتعاب أولى', date: day(-8) },
  { id: 'demo-f2', type: 'expense', amount: 1200, client: '', description: 'رسوم إعلان ودمغة', date: day(-6) },
  { id: 'demo-f3', type: 'income', amount: 7500, client: 'شركة النيل للتجارة', description: 'دفعة أتعاب', date: day(-2) },
];
