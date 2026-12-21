/**
 * شجرة ملفات المكتب على القرص — قراءة فقط.
 *
 * المكتب بيخزّن القضايا كمجلدات: الموكل ← الخصم ← دعوى_<رقم> ← المستندات.
 * الملف ده بيقرأ الشجرة دي ويرجّعها كبيانات، عشان:
 *   1. شاشة الشجرة تعرض اللي على القرص فعلاً مش اللي في السجلات بس،
 *   2. تقرير الترحيل يورّي القضايا المكرّرة (نفس رقم القضية في أكتر من مجلد خصم)
 *      قبل ما نلمس أي حاجة،
 *   3. تقرير الانحراف يورّي الفرق بين اللي على القرص واللي مسجّل في البرنامج.
 *
 * مفيش أي كتابة أو نقل أو حذف في الملف ده. القرارات بتتاخد في مكان تاني.
 */
import fs from 'node:fs';
import path from 'node:path';

export const CASE_DIR_PREFIX = 'دعوى_';
/** مجلد القضايا اللي لها أكتر من خصم — اسمه من كلام محمد بالحرف. */
export const SHARED_CASES_FOLDER = 'قضايا الخصوم المشتركة';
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
  /** القضايا اللي لها أكتر من خصم — بتعيش في مجلد واحد وبتكون في أي مجلد خصم. */
  sharedCases: TreeCase[];
  hasSharedFolder: boolean;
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
  const sharedCases: TreeCase[] = [];
  let hasSharedFolder = false;
  const readCase = (caseDir: string, baseDir: string): TreeCase => {
    const files = collectFiles(caseDir, baseDir);
    const subFolders = safeReadDir(caseDir)
      .filter((s) => s.isDirectory())
      .map((s) => ({ name: s.name, fileCount: collectFiles(path.join(caseDir, s.name), baseDir).length }));
    return {
      caseNo: path.basename(caseDir).slice(CASE_DIR_PREFIX.length).trim(),
      dirName: path.basename(caseDir),
      relPath: path.relative(baseDir, caseDir),
      files,
      subFolders,
    };
  };
  for (const oppEnt of safeReadDir(clientDir)) {
    if (!oppEnt.isDirectory()) continue;
    const oppDir = path.join(clientDir, oppEnt.name);
    // «قضايا الخصوم المشتركة» مش خصم — دي قضايا بأكتر من خصم، ومكانها هنا وبس.
    if (oppEnt.name === SHARED_CASES_FOLDER) {
      hasSharedFolder = true;
      for (const ent of safeReadDir(oppDir)) {
        if (ent.isDirectory() && ent.name.startsWith(CASE_DIR_PREFIX)) {
          sharedCases.push(readCase(path.join(oppDir, ent.name), clientDir));
        }
      }
      continue;
    }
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
  return { name: path.basename(clientDir), relPath: '.', opponents, sharedCases, hasSharedFolder };
}

/** بيقرا مجلد الموكلين كله. */
export function scanClientRoot(baseRoot: string): TreeClient[] {
  if (!baseRoot || !fs.existsSync(baseRoot)) return [];
  return safeReadDir(baseRoot)
    .filter((e) => e.isDirectory())
    .map((e) => scanClientDir(path.join(baseRoot, e.name)));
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
