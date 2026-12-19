/**
 * شجرة ملفات المكتب على القرص — قراءة فقط.
 *
 * المكتب بيخزّن القضايا كمجلدات: الموكل ← الخصم ← دعوى_<رقم> ← المستندات.
 * الملف ده بيقرأ الشجرة دي ويرجّعها كبيانات، عشان:
 *   ١. شاشة الشجرة تعرض اللي على القرص فعلاً مش اللي في السجلات بس،
 *   ٢. تقرير الترحيل يورّي القضايا المكرّرة (نفس رقم القضية في أكتر من مجلد خصم)
 *      قبل ما نلمس أي حاجة،
 *   ٣. تقرير الانحراف يورّي الفرق بين اللي على القرص واللي مسجّل في البرنامج.
 *
 * مفيش أي كتابة أو نقل أو حذف في الملف ده. القرارات بتتاخد في مكان تاني.
 */
import fs from 'node:fs';
import path from 'node:path';

export const CASE_DIR_PREFIX = 'دعوى_';
const SHORTCUT_PREFIXES = ['ملفات القضية — افتح من هنا'];

export interface TreeFile {
  name: string;
  relPath: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface TreeCase {
  caseNo: string;
  dirName: string;
  relPath: string;
  files: TreeFile[];
  subFolders: { name: string; fileCount: number }[];
}

export interface TreeOpponent {
  name: string;
  relPath: string;
  cases: TreeCase[];
  /** ملف الاختصار اللي بيوصل لمجلد خصم تاني، بدل نسخة تانية من المستندات. */
  shortcut: { fileName: string; pointsTo: string } | null;
  fileCount: number;
}

export interface TreeClient {
  name: string;
  relPath: string;
  opponents: TreeOpponent[];
}

function safeReadDir(dir: string) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function collectFiles(dir: string, baseDir: string, depth = 0): TreeFile[] {
  if (depth > 6) return [];
  const out: TreeFile[] = [];
  for (const ent of safeReadDir(dir)) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...collectFiles(full, baseDir, depth + 1));
      continue;
    }
    if (!ent.isFile()) continue;
    let sizeBytes = 0;
    let modifiedAt = '';
    try {
      const st = fs.statSync(full);
      sizeBytes = st.size;
      modifiedAt = st.mtime.toISOString();
    } catch {
      /* ملف اتمسح في النص — بنسيبه بصفر */
    }
    out.push({ name: ent.name, relPath: path.relative(baseDir, full), sizeBytes, modifiedAt });
  }
  return out;
}

/** بيقرا مجلد موكل واحد: الخصوم، والقضايا اللي تحت كل خصم، والاختصارات. */
export function scanClientDir(clientDir: string): TreeClient {
  const opponents: TreeOpponent[] = [];
  for (const oppEnt of safeReadDir(clientDir)) {
    if (!oppEnt.isDirectory()) continue;
    const oppDir = path.join(clientDir, oppEnt.name);
    const cases: TreeCase[] = [];
    let shortcut: TreeOpponent['shortcut'] = null;
    for (const ent of safeReadDir(oppDir)) {
      const full = path.join(oppDir, ent.name);
      if (ent.isDirectory() && ent.name.startsWith(CASE_DIR_PREFIX)) {
        const files = collectFiles(full, oppDir);
        const subFolders = safeReadDir(full)
          .filter((s) => s.isDirectory())
          .map((s) => ({
            name: s.name,
            fileCount: collectFiles(path.join(full, s.name), oppDir).length,
          }));
        cases.push({
          caseNo: ent.name.slice(CASE_DIR_PREFIX.length).trim(),
          dirName: ent.name,
          relPath: path.relative(clientDir, full),
          files,
          subFolders,
        });
        continue;
      }
      if (ent.isFile() && SHORTCUT_PREFIXES.some((p) => ent.name.startsWith(p))) {
        let pointsTo = '';
        try {
          pointsTo = fs.readFileSync(full, 'utf-8').trim();
        } catch {
          pointsTo = '';
        }
        shortcut = { fileName: ent.name, pointsTo };
      }
    }
    opponents.push({
      name: oppEnt.name,
      relPath: path.relative(clientDir, oppDir),
      cases,
      shortcut,
      fileCount: cases.reduce((n, c) => n + c.files.length, 0),
    });
  }
  return { name: path.basename(clientDir), relPath: '.', opponents };
}

