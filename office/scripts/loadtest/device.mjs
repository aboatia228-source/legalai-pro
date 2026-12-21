/**
 * محاكي جهاز — بيسلك زي التليفون بالظبط على مستوى الـAPI:
 * يتربط بكود من المكتب وياخد توكن، يسحب نسخته، يحتفظ بكاش محلي وطابور رفع
 * لما الشبكة تقطع، ويبعت في كل دورة السجلات اللي اتغيرت عنده بس
 * (نفس قاعدة filterPushable: اللي معاه نسخة المكتب مايتدفعش تاني).
 */
export class SimDevice {
  constructor({ base, deviceId, role, branchId, lanBase }) {
    this.base = base;              // عنوان المكتب (loopback) — للربط
    this.lanBase = lanBase || base; // عنوان الجهاز نفسه (مش loopback)
    this.deviceId = deviceId;
    this.role = role;
    this.branchId = branchId;
    this.token = '';
    this.cache = {};               // collection -> Map(id -> row)
    this.officeVersions = {};      // collection -> { id: updatedAt }
    this.queue = [];               // طابور الرفع وقت الانقطاع
    this.online = true;
    this.stats = { pulls: 0, pushes: 0, rowsPushed: 0, rowsPulled: 0, refused: 0, queued: 0, errors: [] };
  }

  headers() {
    return { 'x-legalai-device-id': this.deviceId, 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) };
  }

  async pair(code) {
    const res = await fetch(`${this.lanBase}/api/access/pair-device`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: this.deviceId, code, deviceName: `جهاز ${this.deviceId}` }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.deviceToken) throw new Error(`PAIR_FAILED ${res.status} ${JSON.stringify(body)}`);
    this.token = body.deviceToken;
    if (body.profile?.role) this.role = body.profile.role;
    if (body.profile?.branchId) this.branchId = body.profile.branchId;
    return body;
  }

  remember(collection, rows) {
    if (!this.officeVersions[collection]) this.officeVersions[collection] = {};
    for (const row of rows) {
      if (!row?.id) continue;
      this.officeVersions[collection][String(row.id)] = String(row.updatedAt ?? row.updated_at ?? '');
    }
  }

  ingest(snapshot) {
    const collections = ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions'];
    let count = 0;
    for (const key of collections) {
      const list = Array.isArray(snapshot?.[key]) ? snapshot[key] : [];
      if (!this.cache[key]) this.cache[key] = new Map();
      for (const row of list) {
        if (!row?.id) continue;
        const id = String(row.id);
        const prev = this.cache[key].get(id);
        const t = (r) => Number(r.updatedAt ?? Date.parse(r.updated_at || '') ?? 0) || 0;
        if (!prev || t(row) >= t(prev)) this.cache[key].set(id, row);
        count += 1;
      }
      this.remember(key, list);
    }
    return count;
  }

  upsert(collection, row) {
    if (!this.cache[collection]) this.cache[collection] = new Map();
    this.cache[collection].set(String(row.id), row);
    return row;
  }

  changedRows(collection) {
    const map = this.cache[collection] || new Map();
    const versions = this.officeVersions[collection] || {};
    const out = [];
    for (const [id, row] of map) {
      const at = String(row.updatedAt ?? row.updated_at ?? '');
      if (versions[id] === undefined) { out.push(row); continue; } // سجل المكتب ما شافهوش
      if (versions[id] !== at) out.push(row);                       // اتعدّل على الجهاز
    }
    return out;
  }

  async pull() {
    if (!this.online) return 0;
    const res = await fetch(`${this.lanBase}/api/sync`, { headers: this.headers() });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      this.stats.errors.push(`PULL ${res.status} ${body?.error || ''}`);
      return 0;
    }
    const json = await res.json();
    this.stats.pulls += 1;
    const n = this.ingest(json);
    this.stats.rowsPulled += n;
    return n;
  }

  buildPushBody(extra = {}) {
    const body = { deviceId: this.deviceId, ...extra };
    for (const key of ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions']) {
      const rows = this.changedRows(key);
      if (rows.length) body[key] = rows;
    }
    return body;
  }

  async push(extra = {}) {
    const body = this.buildPushBody(extra);
    const hasRows = ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions'].some((k) => Array.isArray(body[k]) && body[k].length);
    if (!hasRows && !extra.deletedIds) return { skipped: true };
    if (!this.online) {
      this.queue.push(body);
      this.stats.queued += 1;
      return { queued: true };
    }
    const res = await fetch(`${this.lanBase}/api/sync`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    this.stats.pushes += 1;
    if (!res.ok) {
      this.stats.errors.push(`PUSH ${res.status} ${json?.error || ''}`);
      this.stats.refused += 1;
      return { status: res.status, body: json };
    }
    const rows = ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions'].reduce((s, k) => s + (Array.isArray(body[k]) ? body[k].length : 0), 0);
    this.stats.rowsPushed += rows;
    for (const key of ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions']) {
      if (Array.isArray(body[key])) this.remember(key, body[key]);
    }
    return { status: res.status, body: json };
  }

  async flushQueue() {
    const pending = this.queue.splice(0, this.queue.length);
    const results = [];
    for (const body of pending) {
      if (!this.online) { this.queue.push(body); break; }
      const res = await fetch(`${this.lanBase}/api/sync`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      this.stats.pushes += 1;
      if (!res.ok) this.stats.errors.push(`QUEUE ${res.status} ${json?.error || ''}`);
      results.push({ status: res.status, body: json });
    }
    return results;
  }
}
