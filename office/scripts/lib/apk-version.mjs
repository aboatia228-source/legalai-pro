/**
 * قراءة versionCode وversionName من جوه ملف APK نفسه.
 *
 * الطريق: فك الـzip (بدون أي مكتبة خارجية) → استخراج AndroidManifest.xml
 * (وهو بصيغة AXML الثنائية مش نص) → قراءة الـstring pool والـresource map →
 * أول START_TAG (وهو <manifest>) → السمة اللي resource id بتاعها 0x0101021b
 * هي versionCode، و0x0101021c هي versionName.
 *
 * الغرض: القيمة بتتقرا من الأصل المنشور نفسه، مش من اسم التاج ولا اسم الأصل.
 */
import zlib from 'node:zlib';

const AXML_MANIFEST = 'AndroidManifest.xml';
const RES_VERSION_CODE = 0x0101021b;
const RES_VERSION_NAME = 0x0101021c;

const readU16 = (b, o) => b.readUInt16LE(o);
const readU32 = (b, o) => b.readUInt32LE(o);

/** إيجاد نهاية الدليل المركزي (EOCD) ثم قراءة مدخلات الـzip. */
const readZipEntries = (buf) => {
  const maxBack = Math.min(buf.length, 0xffff + 22);
  let eocd = -1;
  for (let i = buf.length - 22; i >= buf.length - maxBack; i -= 1) {
    if (i < 0) break;
    if (readU32(buf, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('مش لاقي نهاية دليل الـzip (EOCD) في الـAPK');
  const count = readU16(buf, eocd + 10);
  const cdOffset = readU32(buf, eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i += 1) {
    if (readU32(buf, p) !== 0x02014b50) throw new Error(`دليل مركزي بايظ عند المدخل ${i}`);
    const method = readU16(buf, p + 10);
    const compressedSize = readU32(buf, p + 20);
    const uncompressedSize = readU32(buf, p + 24);
    const nameLen = readU16(buf, p + 28);
    const extraLen = readU16(buf, p + 30);
    const commentLen = readU16(buf, p + 32);
    const localOffset = readU32(buf, p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
};

const readEntryData = (buf, entry) => {
  const p = entry.localOffset;
  if (readU32(buf, p) !== 0x04034b50) throw new Error(`local header بايظ لـ${entry.name}`);
  const nameLen = readU16(buf, p + 26);
  const extraLen = readU16(buf, p + 28);
  const start = p + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) return zlib.inflateRawSync(raw);
  throw new Error(`طريقة ضغط مش مدعومة (${entry.method}) في ${entry.name}`);
};

/** قراءة الـstring pool من AXML. */
const readStringPool = (buf, offset) => {
  const headerSize = readU16(buf, offset + 2);
  const stringCount = readU32(buf, offset + 8);
  const flags = readU32(buf, offset + 16);
  const stringsStart = readU32(buf, offset + 20);
  const isUtf8 = (flags & 0x100) !== 0;
  const offsets = [];
  for (let i = 0; i < stringCount; i += 1) offsets.push(readU32(buf, offset + headerSize + i * 4));
  const base = offset + stringsStart;
  const strings = offsets.map((rel) => {
    let p = base + rel;
    if (isUtf8) {
      // طول الحروف ثم طول البايتات، كل واحد بايت أو بايتين
      let n = buf[p];
      p += (n & 0x80) ? 2 : 1;
      let len = buf[p];
      if (len & 0x80) { len = ((len & 0x7f) << 8) | buf[p + 1]; p += 2; } else p += 1;
      return buf.toString('utf8', p, p + len);
    }
    let len = readU16(buf, p);
    p += 2;
    if (len & 0x8000) { len = ((len & 0x7fff) << 16) | readU16(buf, p); p += 2; }
    return buf.toString('utf16le', p, p + len * 2);
  });
  return { strings, headerSize, end: offset + readU32(buf, offset + 4) };
};

/**
 * قراءة versionCode/versionName من بايتات AndroidManifest.xml (AXML).
 */
export const parseManifestVersion = (axml) => {
  if (readU16(axml, 0) !== 0x0003) throw new Error('الملف مش AXML (نوع الـchunk الأول مش 0x0003)');
  const totalSize = readU32(axml, 4);
  let p = readU16(axml, 2);
  let strings = null;
  let resourceMap = null;
  let result = null;
  while (p < totalSize && p + 8 <= axml.length) {
    const type = readU16(axml, p);
    const headerSize = readU16(axml, p + 2);
    const size = readU32(axml, p + 4);
    if (size <= 0) break;
    if (type === 0x0001) strings = readStringPool(axml, p);
    else if (type === 0x0180) {
      const count = (size - headerSize) / 4;
      resourceMap = [];
      for (let i = 0; i < count; i += 1) resourceMap.push(readU32(axml, p + headerSize + i * 4));
    } else if (type === 0x0102 && strings && !result) {
      // START_TAG: أول واحد في المانيفست هو <manifest>
      const ext = p + headerSize;
      const nameIndex = readU32(axml, ext + 4);
      const attrStart = readU16(axml, ext + 8);
      const attrSize = readU16(axml, ext + 10);
      const attrCount = readU16(axml, ext + 12);
      const tagName = strings.strings[nameIndex] || '';
      if (tagName === 'manifest') {
        let versionCode = null;
        let versionName = null;
        for (let i = 0; i < attrCount; i += 1) {
          const a = ext + attrStart + i * attrSize;
          const attrNameIndex = readU32(axml, a + 4);
          const rawValue = readU32(axml, a + 8);
          const dataType = axml[a + 15];
          const data = readU32(axml, a + 16);
          const resId = resourceMap && resourceMap[attrNameIndex] !== undefined
            ? resourceMap[attrNameIndex]
            : null;
          const attrName = strings.strings[attrNameIndex] || '';
          const isVersionCode = resId === RES_VERSION_CODE || attrName === 'versionCode';
          const isVersionName = resId === RES_VERSION_NAME || attrName === 'versionName';
          if (isVersionCode) versionCode = data;
          if (isVersionName) {
            versionName = rawValue !== 0xffffffff && strings.strings[rawValue]
              ? strings.strings[rawValue]
              : String(data);
          }
          void dataType;
        }
        if (versionCode !== null) result = { versionCode, versionName };
      }
    }
    p += size;
  }
  if (!result) throw new Error('مش لاقي versionCode في AndroidManifest.xml');
  return result;
};

/** المدخل الكامل: بايتات APK → { versionCode, versionName }. */
export const readApkVersion = (buffer) => {
  const entries = readZipEntries(buffer);
  const manifest = entries.find((e) => e.name === AXML_MANIFEST);
  if (!manifest) throw new Error('الـAPK مفيهوش AndroidManifest.xml');
  return parseManifestVersion(readEntryData(buffer, manifest));
};
