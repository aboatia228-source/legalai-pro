/**
 * قراءة إصدارات الريبو من GitHub API، بشكل صارم: أي فشل شبكة أو rate limit
 * أو استجابة ناقصة بيرمي استثناء، ومفيش أي مسار "تعدّي بصمت".
 */

const RETRIES = 3;
const TIMEOUT_MS = 10000;

export const listReleases = async ({ repo, token, apiBase = 'https://api.github.com', releasesJson = null }) => {
  if (releasesJson) {
    // مسار الاختبار: استجابة محفوظة بدل الشبكة.
    const parsed = JSON.parse(releasesJson);
    if (!Array.isArray(parsed)) throw new Error('ملف الإصدارات لازم يكون مصفوفة JSON');
    return parsed;
  }
  if (!token) {
    throw new Error('التوكن مش متاح: مش هقرا من GitHub من غير توكن (الحد من غير توكن 60/ساعة وبيفشل البناء في نص الطريق).');
  }
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const url = `${apiBase}/repos/${repo}/releases?per_page=100&page=${page}`;
    let lastErr = null;
    let ok = false;
    for (let attempt = 1; attempt <= RETRIES && !ok; attempt += 1) {
      try {
        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 403 || res.status === 429) {
          const remaining = res.headers.get('x-ratelimit-remaining');
          throw new Error(`GitHub رفض الطلب (${res.status})${remaining ? `، المتبقي ${remaining}` : ''}`);
        }
        if (!res.ok) throw new Error(`GitHub رد ${res.status}`);
        const body = await res.json();
        if (!Array.isArray(body)) throw new Error('استجابة GitHub مش مصفوفة إصدارات');
        all.push(...body);
        ok = true;
        if (body.length < 100) return all;
      } catch (err) {
        lastErr = err;
        if (attempt < RETRIES) await new Promise((r) => setTimeout(r, 2000));
      }
    }
    if (!ok) throw new Error(`قراءة الإصدارات فشلت بعد ${RETRIES} محاولات: ${lastErr && lastErr.message}`);
  }
  throw new Error('قراءة الإصدارات فشلت: أكتر من 20 صفحة، الاستجابة مش مكتملة');
};

export const androidReleases = (releases) => releases.filter((r) => String(r.tag_name || '').startsWith('android-'));

export const primaryAsset = (release) => {
  const assets = Array.isArray(release.assets) ? release.assets : [];
  return assets.find((a) => String(a.name || '').toLowerCase().endsWith('.apk')) || null;
};
