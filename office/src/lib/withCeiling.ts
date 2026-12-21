/**
 * سقف لأي عملية مستنية: لو ما خلصتش في الوقت المحدد، الشاشة بتفك بخطأ مسمّى
 * بدل ما تفضل معلقة. العملية نفسها بتكمل في مكانها — إحنا بس بنحرر الواجهة.
 */
export function withCeiling<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} لسه شغالة بعد ${Math.round(ms / 1000)} ثانية — الشاشة اتفكت والسجل سليم. استنى شوية وجرب تاني.`)),
      ms,
    );
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}
