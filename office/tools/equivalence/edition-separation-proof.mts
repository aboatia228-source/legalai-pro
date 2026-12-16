// نسخة المكتب الرئيسي ما بتعرضش شاشة ربط بالمكتب، ونسخة المساعد بتعرضها بحالتها.
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PairingSettingsSection } from '../../src/components/PairingSettingsSection';
import fs from 'node:fs';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('PASS ', name); }
  catch (error) { failures += 1; console.log('FAIL ', name, '->', (error as Error).message); }
};
const html = (props: any) => renderToStaticMarkup(React.createElement(PairingSettingsSection, props));

check('the main office edition renders no linking screen at all', () => {
  const out = html({ edition: 'main', hubUrl: 'http://office:5050', paired: false });
  assert.equal(out, '', 'main edition rendered something');
});

check('the assistant edition renders the screen with its state', () => {
  const idle = html({ edition: 'assistant', hubUrl: 'http://office:5050', paired: false });
  assert.ok(idle.includes('الربط بجهاز المكتب'), 'no heading');
  assert.ok(idle.includes('لسه ما اتصلش بالمكتب'), 'no idle state');
  assert.ok(idle.includes('http://office:5050'), 'address not shown');
  const connected = html({ edition: 'assistant', hubUrl: 'http://office:5050', paired: true });
  assert.ok(connected.includes('مربوط بالمكتب'), 'no connected state');
});

check('the phone edition renders the linking screen too', () => {
  const out = html({ edition: 'phone', hubUrl: 'http://office:5050' });
  assert.ok(out.includes('الربط بجهاز المكتب'));
});

check('the settings screen gates the section on the build edition as well as the runtime edition', () => {
  const src = fs.readFileSync(new URL('../../src/components/SettingsTab.tsx', import.meta.url), 'utf8');
  assert.ok(/VITE_APP_EDITION === 'main'/.test(src), 'no build-time edition gate');
  assert.ok(/\{!MAIN_EDITION_BUILD && <PairingSettingsSection/.test(src), 'section not gated at build time');
});

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
