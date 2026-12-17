#!/usr/bin/env node
/**
 * إثبات الحذف من الطرفين: قضية من التليفون → حذف من كارت التليفون → المخزن يقول
 * isDeleted:true + tombstone → شاشة المكتب تفقدها بعد الريلواد. والمحامي المساعد
 * بيترفض بالاسم (403 DELETE_REQUIRES_MANAGER) وما بيشوفش أزرار تعديل/حذف.
 * (scripts/uitest/e2e-final.mjs فيه نفس الإثبات من جدول المكتب وكارت الموكل.)
 */
import fs from 'node:fs';
import { startOffice, openApp, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';
const clients=[{id:'c1',name:'موكل مكتب 1',phone:'01000000001',national:'29001010000001',poa:'1/2026',address:'أسيوط',status:'active',folder_path:'C:\\x',created_at:new Date().toISOString()}];
const office=await startOffice({role:'general_manager',port:4070,clients,extraUsers:[
  {uid:'u_gm',email:'gm@office.example',username:'pgm',displayName:'مدير التليفون',role:'general_manager',branchId:'main',disabled:false,deviceIds:[]},
  {uid:'u_as',email:'as@office.example',username:'pas',displayName:'مساعد',role:'assistant_lawyer',branchId:'main',disabled:false,deviceIds:[]},
]});
async function pair(role,username,deviceId){
  const pr=await fetch(office.base+'/api/access/pairing-token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role,username,displayName:username})});
  const code=(await pr.json())?.pairing?.code;
  const dr=await fetch(office.lanBase+'/api/access/pair-device',{method:'POST',headers:{'Content-Type':'application/json','x-legalai-device-id':deviceId},body:JSON.stringify({deviceId,code})});
  return (await dr.json()).deviceToken;
}
const gmToken=await pair('general_manager','pgm','phone_gm');
const asToken=await pair('assistant_lawyer','pas','phone_as');
const gm=await openApp(office.lanBase+'/',{viewport:{width:390,height:844},identity:{deviceId:'phone_gm',token:gmToken}});
const as=await openApp(office.lanBase+'/',{viewport:{width:390,height:844},identity:{deviceId:'phone_as',token:asToken}});
const desk=await openApp(office.base+'/',{viewport:{width:1440,height:900}});
const p=gm.page,a=as.page,o=desk.page;
const store=()=>JSON.parse(fs.readFileSync(office.dataDir+'/.office_sync_db.json','utf8'));
const clickVisible=async(page,text)=>{await page.getByText(text,{exact:true}).filter({visible:true}).first().click({timeout:15000});};
try{
  await p.getByText('القضايا',{exact:true}).first().click(); await p.waitForTimeout(1200);
  await p.getByText('فتح قضية جديدة',{exact:false}).first().click(); await p.waitForTimeout(900);
  await p.locator('input[placeholder="مثال: 1234 لسنة 2026 مدني كلي"]').first().fill('قضية الحذف من التليفون 66666');
  await p.locator('input[placeholder="اكتب اسم الموكل أو اختر من الدليل..."]').first().fill('موكل مكتب 1');
  await p.getByText('فتح ملف القضية',{exact:false}).first().click(); await p.waitForTimeout(2500);
  const created=(store().cases||[])[0]||{};
  console.log('CASE created:', created.id, '| no:', created.no);
  const cardBtns=await p.locator('button').evaluateAll(els=>els.filter(e=>e.offsetParent!==null).map(e=>(e.innerText||'').trim()).filter(Boolean));
  console.log('GM phone card buttons:', JSON.stringify(cardBtns.filter(t=>['ملف القضية','تعديل','حذف','نعم','لا'].includes(t))));

  // المكتب يشوفها الأول
  await clickVisible(o,'ملفات القضايا والدعاوى'); await o.waitForTimeout(2500);
  console.log('OFFICE before delete sees 66666?', (await screenText(o)).includes('66666'));

  // حذف من كارت التليفون
  const del=p.locator('button[title="حذف القضية نهائياً"]').filter({visible:true}).first();
  console.log('delete button on card?', await del.count());
  await del.click(); await p.waitForTimeout(700);
  const yes=p.locator('button[title="تأكيد حذف ملف القضية نهائياً"]').filter({visible:true}).first();
  console.log('confirm shown?', await yes.count());
  await yes.click(); await p.waitForTimeout(1500);
  // المستخدم بيدوس «مزامنة المكتب» بعد الحذف
  const syncBtn=p.locator('button[title*="مزامنة المكتب"]').filter({visible:true}).first();
  console.log('sync button?', await syncBtn.count());
  if(await syncBtn.count()){ await syncBtn.click(); await p.waitForTimeout(6000); }
  const pt=await screenText(p);
  console.log('toast/refusal text:', (pt.match(/(تم وضع علامة الحذف|الحذف للمدير|غير مصرح|مش مسموح)[^•]{0,60}/)||[''])[0]);
  const roleInfo=await p.evaluate(()=>{const k=Object.keys(localStorage).filter(x=>/profile|role|auth|session/i.test(x));const out={};for(const kk of k){out[kk]=(localStorage.getItem(kk)||'').slice(0,160);}return out;});
  console.log('storage role keys:', JSON.stringify(roleInfo).slice(0,400));
  const st=store();
  console.log('store cases after delete:', (st.cases||[]).map(c=>({id:c.id,isDeleted:c.isDeleted})));
  console.log('store deletedIds:', JSON.stringify(st.deletedIds||{}).slice(0,160));
  await o.reload({waitUntil:'domcontentloaded'}); await o.waitForTimeout(4000);
  await clickVisible(o,'ملفات القضايا والدعاوى'); await o.waitForTimeout(2000);
  console.log('OFFICE after delete+reload sees 66666?', (await screenText(o)).includes('66666'));

  // المساعد: مفيش أزرار
  await a.getByText('القضايا',{exact:true}).first().click(); await a.waitForTimeout(2000);
  const asBtns=await a.locator('button').evaluateAll(els=>els.filter(e=>e.offsetParent!==null).map(e=>(e.innerText||'').trim()).filter(Boolean));
  console.log('ASSISTANT phone card buttons:', JSON.stringify(asBtns.filter(t=>['ملف القضية','تعديل','حذف','نعم','لا'].includes(t))));
  const res=await a.evaluate(async()=>{const r=await fetch('/api/sync',{method:'POST',headers:{'Content-Type':'application/json','x-legalai-device-id':localStorage.getItem('legalai_device_id')||'',Authorization:'Bearer '+(localStorage.getItem('legalai_device_token')||'')},body:JSON.stringify({deviceId:localStorage.getItem('legalai_device_id')||'',data:{clients:[{id:'c1',name:'موكل مكتب 1',isDeleted:true,deletedAt:new Date().toISOString()}]}})});return {status:r.status,body:await r.json().catch(()=>({}))};});
  console.log('ASSISTANT delete attempt:', res.status, JSON.stringify(res.body).slice(0,140));
} finally { await gm.browser.close(); await as.browser.close(); await desk.browser.close(); try{office.child.kill('SIGKILL');}catch{} }
