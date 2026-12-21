// One canonical form for a store, so two cores can be compared byte for byte.
// Volatile values (the server's own clock, audit lines, tokens) are replaced by a
// marker: they are not behaviour, and they would make every comparison fail.
const DROP_KEYS = new Set([
  'auditLog', 'lastSyncAt', 'lastPullAt', 'lastPushAt', 'serverTime', 'hubStartedAt',
  'startedAt', 'authToken', 'sessionToken', 'pairingToken', 'hubVersion', 'apiVersion',
  'processedAt', 'attemptedAt', 'now',
  // بصمة السجل مشهورة من محتواه، والمحتوى نفسه بيتقارن — فمقارنة البصمة
  // بتضاعف نفس الفرق. ومعرّف طلب الاعتماد عشوائي بطبيعته.
  'fingerprint',
]);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/;
const isVolatileNum = (v) => typeof v === 'number' && v > 1e12;

export function canonical(value, key = '') {
  if (DROP_KEYS.has(key)) return undefined;
  if (Array.isArray(value)) {
    const rows = value.map((v) => canonical(v, key)).filter((v) => v !== undefined);
    // order in the file is not behaviour: both sides sort for display when they read.
    // Rows are compared by id, so a different write order is not counted as a difference.
    if (rows.every((r) => typeof r === 'string')) return [...rows].sort();
    // طلبات الاعتماد معرّفها عشوائي، فترتيبها بالمعرّف مش ترتيب حقيقي؛
    // بنرتبها بالسجل اللي بتتكلم عنه.
    if (rows.every((r) => r && typeof r === 'object' && r.recordId !== undefined && r.entityType !== undefined)) {
      return [...rows].sort((x, y) => `${x.entityType}::${x.recordId}`.localeCompare(`${y.entityType}::${y.recordId}`));
    }
    if (rows.every((r) => r && typeof r === 'object' && typeof r.id === 'string')) {
      return [...rows].sort((x, y) => String(x.id).localeCompare(String(y.id)));
    }
    return rows;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      const v = canonical(value[k], k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (typeof value === 'string' && ISO_RE.test(value)) return '<ts>';
  // معرّف طلب الاعتماد عشوائي: مش سلوك، والطلب نفسه بيتقارن بمحتواه.
  if (typeof value === 'string' && /^apr_/.test(value)) return '<apr>';
  if (isVolatileNum(value) && /(_at|At|time|Time|stamp)$/.test(key)) return '<ts>';
  return value;
}

export function snapshot(store) {
  return canonical(store);
}

export function diff(a, b, path = '', out = []) {
  if (out.length > 200) return out;
  const ta = a === null ? 'null' : Array.isArray(a) ? 'array' : typeof a;
  const tb = b === null ? 'null' : Array.isArray(b) ? 'array' : typeof b;
  if (ta !== tb) { out.push(`${path || '/'}: type ${ta} -> ${tb}`); return out; }
  if (ta === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      diff(a[k], b[k], `${path}/${k}`, out);
    }
    return out;
  }
  if (ta === 'array') {
    if (a.length !== b.length) out.push(`${path}: length ${a.length} -> ${b.length}`);
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) diff(a[i], b[i], `${path}[${i}]`, out);
    return out;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path || '/'}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  return out;
}
