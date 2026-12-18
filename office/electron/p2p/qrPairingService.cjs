const SHARED = require('../../shared/ui-strings.json');
const S = require('../strings.cjs');
const { STORAGE_KEYS } = require('./storageKeys.cjs');
/**
 * ==============================================================================
 * LegalAI Pro - Mesh VPN Interface Detection & Provisioning QR Service (CommonJS)
 * ==============================================================================
 * Detects WireGuard / Tailscale / NetBird / ZeroTier Mesh VPN virtual IPs
 * (100.64.0.0/10 CGNAT + VPN adapters) and generates compact single-purpose
 * provisioning QR codes (`legalai-mesh-v1`) carrying static Mesh IP, port (5050),
 * lawyer_id, device_id, and Bearer auth_token.
 * ==============================================================================
 */

const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { getCryptoManager } = require('./cryptoManager.cjs');

const PAIRING_EXPIRY_MS = 5 * 60 * 1000;
const NONCE_CLEANUP_INTERVAL_MS = 30 * 1000;

/** محولات وهمية (Hyper-V / VMware / VirtualBox / Docker / WSL) مش شبكة حقيقية. */
function isVirtualAdapter(ifaceName = '') {
  const n = String(ifaceName).toLowerCase();
  return (
    n.includes('vethernet') ||
    n.includes('hyper-v') ||
    n.includes('vmware') ||
    n.includes('virtualbox') ||
    n.includes('vbox') ||
    n.includes('docker') ||
    n.includes('wsl') ||
    n.includes('loopback') ||
    n.includes('bluetooth') ||
    n.includes('npcap') ||
    n.includes('tap-')
  );
}

/**
 * عنوان الشبكة المحلية الحقيقي: بنسأل نظام التشغيل نفسه عن الواجهة اللي
 * عليها المسار الافتراضي (بدون إرسال أي بايت فعلياً)، بدل ما نختار أول
 * واجهة بالاسم. لو فشل، بنرجع لقائمة الواجهات الفيزيائية.
 */
function detectPrimaryLanIp() {
  try {
    const dgram = require('dgram');
    const socket = dgram.createSocket('udp4');
    let found = null;
    try {
      socket.connect(53, '8.8.8.8');
      found = socket.address()?.address || null;
    } finally {
      try { socket.close(); } catch {}
    }
    if (found && found !== '0.0.0.0' && !String(found).startsWith('127.')) return found;
  } catch {
    /* نكمل بالبديل */
  }
  return null;
}

function isMeshVpnInterface(ifaceName = '', ip = '') {
  const lower = String(ifaceName).toLowerCase();
  if (
    lower.includes('tailscale') ||
    lower.includes('wireguard') ||
    lower.includes('wg') ||
    lower.includes('netbird') ||
    lower.includes('zerotier') ||
    lower.includes('zt') ||
    lower.includes('tun') ||
    lower.includes('vpn') ||
    lower.includes('utun')
  ) {
    return true;
  }
  // CGNAT 100.64.0.0/10 range used by WireGuard / Tailscale / NetBird
  if (ip.startsWith('100.')) {
    const secondOctet = Number(ip.split('.')[1]);
    if (secondOctet >= 64 && secondOctet <= 127) {
      return true;
    }
  }
  return false;
}

class QrPairingService {
  constructor(options = {}) {
    this.port = options.port || 5050;
    this.forcedIp = options.forcedIp || null;
    this.cryptoManager = options.cryptoManager || getCryptoManager();
    this.activeNonces = new Map();
    this.consumedNonces = new Map();

    this.cleanupTimer = setInterval(() => this._purgeExpiredNonces(), NONCE_CLEANUP_INTERVAL_MS);
    if (this.cleanupTimer && this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
    }
  }

