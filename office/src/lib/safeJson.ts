/**
 * تحويل JSON آمن للعرض: بيتجاهل المراجع الدائرية، ويقف عند عمق محدود،
 * ويقصّ الطول. الهدف: أي سجل جاي من المزامنة ما يكسرش الشاشة أو يرمي
 * «Maximum call stack size exceeded» وقت العرض.
 */
export function safeJsonStringify(
  value: unknown,
  options?: { maxDepth?: number; maxLength?: number; indent?: number }
): string {
  const maxDepth = options?.maxDepth ?? 5;
  const maxLength = options?.maxLength ?? 4000;
  const indent = options?.indent ?? 2;
  const seen = new WeakSet<object>();
  const stack: any[] = [];
  let text = '';
  try {
    text = JSON.stringify(
      value,
      function (this: any, _key, val) {
        if (val && typeof val === 'object') {
          if (seen.has(val as object)) return '[دائري]';
          seen.add(val as object);
          while (stack.length > 0 && stack[stack.length - 1] !== this) stack.pop();
          stack.push(val);
          if (stack.length > maxDepth) {
            stack.pop();
            return '[أعمق]';
          }
        }
        return val;
      },
      indent
    );
  } catch {
    return '(تعذر عرض محتوى السجل)';
  }
  if (!text) return '(فارغ)';
  return text.length > maxLength ? `${text.slice(0, maxLength)}\n… (مختصر)` : text;
}
