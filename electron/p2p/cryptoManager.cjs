/**
 * ==============================================================================
 * LegalAI Pro - Local Key Management & Cryptography Coordinator (CommonJS)
 * ==============================================================================
 * Standards & Protocols (100% Android Companion App Compatible):
 * 1. Elliptic Curve Key Agreement: ECDH on 'prime256v1' (NIST P-256 / secp256r1)
 * 2. Key Derivation: HMAC-SHA256 based HKDF (RFC 5869)
 * 3. Authenticated Symmetric Encryption: AES-256-GCM with 96-bit IV
 * ==============================================================================
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ECDH_CURVE = 'prime256v1';
const HKDF_INFO = 'legalai-p2p-pairing';
const AES_ALGORITHM = 'aes-256-gcm';

// Standard ASN.1 SubjectPublicKeyInfo (SPKI) DER prefix for NIST P-256 (secp256r1 / prime256v1)
// OID 1.2.840.10045.2.1 (id-ecPublicKey), OID 1.2.840.10045.3.1.7 (secp256r1)
const P256_SPKI_PREFIX = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');

/**
 * At-rest protection for the long-term private key.
 * Uses Electron safeStorage (Windows DPAPI / macOS Keychain / Linux libsecret) when available.
 * Falls back to the legacy plaintext format only when the OS keystore is unavailable
 * (e.g. dev server outside Electron, or called before the app is ready); the next start migrates it.
 */
function getSafeStorage() {
  try {
    const electron = require('electron');
    const app = electron && electron.app;
    const ss = electron && electron.safeStorage;
    if (ss && app && typeof app.isReady === 'function' && app.isReady() && ss.isEncryptionAvailable()) {
      return ss;
    }
  } catch { /* not running inside Electron */ }
  return null;
}

function sealPrivateKey(privateKeyBuf) {
  const ss = getSafeStorage();
  if (ss) {
    return { privateKeyEnc: ss.encryptString(privateKeyBuf.toString('hex')).toString('base64'), keyProtection: 'safeStorage' };
  }
  return { privateKeyHex: privateKeyBuf.toString('hex'), keyProtection: 'none' };
}

function unsealPrivateKey(record) {
  if (record.privateKeyEnc) {
    const ss = getSafeStorage();
    if (!ss) throw new Error('OS keystore unavailable: cannot decrypt the stored private key yet');
    return Buffer.from(ss.decryptString(Buffer.from(record.privateKeyEnc, 'base64')), 'hex');
  }
  if (record.privateKeyHex) return Buffer.from(record.privateKeyHex, 'hex');
  return null;
}

/**
 * Converts a raw uncompressed EC public key (65 bytes starting with 0x04)
 * to standard X.509 SubjectPublicKeyInfo (SPKI) DER Base64 string (starts with "MFkwEw...").
 * This matches java.security.spec.X509EncodedKeySpec expected by Android conscrypt.
 */
function toSpkiBase64(rawPublicKey) {
  const buf = Buffer.isBuffer(rawPublicKey) ? rawPublicKey : Buffer.from(rawPublicKey, 'base64');
  if (buf.length === 65 && buf[0] === 0x04) {
    return Buffer.concat([P256_SPKI_PREFIX, buf]).toString('base64');
  }
  // If already SPKI format (91 bytes DER)
  if (buf.length === 91 && buf.subarray(0, 26).equals(P256_SPKI_PREFIX)) {
    return buf.toString('base64');
  }
  return buf.toString('base64');
}

/**
 * Normalizes an incoming public key (either standard X.509 SPKI or raw point)
 * to the 65-byte uncompressed EC point Buffer required by ECDH.computeSecret().
 */
function normalizeToRawPublicKey(publicKeyBase64) {
  if (!publicKeyBase64) {
    throw new Error('Remote public key is required');
  }
  const cleanStr = publicKeyBase64.trim().replace(/[\r\n\s]/g, '');
  const buf = Buffer.from(cleanStr, 'base64');

  // If standard X.509 / SPKI DER (91 bytes), extract the 65-byte EC point
  if (buf.length === 91 && buf.subarray(0, 26).equals(P256_SPKI_PREFIX)) {
    return buf.subarray(26);
  }

  // If raw uncompressed EC point (65 bytes)
  if (buf.length === 65) {
    return buf;
  }

  // Attempt generic KeyObject SPKI export
  try {
    const keyObj = crypto.createPublicKey({
      key: buf,
      format: 'der',
      type: 'spki',
    });
    const jwk = keyObj.export({ format: 'jwk' });
    if (jwk && jwk.x && jwk.y) {
      const x = Buffer.from(jwk.x, 'base64url');
      const y = Buffer.from(jwk.y, 'base64url');
      return Buffer.concat([Buffer.from([0x04]), x, y]);
    }
  } catch {}

  return buf;
}