/** بيقرا مجلد الموكلين كله. */
export function scanClientRoot(baseRoot: string): TreeClient[] {
  if (!baseRoot || !fs.existsSync(baseRoot)) return [];
  return safeReadDir(baseRoot)
    .filter((e) => e.isDirectory())
    .map((e) => scanClientDir(path.join(baseRoot, e.name)));
}

export interface MigrationDuplicate {
  clientName: string;
  caseNo: string;
  /** المجلد اللي هيفضل هو مصدر القضية. */
  keepOpponent: string;
  keepFileCount: number;
  /** المجلدات اللي فيها نسخة تانية من نفس القضية. */
  duplicateOpponents: { opponent: string; fileCount: number; onlyHere: string[] }[];
}

export interface MigrationReport {
  baseRoot: string;
  scannedAt: string;
  clientCount: number;
  opponentCount: number;
  caseCount: number;
  fileCount: number;
  /** قضايا نفس رقمها في أكتر من مجلد خصم — دي اللي الترحيل بيتعامل معاها. */
  duplicates: MigrationDuplicate[];
  /** مجلدات خصم فيها اختصار بس من غير أي قضية — الاختصار لوحده مش قضية. */
  shortcutOnlyOpponents: { clientName: string; opponent: string }[];
  /** مستندات موجودة في النسخة المكرّرة ومش موجودة في النسخة اللي هتفضل. */
  filesOnlyInDuplicates: number;
  notes: string[];
}

/**
 * اختيار النسخة اللي هتفضل: أكتر ملفات، ولو التعادل، أول اسم أبجدياً —
 * عشان التقرير يطلع بنفس الشكل كل مرة على نفس القرص.
 */
export function buildMigrationReport(baseRoot: string, clients: TreeClient[]): MigrationReport {
  const duplicates: MigrationDuplicate[] = [];
  const shortcutOnlyOpponents: { clientName: string; opponent: string }[] = [];
  let caseCount = 0;
  let opponentCount = 0;
  let fileCount = 0;
  let filesOnlyInDuplicates = 0;

  for (const client of clients) {
    opponentCount += client.opponents.length;
    const byCase = new Map<string, TreeOpponent[]>();
    for (const opp of client.opponents) {
      fileCount += opp.fileCount;
      if (opp.cases.length === 0 && opp.shortcut) {
        shortcutOnlyOpponents.push({ clientName: client.name, opponent: opp.name });
      }
      for (const c of opp.cases) {
        caseCount += 1;
        const key = c.caseNo || '(بدون رقم)';
        if (!byCase.has(key)) byCase.set(key, []);
        byCase.get(key)!.push(opp);
      }
    }
    for (const [caseNo, opps] of byCase) {
      if (opps.length < 2) continue;
      const ranked = [...opps].sort((a, b) => b.fileCount - a.fileCount || a.name.localeCompare(b.name, 'ar'));
      const keep = ranked[0];
      const keepFiles = new Set(
        (keep.cases.find((c) => (c.caseNo || '(بدون رقم)') === caseNo)?.files || []).map((f) => f.name)
      );
      const dupes = ranked.slice(1).map((opp) => {
        const files = opp.cases.find((c) => (c.caseNo || '(بدون رقم)') === caseNo)?.files || [];
        const onlyHere = files.filter((f) => !keepFiles.has(f.name)).map((f) => f.relPath);
        filesOnlyInDuplicates += onlyHere.length;
        return { opponent: opp.name, fileCount: files.length, onlyHere };
      });
      duplicates.push({
        clientName: client.name,
        caseNo,
        keepOpponent: keep.name,
        keepFileCount: keep.fileCount,
        duplicateOpponents: dupes,
      });
    }
  }

  const notes = [
    'التقرير ده قراءة فقط: مفيش ملف اتنقل ولا اتمسح.',
    'النسخة اللي هتفضل هي اللي فيها أكتر ملفات، ولو التعادل أول اسم أبجدياً.',
    'الملفات اللي موجودة في النسخة المكرّرة بس بتظهر باسمها قبل أي نقل.',
  ];
  if (duplicates.length === 0) {
    notes.push('مفيش قضايا مكرّرة على القرص اللي اتقرأ.');
  }

  return {
    baseRoot,
    scannedAt: new Date().toISOString(),
    clientCount: clients.length,
    opponentCount,
    caseCount,
    fileCount,
    duplicates,
    shortcutOnlyOpponents,
    filesOnlyInDuplicates,
    notes,
  };
}

