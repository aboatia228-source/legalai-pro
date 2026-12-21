import React from 'react';
import { readOfficeCache } from '../renderer/core/officeCache';

const PENDING_ROWS_KEY = 'legalai_pending_rows';

/**
 * الصفوف اللي الجهاز بعتها للمكتب ولسه مستنية قرار المدير. المزامنة بتسجّل
 * المعرّفات دي في التخزين المحلي عشان السحب ما يغطيهاش؛ الهوك ده بيقراها
 * عشان الشاشة تقول للمحامي «في انتظار الاعتماد» بدل ما يفتكر إنه حفظ.
 * القراءة من نفس المفتاح اللي المحرك بيكتبه — مفيش قايمة تانية.
 */
export function usePendingApprovalRows(): Set<string> {
  const [ids, setIds] = React.useState<Set<string>>(() => readIds());

  React.useEffect(() => {
    const refresh = () => setIds(readIds());
    refresh();
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  return ids;
}

function readIds(): Set<string> {
  try {
    const raw = readOfficeCache(PENDING_ROWS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}
