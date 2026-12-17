import fs from 'node:fs';
import { startOffice, openApp, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';
const clients=[{id:'c1',name:'موكل للحذف 77777',phone:'01000000001',national:'29001010000001',poa:'1/2026',address:'أسيوط',status:'active',folder_path:'C:\\x',created_at:new Date().toISOString()}];
const office=await startOffice({role:'general_manager',port:4120,clients,extraUsers:[{uid:'u_gm',email:'gm@x.example',username:'pgm',displayName:'مدير',role:'general_manager',branchId:'main',disabled:false,deviceIds:[]}]});
const pr=await fetch(office.base+'/api/access/pairing-token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:'general_manager',username:'pgm',displayName:'مدير'})});
const code=(await pr.json())?.pairing?.code;
const dr=await fetch(office.lanBase+'/api/access/pair-device',{method:'POST',headers:{'Content-Type':'application/json','x-legalai-device-id':'phone_gm'},body:JSON.stringify({deviceId:'phone_gm',code})});
const token=(await dr.json()).deviceToken;
const gm=await openApp(office.lanBase+'/',{viewport:{width:390,height:844},identity:{deviceId:'phone_gm',token}});
const desk=await openApp(office.base+'/',{viewport:{width:1440,height:900}});
const p=gm.page,o=desk.page;
const store=()=>JSON.parse(fs.readFileSync(office.dataDir+'/.office_sync_db.json','utf8'));
const clickVisible=async(page,text)=>{await page.getByText(text,{exact:true}).filter({visible:true}).first().click({timeout:15000});};
try{
  // (أ) من جدول المكتب: قضية ثم حذفها
  await clickVisible(o,'ملفات القضايا والدعاوى'); await o.waitForTimeout(1200);
  await o.getByText('فتح قضية جديدة',{exact:false}).first().click(); await o.waitForTimeout(800);
  await o.locator('input[placeholder="مثال: 1234 لسنة 2026 مدني كلي"]').first().fill('قضية مكتب للحذف 11111');
  await o.locator('input[placeholder="اكتب اسم الموكل أو اختر من الدليل..."]').first().fill('موكل للحذف 77777');
  await o.getByText('فتح ملف القضية',{exact:false}).first().click(); await o.waitForTimeout(2000);
  const cid=(store().cases||[])[0]?.id;
  console.log('(أ) office-created case:', cid, '| isDeleted:', (store().cases||[])[0]?.isDeleted);
  await o.locator('button[title="حذف القضية نهائياً"]').filter({visible:true}).first().click(); await o.waitForTimeout(400);
  await o.locator('button[title="تأكيد حذف ملف القضية نهائياً"]').filter({visible:true}).first().click(); await o.waitForTimeout(2500);
  const s1=store();
  console.log('(أ) store after office delete:', JSON.stringify((s1.cases||[]).map(c=>({id:c.id,isDeleted:c.isDeleted}))), 'tombstone:', Boolean((s1.deletedIds||{})[cid]));
  await o.reload({waitUntil:'domcontentloaded'}); await o.waitForTimeout(4000);
  await clickVisible(o,'ملفات القضايا والدعاوى'); await o.waitForTimeout(2000);
  console.log('(أ) office screen after reload shows 11111?', (await screenText(o)).includes('11111'));

  // (ب) من كارت الموكل على التليفون
  await p.getByText('الموكلون',{exact:true}).first().click(); await p.waitForTimeout(2000);
  console.log('(ب) phone sees client?', (await screenText(p)).includes('77777'));
  await p.locator('button[title="حذف الموكل نهائياً"]').filter({visible:true}).first().click(); await p.waitForTimeout(500);
  await p.locator('button[title="تأكيد حذف الموكل نهائياً"]').filter({visible:true}).first().click(); await p.waitForTimeout(3000);
  const s2=store();
  console.log('(ب) store clients after phone delete:', JSON.stringify((s2.clients||[]).map(c=>({id:c.id,isDeleted:c.isDeleted}))), 'tombstone:', Boolean((s2.deletedIds||{})['c1']));
  await o.reload({waitUntil:'domcontentloaded'}); await o.waitForTimeout(4000);
  await clickVisible(o,'الموكلون والملفات الشاملة'); await o.waitForTimeout(2000);
  console.log('(ب) office clients after reload shows 77777?', (await screenText(o)).includes('77777'));
} finally { await gm.browser.close(); await desk.browser.close(); try{office.child.kill('SIGKILL');}catch{} }
