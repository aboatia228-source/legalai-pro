'use strict';

const form = document.getElementById('setup');
const status = document.getElementById('status');
const submit = form.querySelector('button[type=submit]');
const announce = text => { status.textContent = text; status.hidden = false; };
const reasons = {
  OFFICE_NAME_REQUIRED: 'اكتب اسم المكتب عشان تكمّل الإعداد.',
  FOREIGN_STORE: 'فيه ملفات مكتب على الجهاز من غير إعداد للتنصيب ده. البرنامج ما فتحهاش وما غيّرش فيها، عشان ما يفتحش مكتب مش بتاعه.',
  NO_FREE_PORT: 'مفيش منفذ فاضي على الجهاز. اقفل أي نسخة تانية من البرنامج وجرّب تاني.',
  SETUP_ALREADY_DONE: 'المكتب ده متسجّل بالفعل على الجهاز. اقفل البرنامج وافتحه تاني.',
};

document.getElementById('cancel').addEventListener('click', () => {
  form.reset();
  announce('إعداد المكتب ما اكتملش. مفيش مكتب اتفتح. تقدر تبدأ الإعداد من جديد.');
  document.getElementById('office-name').focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v).trim()]));
  if (!fields.officeName) {
    announce('اكتب اسم المكتب عشان تكمّل الإعداد.');
    document.getElementById('office-name').focus();
    return;
  }
  const api = window.__TAURI_INTERNALS__;
  if (!api?.invoke) {
    announce('ده عرض لشاشة الإعداد. لسه ما اتفتحش أي مكتب.');
    return;
  }
  submit.disabled = true;
  try {
    await api.invoke('finish_distribution_setup', { fields });
  } catch (error) {
    const raw = String((error && (error.code || error.message || error)) || '');
    const code = raw.replace(/^.*:\s*/, '').trim();
    announce(reasons[code] || 'الإعداد ما اتحفظش، والمكتب ما اتفتحش. جرّب تاني.');
  } finally { submit.disabled = false; }
});
