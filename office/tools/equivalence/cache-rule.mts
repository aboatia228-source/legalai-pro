// القاعدة: المكتب مابيقراش ولا بيكتب كاش محلي؛ الجهاز بيكتب ويقرا كاشه.
const backing = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
  setItem: (k: string, v: string) => { backing.set(k, String(v)); },
  removeItem: (k: string) => { backing.delete(k); },
};
const setEdition = (edition: string | null) => {
  (globalThis as any).window = edition === null ? undefined : { electronAPI: { isElectron: true, edition } };
};

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};

const mod = await import('../../src/renderer/core/officeCache');

// 1. office: a write does nothing and a read returns nothing
setEdition('main');
mod.writeOfficeCache('pro_clients', [{ id: 'c1' }]);
check('the office writes no cache', backing.size === 0, [...backing.keys()]);
check('the office reads no cache', mod.readOfficeCache('pro_clients') === null);
// 2. office cannot even read a cache left behind by an older version
backing.set('pro_clients', JSON.stringify([{ id: 'old' }]));
check('a stale cache left on the office is ignored', mod.readOfficeCache('pro_clients') === null);
// 3. a device keeps its cache: it is the offline copy
setEdition('assistant');
mod.writeOfficeCache('pro_clients', [{ id: 'c2' }]);
check('a device writes its cache', backing.get('pro_clients') === JSON.stringify([{ id: 'c2' }]), backing.get('pro_clients'));
check('a device reads its cache', mod.readOfficeCache('pro_clients') === JSON.stringify([{ id: 'c2' }]));
mod.removeOfficeCache('pro_clients');
check('a device can clear its cache', backing.has('pro_clients') === false);
// 4. no electron shell at all (browser/demo): treated as a device, cache allowed
setEdition(null);
mod.writeOfficeCache('pro_cases', [{ id: 'x' }]);
check('a plain browser keeps a cache', backing.get('pro_cases') === JSON.stringify([{ id: 'x' }]));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
