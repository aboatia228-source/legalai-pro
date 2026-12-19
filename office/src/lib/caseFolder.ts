/**
 * مجلد القضية من سجلها — مش بالبحث على القرص.
 *
 * المسار بيتخزن على القضية نفسها، ولو مش موجود بيتحسب من شكل الشجرة:
 * خصم واحد → مجلد الخصم، أكتر من خصم → «قضايا الخصوم المشتركة».
 * ولو المجلد مش موجود على القرص، السيرفر بيقول كده، والنداء ده بيعرض
 * إعادة إنشائه بدل ما يفتح مكان غلط أو يفضل ساكت.
 */
export interface CaseFolderResult {
  ok: boolean;
  exists: boolean;
  recreated: boolean;
  folderPath: string;
  folderKind: 'shared' | 'opponent' | '';
  message: string;
  canRecreate: boolean;
}

export async function resolveCaseFolder(
  target: { id?: string; no?: string; client?: string },
  options: { recreate?: boolean; baseRoot?: string } = {}
): Promise<CaseFolderResult> {
  const empty: CaseFolderResult = {
    ok: false,
    exists: false,
    recreated: false,
    folderPath: '',
    folderKind: '',
    message: 'مش قادر أحدد مجلد القضية.',
    canRecreate: false,
  };
  try {
    const res = await fetch('/api/cases/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: target.id || '',
        caseNo: target.no || '',
        clientName: target.client || '',
        recreate: options.recreate === true,
        baseRoot: options.baseRoot || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) {
      return { ...empty, message: String(data?.message || 'مجلد القضية مش موجود في السجلات.') };
    }
    return {
      ok: true,
      exists: data?.exists === true,
      recreated: data?.recreated === true,
      folderPath: String(data?.folderPath || ''),
      folderKind: data?.folderKind === 'shared' ? 'shared' : data?.folderKind === 'opponent' ? 'opponent' : '',
      message: String(data?.message || ''),
      canRecreate: data?.canRecreate === true,
    };
  } catch (err: any) {
    return { ...empty, message: String(err?.message || 'مش قادر أوصل لسجل القضية.') };
  }
}
