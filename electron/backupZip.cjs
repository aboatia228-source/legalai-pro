'use strict';
/**
 * ZIP في Node خالص: مفيش PowerShell، مفيش عملية خارجية.
 *
 * السبب: مسار الضغط القديم كان بيعتمد على powershell.exe + Add-Type، وده اللي
 * كان بيبطّأ وبيعلق على أجهزة فيها مضاد فيروسات. ده بيكتب ويقرا الأرشيف بنفسه،
 * فالتقدّم والقياس والإلغاء بقوا ممكنين على أي جهاز.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();
function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function walk(root, rel = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(root, next));
    else if (entry.isFile()) out.push(next);
    else throw new Error('مجلد النسخة فيه عنصر مش ملف عادي.');
  }
  return out;
}

/**
 * @param {string} source
 * @param {string} output
 * @param {{onProgress?: (p:{files:number,total:number,bytes:number}) => void, shouldCancel?: () => boolean}} options
 */
async function zipFromDirectory(source, output, options = {}) {
  const files = walk(source).sort();
  const fd = fs.openSync(output, 'wx', 0o600);
  const central = [];
  let offset = 0;
  let written = 0;
  try {
    for (let index = 0; index < files.length; index += 1) {
      if (options.shouldCancel?.()) throw new Error('اتلغت النسخة.');
      const rel = files[index];
      const data = fs.readFileSync(path.join(source, ...rel.split('/')));
      if (data.length > 0xffffffff) throw new Error('ملف أكبر من حد الأرشيف المدعوم.');
      const deflated = zlib.deflateRawSync(data, { level: 6 });
      const useDeflate = deflated.length < data.length;
      const body = useDeflate ? deflated : data;
      const method = useDeflate ? 8 : 0;
      const name = Buffer.from(rel, 'utf8');
      const crc = crc32(data);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6); // UTF-8 names
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(0, 10);
      local.writeUInt16LE(0, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);
      fs.writeSync(fd, local);
      fs.writeSync(fd, name);
      fs.writeSync(fd, body);
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(0x0800, 8);
      header.writeUInt16LE(method, 10);
      header.writeUInt16LE(0, 12);
      header.writeUInt16LE(0, 14);
      header.writeUInt32LE(crc, 16);
      header.writeUInt32LE(body.length, 20);
      header.writeUInt32LE(data.length, 24);
      header.writeUInt16LE(name.length, 28);
      header.writeUInt16LE(0, 30);
      header.writeUInt16LE(0, 32);
      header.writeUInt16LE(0, 34);
      header.writeUInt16LE(0, 36);
      header.writeUInt32LE(0, 38);
      header.writeUInt32LE(offset, 42);
      central.push(Buffer.concat([header, name]));
      offset += local.length + name.length + body.length;
      written += data.length;
      if (index % 32 === 31) {
        options.onProgress?.({ files: index + 1, total: files.length, bytes: written });
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    const centralBuffer = Buffer.concat(central);
    fs.writeSync(fd, centralBuffer);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(centralBuffer.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    fs.writeSync(fd, end);
  } finally {
    fs.closeSync(fd);
  }
  return fs.statSync(output).size;
}

/**
 * فحص الأرشيف من غير فك على القرص: بيقرا كل مدخل، بيفك ضغطه في الذاكرة،
 * ويقارن بصمة SHA-256 وسجلات CRC. بيرجّع خريطة المسار → البصمة.
 */
async function digestArchive(archive, options = {}) {
  const fd = fs.openSync(archive, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(Math.min(size, 0xffff + 22));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error('الأرشيف مش مقروء: مفيش فهرس في آخره.');
    const entries = tail.readUInt16LE(eocd + 10);
    const centralSize = tail.readUInt32LE(eocd + 12);
    const centralOffset = tail.readUInt32LE(eocd + 16);
    const central = Buffer.alloc(centralSize);
    fs.readSync(fd, central, 0, centralSize, centralOffset);
    const digests = new Map();
    const contents = new Map();
    const wanted = new Set(options.read || []);
    let cursor = 0;
    for (let i = 0; i < entries; i += 1) {
      if (options.shouldCancel?.()) throw new Error('اتلغت النسخة.');
      if (central.readUInt32LE(cursor) !== 0x02014b50) throw new Error('فهرس الأرشيف تالف.');
      const method = central.readUInt16LE(cursor + 10);
      const crc = central.readUInt32LE(cursor + 16);
      const compressedSize = central.readUInt32LE(cursor + 20);
      const uncompressedSize = central.readUInt32LE(cursor + 24);
      const nameLength = central.readUInt16LE(cursor + 28);
      const extraLength = central.readUInt16LE(cursor + 30);
      const commentLength = central.readUInt16LE(cursor + 32);
      const localOffset = central.readUInt32LE(cursor + 42);
      const name = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
      cursor += 46 + nameLength + extraLength + commentLength;
      if (name.includes('..') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new Error('الأرشيف فيه مسار غير آمن.');
      const localHeader = Buffer.alloc(30);
      fs.readSync(fd, localHeader, 0, 30, localOffset);
      if (localHeader.readUInt32LE(0) !== 0x04034b50) throw new Error('مدخل الأرشيف تالف.');
      const localNameLength = localHeader.readUInt16LE(26);
      const localExtraLength = localHeader.readUInt16LE(28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = Buffer.alloc(compressedSize);
      fs.readSync(fd, compressed, 0, compressedSize, dataStart);
      const data = method === 8 ? zlib.inflateRawSync(compressed) : compressed;
      if (data.length !== uncompressedSize) throw new Error(`حجم غير مطابق داخل الأرشيف: ${name}`);
      if (crc32(data) !== crc) throw new Error(`بصمة CRC غير مطابقة داخل الأرشيف: ${name}`);
      digests.set(name, { bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') });
      if (wanted.has(name)) contents.set(name, data);
      if (i % 32 === 31) {
        options.onProgress?.({ files: i + 1, total: entries });
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    return { digests, contents };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * فك الأرشيف على القرص — بيستخدم وقت الاستعادة بس (لأن الاستعادة محتاجة ملفات
 * حقيقية)، وبنفس القواعد الآمنة: مفيش مسارات طالعة بره المجلد.
 */
async function extractArchive(archive, destination) {
  if (fs.readdirSync(destination).length) throw new Error('مجلد فك النسخة مش فاضي.');
  const { digests, contents } = await digestArchive(archive);
  const root = path.resolve(destination);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  const entries = await digestArchiveEntries(archive);
  for (const entry of entries) {
    const target = path.resolve(path.join(root, entry.name));
    if (!target.startsWith(prefix)) throw new Error('الأرشيف فيه مسار غير آمن.');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.data, { mode: 0o600 });
  }
  return digests.size;
}

/** المدخلات ببياناتها — للفك فقط، مش للفحص. */
async function digestArchiveEntries(archive) {
  const fd = fs.openSync(archive, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(Math.min(size, 0xffff + 22));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error('الأرشيف مش مقروء.');
    const count = tail.readUInt16LE(eocd + 10);
    const centralSize = tail.readUInt32LE(eocd + 12);
    const centralOffset = tail.readUInt32LE(eocd + 16);
    const central = Buffer.alloc(centralSize);
    fs.readSync(fd, central, 0, centralSize, centralOffset);
    const out = [];
    let cursor = 0;
    for (let i = 0; i < count; i += 1) {
      const method = central.readUInt16LE(cursor + 10);
      const compressedSize = central.readUInt32LE(cursor + 20);
      const nameLength = central.readUInt16LE(cursor + 28);
      const extraLength = central.readUInt16LE(cursor + 30);
      const commentLength = central.readUInt16LE(cursor + 32);
      const localOffset = central.readUInt32LE(cursor + 42);
      const name = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
      cursor += 46 + nameLength + extraLength + commentLength;
      const localHeader = Buffer.alloc(30);
      fs.readSync(fd, localHeader, 0, 30, localOffset);
      const localNameLength = localHeader.readUInt16LE(26);
      const localExtraLength = localHeader.readUInt16LE(28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = Buffer.alloc(compressedSize);
      fs.readSync(fd, compressed, 0, compressedSize, dataStart);
      out.push({ name, data: method === 8 ? zlib.inflateRawSync(compressed) : compressed });
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { zipFromDirectory, digestArchive, extractArchive, expandZipSafely: extractArchive };