class CryptoManager {
  constructor(storageDir) {
    this.storageDir = storageDir || path.join(os.homedir(), '.legalai-pro', 'keys');
    this.keyFilePath = path.join(this.storageDir, 'desktop_ec_key.json');
    this.deviceIdPath = path.join(this.storageDir, 'desktop_device_id.txt');

    this.ecdh = null;
    this.privateKey = null;
    this.publicKey = null;
    this.publicKeyBase64 = '';
    this.rawPublicKeyBase64 = '';
    this.deviceId = '';

    this._initializeKeys();
  }

  _initializeKeys() {
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });
      }

      if (fs.existsSync(this.deviceIdPath)) {
        this.deviceId = fs.readFileSync(this.deviceIdPath, 'utf8').trim();
      } else {
        this.deviceId = 'desk_' + crypto.randomBytes(8).toString('hex');
        fs.writeFileSync(this.deviceIdPath, this.deviceId, { encoding: 'utf8', mode: 0o600 });
      }

      this.ecdh = crypto.createECDH(ECDH_CURVE);

      if (fs.existsSync(this.keyFilePath)) {
        const raw = fs.readFileSync(this.keyFilePath, 'utf8');
        const parsed = JSON.parse(raw);
        const privBuf = unsealPrivateKey(parsed);
        if (privBuf) {
          this.ecdh.setPrivateKey(privBuf);
          this.privateKey = privBuf;
          this.publicKey = this.ecdh.getPublicKey();
          this.rawPublicKeyBase64 = this.publicKey.toString('base64');
          // Export explicitly in X.509 SPKI Base64 format for Android X509EncodedKeySpec
          this.publicKeyBase64 = toSpkiBase64(this.publicKey);
          // Migrate a legacy plaintext key file to OS-protected storage as soon as that is possible.
          if (parsed.privateKeyHex && getSafeStorage()) {
            this._writeKeyRecord();
          }
          return;
        }
      }

      this._generateAndPersistNewKeys();
    } catch (err) {
      console.warn('[CryptoManager] Generating ephemeral keys fallback:', err.message);
      this._generateEphemeralKeys();
    }
  }

  _generateAndPersistNewKeys() {
    this.ecdh = crypto.createECDH(ECDH_CURVE);
    this.publicKey = this.ecdh.generateKeys();
    this.privateKey = this.ecdh.getPrivateKey();
    this.rawPublicKeyBase64 = this.publicKey.toString('base64');
    // Export explicitly in X.509 SPKI Base64 format for Android X509EncodedKeySpec
    this.publicKeyBase64 = toSpkiBase64(this.publicKey);

    this._writeKeyRecord();
  }

  _writeKeyRecord() {
    const keyRecord = {
      curve: ECDH_CURVE,
      ...sealPrivateKey(this.privateKey),
      publicKeyBase64: this.publicKeyBase64,
      rawPublicKeyBase64: this.rawPublicKeyBase64,
      format: 'spki',
      generatedAt: new Date().toISOString(),
    };

    try {
      const tmp = `${this.keyFilePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(keyRecord, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.keyFilePath);
    } catch (err) {
      console.error('[CryptoManager] Failed to write key file:', err.message);
    }
  }

  _generateEphemeralKeys() {
    this.deviceId = this.deviceId || 'desk_ephemeral_' + crypto.randomBytes(4).toString('hex');
    this.ecdh = crypto.createECDH(ECDH_CURVE);
    this.publicKey = this.ecdh.generateKeys();
    this.privateKey = this.ecdh.getPrivateKey();
    this.rawPublicKeyBase64 = this.publicKey.toString('base64');
    // Export explicitly in X.509 SPKI Base64 format for Android X509EncodedKeySpec
    this.publicKeyBase64 = toSpkiBase64(this.publicKey);
  }

  getIdentity() {
    return {
      deviceId: this.deviceId,
      publicKeyBase64: this.publicKeyBase64,
      rawPublicKeyBase64: this.rawPublicKeyBase64,
      format: 'spki',
      curve: ECDH_CURVE,
    };
  }

  regenerateKeys() {
    this._generateAndPersistNewKeys();
    return this.getIdentity();
  }

  /**
   * Computes ECDH Shared Secret using NIST P-256 (prime256v1).
   * Supports both standard X.509 SPKI Base64 keys from Android (via X509EncodedKeySpec)
   * and raw 65-byte uncompressed EC point Base64 keys.
   */
  computeSharedSecret(remotePublicKeyBase64) {
    const rawPointBuf = normalizeToRawPublicKey(remotePublicKeyBase64);
    return this.ecdh.computeSecret(rawPointBuf);
  }

  /**
   * Derives 256-bit symmetric session key via HMAC-SHA256 (HKDF)
   * Exactly matching Android companion app's CryptoMobileManager.deriveSessionKey()
   */
  deriveSessionKey(sharedSecret, salt = 'legalai-salt', info = HKDF_INFO) {
    const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt || 'legalai-salt', 'utf8');
    const secretBuf = Buffer.isBuffer(sharedSecret) ? sharedSecret : Buffer.from(sharedSecret);

    // Step 1: HKDF-Extract (PRK = HMAC-SHA256(salt, sharedSecret))
    const prk = crypto.createHmac('sha256', saltBuf).update(secretBuf).digest();

    // Step 2: HKDF-Expand (OKM = HMAC-SHA256(PRK, info || 0x01))
    const infoBuf = Buffer.concat([Buffer.from(info, 'utf8'), Buffer.from([0x01])]);
    const sessionKey = crypto.createHmac('sha256', prk).update(infoBuf).digest();

    return sessionKey; // 32 bytes (256-bit AES key)
  }

  /**
   * Encrypts payload with AES-256-GCM.
   * Outputs both combined ciphertext (Java Cipher.doFinal compatible)
   * and separate auth tag.
   */
  encryptPayload(data, sessionKey) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(AES_ALGORITHM, sessionKey, iv);
    const plaintext = typeof data === 'string' ? data : JSON.stringify(data);

    let encrypted = cipher.update(plaintext, 'utf8');
    encrypted = Buffer.concat([encrypted, cipher.final()]);
    const authTag = cipher.getAuthTag();

    // Android Java appends 16-byte tag to the ciphertext
    const combinedCiphertext = Buffer.concat([encrypted, authTag]);

    return {
      iv: iv.toString('base64'),
      ciphertext: combinedCiphertext.toString('base64'),
      rawCiphertext: encrypted.toString('base64'),
      tag: authTag.toString('base64'),
      algo: 'AES-256-GCM',
    };
  }

  /**
   * Decrypts payload with AES-256-GCM.
   * Handles both separate authTag and combined Android Java cipher.doFinal() ciphertext.
   */
  decryptPayload(encryptedPayload, sessionKey) {
    const { ciphertext, iv, tag } = encryptedPayload;
    if (!ciphertext || !iv) {
      throw new Error('Missing ciphertext or iv in encrypted payload');
    }

    let rawCiphertext = Buffer.from(ciphertext, 'base64');
    let authTag;

    if (encryptedPayload.rawCiphertext && tag) {
      rawCiphertext = Buffer.from(encryptedPayload.rawCiphertext, 'base64');
      authTag = Buffer.from(tag, 'base64');
    } else if (tag) {
      authTag = Buffer.from(tag, 'base64');
      if (rawCiphertext.length >= 16) {
        const potentialTag = rawCiphertext.subarray(rawCiphertext.length - 16);
        if (potentialTag.equals(authTag)) {
          rawCiphertext = rawCiphertext.subarray(0, rawCiphertext.length - 16);
        }
      }
    } else {
      // Android Java AES/GCM/NoPadding appends 16-byte authentication tag to ciphertext
      if (rawCiphertext.length < 16) {
        throw new Error('Ciphertext too short to contain authentication tag');
      }
      authTag = rawCiphertext.subarray(rawCiphertext.length - 16);
      rawCiphertext = rawCiphertext.subarray(0, rawCiphertext.length - 16);
    }

    const decipher = crypto.createDecipheriv(
      AES_ALGORITHM,
      sessionKey,
      Buffer.from(iv, 'base64')
    );
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(rawCiphertext);
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    const str = decrypted.toString('utf8');

    try {
      return JSON.parse(str);
    } catch {
      return str;
    }
  }
}

let instance = null;
function getCryptoManager(storageDir) {
  if (!instance) {
    instance = new CryptoManager(storageDir);
  }
  return instance;
}

module.exports = {
  getSafeStorage,
  CryptoManager,
  getCryptoManager,
  ECDH_CURVE,
};
