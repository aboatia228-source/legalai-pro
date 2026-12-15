/**
 * يبني نسخة المكتبة اللي بتتدمج جوه التطبيق (موبايل وكمبيوتر).
 *
 * المدخل: src/lib/judicial/data/assistant-corpus.json.gz (الكوربس الكامل).
 * المخرج: public/data/library-corpus.json.gz — كل المستندات اللي مش مواد قانون،
 * عشان المكتبة تفتح وتتّبحث من غير أي شبكة.
 *
 * مفيش أي توليد أو تعديل للنصوص: نفس المستندات بنفس الفروع والأنواع.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src/lib/judicial/data/assistant-corpus.json.gz');
const OUT = path.join(ROOT, 'public/data/library-corpus.json.gz');

const corpus = JSON.parse(zlib.gunzipSync(fs.readFileSync(SRC)).toString('utf8'));
const documents = (corpus.documents || []).filter((doc) => doc.kind !== 'article');
const payload = {
  v: 1,
  builtAt: corpus.builtAt,
  source: corpus.source,
  counts: documents.reduce((acc, doc) => {
    const key = `${doc.kind}|${doc.branch}`;
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  documents,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 9 }));
console.log(`library corpus: ${documents.length} documents -> ${OUT} (${fs.statSync(OUT).size} bytes)`);
