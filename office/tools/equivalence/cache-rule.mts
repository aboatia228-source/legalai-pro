// القاعدة: المكتب مابيقراش ولا بيكتب كاش محلي. المخزن هو الحقيقة.
const backing = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
  setItem: (k: string, v: string) => { backing.set(k, String(v)); },
  removeItem: (k: string) => { backing.delete(k); },
};
(globalThis as any).window = { electronAPI: { isElectron: true } };

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};

const mod = await import('../../src/renderer/core/officeCache');

mod.writeOfficeCache('pro_clients', [{ id: 'c1' }]);
check('the office writes no cache', backing.size === 0, [...backing.keys()]);
check('the office reads no cache', mod.readOfficeCache('pro_clients') === null);

backing.set('pro_clients', JSON.stringify([{ id: 'old' }]));
check('a stale cache left on the office is ignored', mod.readOfficeCache('pro_clients') === null);

mod.removeOfficeCache('pro_clients');
check('the office clears nothing because it keeps nothing', backing.get('pro_clients') === JSON.stringify([{ id: 'old' }]));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
