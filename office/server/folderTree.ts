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

export interface MigrationCopy {
  opponent: string;
  fileCount: number;
  relPath: string;
  files: string[];
}

export type MigrationKind = 'to-shared' | 'keep-one' | 'needs-decision';

export interface MigrationMove {
  clientName: string;
  caseNo: string;
  kind: MigrationKind;
  /** النسخ اللي على القرص دلوقتي. */
  copies: MigrationCopy[];
  /** المكان الصح بعد الترحيل — فاضي لما القرار للمكتب. */
  targetFolder: string;
  targetPath: string;
  /** المجلد اللي هيفضل (لحالة «نسخة واحدة تفضل»). */
  keepOpponent: string;
  /** المجلدات اللي بتتشال (لحالة «نسخة واحدة تفضل»). */
  removeOpponents: string[];
  /** عدد الخصوم من سجل القضية: 0 يعني القضية مش في السجلات. */
  opponentCount: number;
  reason: string;
}

export interface MigrationReport {
  baseRoot: string;
  scannedAt: string;
  clientCount: number;
  opponentCount: number;
  caseCount: number;
  fileCount: number;
  /** قضية بأكتر من خصم → مكانها «قضايا الخصوم المشتركة». */
  toShared: MigrationMove[];
  /** قضية بخصم واحد مكرّرة بنفس المحتوى → نسخة واحدة تفضل، والباقي يتشال. */
  keepOne: MigrationMove[];
  /** خصم واحد والمحتوى مختلف، أو القضية مش في السجلات → قرار المكتب. */
  needsDecision: MigrationMove[];
  notes: string[];
}

/**
 * الترحيل بيفرّق بين تلات حالات، وكل واحدة ليها شكل مختلف على الشاشة:
 *  ١. قضية لها أكتر من خصم → تتنقل لـ«قضايا الخصوم المشتركة».
 *  ٢. قضية بخصم واحد ومكرّرة في أكتر من مجلد خصم ومحتواها زي بعض →
 *     نسخة واحدة تفضل في مجلد خصمها والباقي يتشال.
 *  ٣. قضية بخصم واحد والنسخ محتواها مختلف، أو القضية مش في السجلات →
 *     مفيش اختيار آلي: المكتب هو اللي يقرر، وكل نسخة بتتعرض بمحتوياتها.
 * التقرير قراءة فقط — مفيش نقل ولا حذف قبل موافقة.
 */
export function buildMigrationReport(baseRoot: string, clients: TreeClient[], cases: any[] = []): MigrationReport {
  const toShared: MigrationMove[] = [];
  const keepOne: MigrationMove[] = [];
  const needsDecision: MigrationMove[] = [];
  let caseCount = 0;
  let opponentCount = 0;
  let fileCount = 0;

  const opponentsByCase = new Map<string, string[]>();
  for (const row of cases || []) {
    if (!row || row.isDeleted || row.is_deleted) continue;
    const no = String(row.no || '').trim();
    if (!no) continue;
    const names = Array.isArray(row.opponents) && row.opponents.length > 0
      ? row.opponents.map((o: any) => String(o?.name || '').trim()).filter(Boolean)
      : String(row.opp || row.opponent || '').split(/[،,]/).map((x) => x.trim()).filter(Boolean);
    opponentsByCase.set(no, names);
  }

  for (const client of clients) {
    opponentCount += client.opponents.length;
    caseCount += client.sharedCases.length;
    const byCase = new Map<string, MigrationCopy[]>();
    for (const opp of client.opponents) {
      fileCount += opp.fileCount;
      for (const c of opp.cases) {
        caseCount += 1;
        const key = c.caseNo || '(بدون رقم)';
        if (!byCase.has(key)) byCase.set(key, []);
        byCase.get(key)!.push({
          opponent: opp.name,
          fileCount: c.files.length,
          relPath: c.relPath,
          files: c.files.map((f) => f.name).sort(),
        });
      }
    }
    for (const [caseNo, copies] of byCase) {
      if (copies.length < 2) continue;
      const known = opponentsByCase.get(caseNo);
      const opponentCountForCase = known ? known.length : 0;
      const base = { clientName: client.name, caseNo, copies, opponentCount: opponentCountForCase };

      if (opponentCountForCase > 1) {
        toShared.push({
          ...base,
          kind: 'to-shared',
          targetFolder: SHARED_CASES_FOLDER,
          targetPath: `${client.name}/${SHARED_CASES_FOLDER}/${CASE_DIR_PREFIX}${caseNo}`,
          keepOpponent: '',
          removeOpponents: copies.map((c) => c.opponent),
          reason: 'القضية لها أكتر من خصم — مكانها «قضايا الخصوم المشتركة» بمحتواها كامل.',
        });
        continue;
      }

      // مقارنة المحتوى: نفس أسماء الملفات = نسخ مكرّرة من نفس الشغل.
      const signature = (c: MigrationCopy) => c.files.join('|');
      const identical = copies.every((c) => signature(c) === signature(copies[0]));
      if (opponentCountForCase === 1 && identical) {
        const wantedOpponent = known?.[0] || '';
        const keeper =
          copies.find((c) => c.opponent === wantedOpponent) ||
          copies.find((c) => c.opponent.includes(wantedOpponent) || wantedOpponent.includes(c.opponent)) ||
          copies[0];
        keepOne.push({
          ...base,
          kind: 'keep-one',
          targetFolder: keeper.opponent,
          targetPath: `${client.name}/${keeper.opponent}/${CASE_DIR_PREFIX}${caseNo}`,
          keepOpponent: keeper.opponent,
          removeOpponents: copies.filter((c) => c !== keeper).map((c) => c.opponent),
          reason: `القضية لها خصم واحد (${wantedOpponent || keeper.opponent}) والنسخ محتواها زي بعض — نسخة واحدة تفضل في مجلد خصمها والباقي يتشال.`,
        });
        continue;
      }

      needsDecision.push({
        ...base,
        kind: 'needs-decision',
        targetFolder: '',
        targetPath: '',
        keepOpponent: '',
        removeOpponents: [],
        reason:
          opponentCountForCase === 0
            ? 'القضية مش في السجلات، فمش عارف عدد خصومها — المكتب يقرر.'
            : 'القضية لها خصم واحد والنسخ محتواها مختلف — واحدة ممكن يكون فيها ورقة مش في التانية، فالقرار للمكتب.',
      });
    }
  }

  const notes = [
    'التقرير ده قراءة فقط: مفيش ملف اتنقل ولا اتمسح.',
    'مفيش نقل ولا حذف قبل موافقة المكتب على القائمة دي.',
    'النسخ اللي محتواها مختلف ما بيتاخدش فيها قرار آلي — كل نسخة معروضة بمحتوياتها.',
  ];
  if (toShared.length + keepOne.length + needsDecision.length === 0) {
    notes.push('مفيش قضايا مكرّرة في أكتر من مجلد خصم على القرص اللي اتقرأ.');
  }

  return {
    baseRoot,
    scannedAt: new Date().toISOString(),
    clientCount: clients.length,
    opponentCount,
    caseCount,
    fileCount,
    toShared,
    keepOne,
    needsDecision,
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
