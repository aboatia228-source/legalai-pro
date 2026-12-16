'use strict';
const S = require('./strings.cjs');

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const MAGIC = Buffer.from('LPAI2');
const SALT_SIZE = 16;
const IV_SIZE = 12;
const TAG_SIZE = 16;
const META_SIZE = MAGIC.length + 1 + SALT_SIZE + IV_SIZE;

function getRootKey(keyPath, storage, create = false) {
  if (!storage?.isEncryptionAvailable()) throw new Error(S.t03);
  if (!fs.existsSync(keyPath)) {
    if (!create) throw new Error('مفتاح النسخة غير متاح لحساب ويندوز الحالي.');
    fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
    const key = crypto.randomBytes(32);
    try {
      fs.writeFileSync(keyPath, storage.encryptString(key.toString('hex')), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally { key.fill(0); }
  }
  const key = Buffer.from(storage.decryptString(fs.readFileSync(keyPath)), 'hex');
  if (key.length !== 32) throw new Error('مفتاح النسخة غير صالح.');
  return key;
}

function passKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || !passphrase.length) {
    throw new Error('النسخة الخارجية محتاجة عبارة المرور اللي اتعملت بيها.');
  }
  return crypto.scryptSync(passphrase, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
}

async function writeEncrypted(from, to, { makeRootKey, passphrase }) {
  const salt = crypto.randomBytes(SALT_SIZE);
  const iv = crypto.randomBytes(IV_SIZE);
  const metadata = Buffer.concat([MAGIC, Buffer.from([passphrase ? 1 : 0]), salt, iv]);
  const key = passphrase ? passKey(passphrase, salt) : makeRootKey();
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(metadata);
    fs.writeFileSync(to, metadata, { flag: 'wx', mode: 0o600 });
    try {
      await pipeline(fs.createReadStream(from), cipher, fs.createWriteStream(to, { flags: 'a', mode: 0o600 }));
      fs.appendFileSync(to, cipher.getAuthTag());
    } catch (error) {
      fs.rmSync(to, { force: true });
      throw error;
    }
  } finally { key.fill(0); }
  return fs.statSync(to).size;
}

async function readEncrypted(from, to, { readRootKey, passphrase }) {
  const size = fs.statSync(from).size;
  if (size <= META_SIZE + TAG_SIZE) throw new Error('ملف النسخة المشفرة ناقص.');
  const meta = Buffer.alloc(META_SIZE);
  const tag = Buffer.alloc(TAG_SIZE);
  const fd = fs.openSync(from, 'r');
  try {
    if (fs.readSync(fd, meta, 0, META_SIZE, 0) !== META_SIZE || fs.readSync(fd, tag, 0, TAG_SIZE, size - TAG_SIZE) !== TAG_SIZE) {
      throw new Error('ملف النسخة المشفرة ناقص.');
    }
  } finally { fs.closeSync(fd); }
  if (!meta.subarray(0, MAGIC.length).equals(MAGIC) || ![0, 1].includes(meta[MAGIC.length])) throw new Error('صيغة النسخة المشفرة غير مدعومة.');
  const key = meta[MAGIC.length] === 1 ? passKey(passphrase, meta.subarray(MAGIC.length + 1, META_SIZE - IV_SIZE)) : readRootKey();
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, meta.subarray(META_SIZE - IV_SIZE));
    decipher.setAAD(meta);
    decipher.setAuthTag(tag);
    try {
      await pipeline(fs.createReadStream(from, { start: META_SIZE, end: size - TAG_SIZE - 1 }), decipher,
        fs.createWriteStream(to, { flags: 'wx', mode: 0o600 }));
    } catch {
      fs.rmSync(to, { force: true });
      throw new Error('فشل التحقق من النسخة المشفرة. راجع عبارة المرور والملف.');
    }
  } finally { key.fill(0); }
}

function manifestMac(makeRootKey, body, expected) {
  const key = makeRootKey();
  try {
    const actual = crypto.createHmac('sha256', key).update('LegalAI Pro backup manifest v2\0').update(body).digest();
    if (expected === undefined) return actual.toString('hex');
    const expectedBytes = Buffer.from(expected, 'hex');
    return expectedBytes.length === actual.length && crypto.timingSafeEqual(expectedBytes, actual);
  } finally { key.fill(0); }
}

function wrapRecovery(passphrase, payload) {
  const salt = crypto.randomBytes(SALT_SIZE);
  const iv = crypto.randomBytes(IV_SIZE);
  const key = passKey(passphrase, salt);
  const plain = Buffer.from(JSON.stringify(payload));
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('LegalAI Pro recovery keys v1'));
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    return { v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), body: encrypted.toString('base64') };
  } finally { plain.fill(0); key.fill(0); }
}

function unwrapRecovery(passphrase, box) {
  if (box?.v !== 1 || typeof box.body !== 'string' || box.body.length > 16384) throw new Error('محتوى استعادة مفاتيح النسخة مش صالح.');
  const salt = Buffer.from(box.salt || '', 'base64');
  const iv = Buffer.from(box.iv || '', 'base64');
  const tag = Buffer.from(box.tag || '', 'base64');
  if (salt.length !== SALT_SIZE || iv.length !== IV_SIZE || tag.length !== TAG_SIZE) throw new Error('محتوى استعادة مفاتيح النسخة مش صالح.');
  const key = passKey(passphrase, salt);
  try {
    const cipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('LegalAI Pro recovery keys v1'));
    cipher.setAuthTag(tag);
    const plain = Buffer.concat([cipher.update(Buffer.from(box.body, 'base64')), cipher.final()]);
    try { return JSON.parse(plain.toString('utf8')); } finally { plain.fill(0); }
  } catch { throw new Error('مش ممكن استعادة مفاتيح النسخة بعبارة المرور دي.'); }
  finally { key.fill(0); }
}

module.exports = { getRootKey, writeEncrypted, readEncrypted, manifestMac, wrapRecovery, unwrapRecovery };
