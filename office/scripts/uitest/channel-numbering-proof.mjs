#!/usr/bin/env node
/**
 * ترقيم القنوات: قناتين بس، 1 للمدير العام و2 للمحامي.
 *
 * الفحص بيقرا الترقيم من السيرفر نفسه وبيفشل لو رجع رقم تالت أو رابع، أو لو
 * المكتب رجع له رقم قناة. ده اللي بيمنع رقم قديم يتسرّب للواجهة أو للتوكن.
 */
import fs from 'node:fs';

const src = fs.readFileSync('server.ts', 'utf-8');
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
};

const block = src.slice(src.indexOf('const CHANNEL_NUMBER_BY_ROLE'), src.indexOf('const CHANNEL_NAME_BY_NUMBER'));
const pairs = [...block.matchAll(/(\w+):\s*(\d+),/g)].map((m) => [m[1], Number(m[2])]);
check('قناتين بالظبط', pairs.length === 2, JSON.stringify(pairs));
check('المدير العام على 1', pairs.some(([r, n]) => r === 'general_manager' && n === 1));
check('المحامي على 2', pairs.some(([r, n]) => r === 'assistant_lawyer' && n === 2));
check('المكتب مالوش قناة', !pairs.some(([r]) => r === 'office'));
check('مفيش رقم برّه 1 و2', pairs.every(([, n]) => n === 1 || n === 2), JSON.stringify(pairs));

const syncBlock = src.slice(src.indexOf('const SYNC_CHANNEL_BY_ROLE'), src.indexOf('function syncChannelOfRole'));
check('المكتب مالوش قناة فرز', !/office:\s*'office'/.test(syncBlock));

if (failures > 0) {
  console.log(`CHANNEL_NUMBERING_FAILED ${failures}`);
  process.exit(1);
}
console.log('CHANNEL_NUMBERING_OK');