  /**
   * Detects active Mesh VPN adapters and LAN IPv4 addresses.
   */
  getNetworkInterfacesInfo() {
    if (this.forcedIp) {
      return {
        localIp: this.forcedIp,
        meshIp: this.forcedIp,
        dedicatedMeshIp: this.forcedIp,
        hasDedicatedMesh: true,
        allMeshInterfaces: [{ name: 'manual', ip: this.forcedIp, isMesh: true }],
        allLanInterfaces: [],
      };
    }

    try {
      const interfaces = os.networkInterfaces();
      const allMeshInterfaces = [];
      const allLanInterfaces = [];

      for (const [name, addrs] of Object.entries(interfaces)) {
        if (!addrs) continue;
        for (const addr of addrs) {
          if (addr.internal || addr.family !== 'IPv4') continue;
          const ip = addr.address;
          const isMesh = isMeshVpnInterface(name, ip);
          if (isMesh) {
            allMeshInterfaces.push({ name, ip, isMesh: true });
          } else {
            allLanInterfaces.push({ name, ip, isMesh: false });
          }
        }
      }

      // 1) العنوان الحقيقي من المسار الافتراضي (نظام التشغيل هو اللي يحدده)
      const routeIp = detectPrimaryLanIp();

      // 2) واجهات LAN الفيزيائية فقط (بدون Hyper-V / VMware / Docker / WSL)
      const physicalLan = allLanInterfaces.filter((i) => !isVirtualAdapter(i.name));
      const virtualLan = allLanInterfaces.filter((i) => isVirtualAdapter(i.name));

      const preferredLan =
        (routeIp && (physicalLan.find((i) => i.ip === routeIp) || { name: 'default-route', ip: routeIp })) ||
        physicalLan.find((i) => {
          const l = i.name.toLowerCase();
          return l.includes('wi-fi') || l.includes('wifi') || l.includes('wlan') || l.includes('eth') || l.includes('en');
        }) ||
        physicalLan[0] ||
        allLanInterfaces.find((i) => i.ip === routeIp) ||
        allLanInterfaces[0];

      const localIp = preferredLan ? preferredLan.ip : '127.0.0.1';

      // 3) Tailscale بالاسم أو بنطاق 100.64.0.0/10 — بنعرضه لوحده كمان
      const tailscaleIface =
        allMeshInterfaces.find((i) => i.name.toLowerCase().includes('tailscale')) ||
        allMeshInterfaces.find((i) => {
          const second = Number(String(i.ip).split('.')[1]);
          return String(i.ip).startsWith('100.') && second >= 64 && second <= 127;
        }) ||
        null;
      const tailscaleIp = tailscaleIface ? tailscaleIface.ip : null;

      const dedicatedMeshIp = tailscaleIp || (allMeshInterfaces.length > 0 ? allMeshInterfaces[0].ip : null);
      const effectiveMeshIp = dedicatedMeshIp || (localIp !== '127.0.0.1' ? localIp : '100.64.0.1');

      return {
        localIp,
        meshIp: effectiveMeshIp,
        tailscaleIp,
        dedicatedMeshIp,
        hasDedicatedMesh: Boolean(dedicatedMeshIp),
        routeIp: routeIp || null,
        allMeshInterfaces,
        allLanInterfaces: physicalLan,
        virtualInterfaces: virtualLan,
        // كل العناوين الممكنة للربط، مرتبة: LAN الحقيقي أولاً ثم Tailscale
        advertisedAddresses: [
          ...(localIp && localIp !== '127.0.0.1' ? [{ kind: 'lan', name: preferredLan?.name || 'lan', ip: localIp }] : []),
          ...(tailscaleIp ? [{ kind: 'tailscale', name: tailscaleIface?.name || 'tailscale', ip: tailscaleIp }] : []),
        ],
      };
    } catch (err) {
      console.warn('[QrPairingService] Interface detection notice:', err.message);
      return {
        localIp: '127.0.0.1',
        meshIp: '100.64.0.1',
        dedicatedMeshIp: null,
        hasDedicatedMesh: false,
        allMeshInterfaces: [],
        allLanInterfaces: [],
      };
    }
  }

  detectLocalIp() {
    return this.getNetworkInterfacesInfo().localIp;
  }