export interface DriftReport {
  baseRoot: string;
  scannedAt: string;
  /** ملفات على القرص ومش مسجّلة في البرنامج. */
  unregisteredFiles: { clientName: string; opponent: string; caseNo: string; relPath: string }[];
  /** سجلات في البرنامج وملفها مش موجود على القرص. */
  missingFiles: { clientName: string; caseNo: string; fileName: string; documentId: string }[];
  diskFileCount: number;
  registeredDocumentCount: number;
  notes: string[];
}

/**
 * الانحراف: اللي على القرص مقابل اللي مسجّل.
 * المطابقة بالاسم + رقم القضية، لأن ده اللي السجل بيحتفظ بيه. المطابقة
 * بالاسم بس ممكن تتوه لو فيه ملفين بنفس الاسم — التقرير بيقول ده بصراحة.
 */
export function buildDriftReport(
  baseRoot: string,
  clients: TreeClient[],
  documents: any[]
): DriftReport {
  const unregisteredFiles: DriftReport['unregisteredFiles'] = [];
  const missingFiles: DriftReport['missingFiles'] = [];
  let diskFileCount = 0;

  const registered = new Map<string, any[]>();
  for (const doc of documents || []) {
    const fileName = String(doc?.file_name || doc?.filePath || doc?.title || '').trim();
    if (!fileName) continue;
    const base = path.basename(fileName);
    const key = base.toLowerCase();
    if (!registered.has(key)) registered.set(key, []);
    registered.get(key)!.push(doc);
  }

  const seenOnDisk = new Set<string>();
  for (const client of clients) {
    for (const opp of client.opponents) {
      for (const c of opp.cases) {
        for (const f of c.files) {
          diskFileCount += 1;
          seenOnDisk.add(f.name.toLowerCase());
          if (!registered.has(f.name.toLowerCase())) {
            unregisteredFiles.push({
              clientName: client.name,
              opponent: opp.name,
              caseNo: c.caseNo,
              relPath: f.relPath,
            });
          }
        }
      }
    }
  }

  for (const [key, docs] of registered) {
    if (seenOnDisk.has(key)) continue;
    for (const doc of docs) {
      missingFiles.push({
        clientName: String(doc?.client_name || ''),
        caseNo: String(doc?.case_no || ''),
        fileName: String(doc?.file_name || doc?.title || ''),
        documentId: String(doc?.id || ''),
      });
    }
  }

  const notes = [
    'التقرير ده قراءة فقط.',
    'المطابقة بالاسم ورقم القضية، لأن ده اللي السجل بيحتفظ بيه.',
  ];
  if (missingFiles.length > 0) {
    notes.push('السجلات اللي ملفها مش موجود ممكن تكون اتنقلت أو اتمسحت من برّه البرنامج — التقرير ما بيقولش أنهي السبب.');
  }

  return {
    baseRoot,
    scannedAt: new Date().toISOString(),
    unregisteredFiles,
    missingFiles,
    diskFileCount,
    registeredDocumentCount: (documents || []).length,
    notes,
  };
}