  /**
   * Generates a compact Mesh VPN provisioning QR payload (`legalai-mesh-v1`)
   * with static Mesh IP, port (default 5050), lawyer_id, device_id, and Bearer auth_token.
   */
  async generateMeshProvisionQr(options = {}) {
    const netInfo = this.getNetworkInterfacesInfo();
    const meshIp = (options.meshIp || options.mesh_ip || netInfo.dedicatedMeshIp || netInfo.localIp || '100.64.0.1').trim();
    const port = Number(options.port) > 0 ? Number(options.port) : (this.port || 5050);
    const officeName = options.officeName || options.office_name || SHARED.t02;
    const officeId = options.officeId || options.office_id || STORAGE_KEYS.masterOffice;

    const payload = {
      proto: 'legalai-mesh-v1',
      office_name: officeName,
      office_id: officeId,
      mesh_ip: meshIp,
      port,
      lawyer_id: options.lawyerId || options.lawyer_id || '',
      lawyer_name: options.lawyerName || options.lawyer_name || '',
      device_id: options.deviceId || options.device_id || '',
      auth_token: options.authToken || options.auth_token || '',
      issued_at: new Date().toISOString(),
    };

    const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
      errorCorrectionLevel: 'M',
      margin: 2,
      scale: 8,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });

    return {
      success: true,
      qrDataUrl,
      qrCodeDataUrl: qrDataUrl,
      payload,
    };
  }

  /**
   * Generates provisioning/pairing QR code over Mesh VPN.
   */
  async generatePairingQr(customOptions = {}) {
    try {
      let identity = { deviceId: 'desk_main_office', publicKeyBase64: '', curve: 'prime256v1' };
      if (this.cryptoManager && typeof this.cryptoManager.getIdentity === 'function') {
        try {
          identity = this.cryptoManager.getIdentity();
        } catch {}
      }

      const netInfo = this.getNetworkInterfacesInfo();
      const meshIp =
        customOptions.meshIp ||
        customOptions.ipAddress ||
        netInfo.dedicatedMeshIp ||
        netInfo.localIp ||
        '100.64.0.1';
      const port = Number(customOptions.port) > 0 ? Number(customOptions.port) : (this.port || 5050);
      const now = Date.now();
      const expiresAt = now + PAIRING_EXPIRY_MS;
      const pairingNonce = crypto.randomBytes(16).toString('hex');

      this.activeNonces.set(pairingNonce, {
        createdAt: now,
        expiresAt,
        ip: meshIp,
        port,
      });

      const officeName = customOptions.officeName || SHARED.t02;
      const officeId = customOptions.officeId || identity.deviceId || STORAGE_KEYS.masterOffice;

      const payload = {
        proto: 'legalai-mesh-v1',
        office_name: officeName,
        office_id: officeId,
        mesh_ip: meshIp,
        ip_address: meshIp,
        port,
        device_id: customOptions.deviceId || identity.deviceId || 'desk_main_office',
        lawyer_id: customOptions.lawyerId || '',
        lawyer_name: customOptions.lawyerName || '',
        auth_token: customOptions.authToken || '',
        public_key: identity.publicKeyBase64 || '',
        curve: identity.curve || 'prime256v1',
        pairing_nonce: pairingNonce,
        created_at: now,
        expires_at: expiresAt,
      };

      const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
        errorCorrectionLevel: 'M',
        margin: 2,
        scale: 8,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });

      return {
        success: true,
        qrDataUrl,
        qrCodeDataUrl: qrDataUrl,
        payload,
        pairingNonce,
        expiresAt,
        remainingSeconds: Math.floor(PAIRING_EXPIRY_MS / 1000),
      };
    } catch (err) {
      console.error('[QrPairingService] QR Generation Exception:', err);
      return {
        success: false,
        error: 'QR_GENERATION_FAILED',
        message: err.message || S.t06,
      };
    }
  }

  validateAndConsumeNonce(nonce, options = {}) {
    if (!nonce || typeof nonce !== 'string') {
      return { valid: false, error: 'MISSING_NONCE', statusCode: 400 };
    }

    const cleanNonce = nonce.trim();
    const record = this.activeNonces.get(cleanNonce);

    if (!record) {
      if (this.consumedNonces && this.consumedNonces.has(cleanNonce)) {
        const consumedInfo = this.consumedNonces.get(cleanNonce);
        const isRecent = Date.now() - consumedInfo.consumedAt < 10000;
        const isSameDevice = !options || !options.deviceId || consumedInfo.deviceId === options.deviceId;
        if (isRecent && isSameDevice) {
          return { valid: true, details: consumedInfo.details, isDuplicateGrace: true };
        }
      }
      return { valid: false, error: 'INVALID_OR_ALREADY_USED_NONCE', statusCode: 400 };
    }

    if (Date.now() > record.expiresAt) {
      this.activeNonces.delete(cleanNonce);
      return { valid: false, error: 'NONCE_EXPIRED', statusCode: 400 };
    }

    this.consumedNonces.set(cleanNonce, {
      consumedAt: Date.now(),
      deviceId: options && options.deviceId ? options.deviceId : null,
      details: record,
    });

    this.activeNonces.delete(cleanNonce);
    return { valid: true, details: record };
  }

  _purgeExpiredNonces() {
    const now = Date.now();
    for (const [nonce, record] of this.activeNonces.entries()) {
      if (now > record.expiresAt) {
        this.activeNonces.delete(nonce);
      }
    }
    for (const [nonce, item] of this.consumedNonces.entries()) {
      if (now - item.consumedAt > 60000) {
        this.consumedNonces.delete(nonce);
      }
    }
  }
}

let instance = null;
function getQrPairingService(options) {
  if (!instance) {
    instance = new QrPairingService(options);
  } else if (options) {
    if (options.port) instance.port = options.port;
    if (options.forcedIp !== undefined) instance.forcedIp = options.forcedIp;
    if (options.cryptoManager) instance.cryptoManager = options.cryptoManager;
  }
  return instance;
}

module.exports = {
  QrPairingService,
  getQrPairingService,
  isMeshVpnInterface,
  PAIRING_EXPIRY_MS,
};
