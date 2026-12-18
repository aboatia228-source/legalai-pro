// كود الربط: المكتب بيطلعه بكل الحقول، والتليفون بيقراه ويربط من غير كتابة.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import crypto from 'node:crypto';
const DIR='/tmp/hubPQR'; const PORT=5000 + (process.pid % 90);
fs.rmSync(DIR,{recursive:true,force:true}); fs.mkdirSync(DIR,{recursive:true});
const PROOF_TOKEN_KEY='proof-token-key';
const seed={users:[{uid:'u',email:'gm@o',displayName:'المدير العام',role:'general_manager',branchId:'main',deviceIds:['pc_local']}],
 lawyerDevices:[{deviceId:'pc_local',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',isActive:true,status:'active'}],
 clients:[],cases:[],sessions:[],hearings:[],documents:[],notes:[],executions:[],borrowings:[],archive:[],audio_notes:[],reviewCases:[],financeTransactions:[],
 pairingTokens:[],pendingConflicts:[],tombstones:{},deletedIds:{},pendingApprovals:[],reviews:[],auditLog:[],
 meshConfig:{officeName:'o',requireApproval:true},updated_at:'2026-12-15T20:00:00.000Z'};
seed.deviceTokenKey=PROOF_TOKEN_KEY;
for(const dv of seed.lawyerDevices){const p={v:1,d:dv.deviceId,u:dv.uid,r:dv.role,b:dv.branchId,c:1,iat:Date.now(),n:'proof'};const body=Buffer.from(JSON.stringify(p),'utf8').toString('base64url');dv.authToken='lai1.'+body+'.'+crypto.createHmac('sha256',PROOF_TOKEN_KEY).update(body).digest('base64url');dv.sessionToken=dv.authToken;}
fs.writeFileSync(path.join(DIR,'.office_sync_db.json'),JSON.stringify(seed,null,2));
const lan=(()=>{for(const l of Object.values(os.networkInterfaces()))for(const i of l||[])if(i.family==='IPv4'&&!i.internal)return i.address;return '';})();
const child=spawn('npx',['tsx','server.ts'],{cwd:process.cwd(),detached:true,env:{...process.env,PORT:String(PORT),LEGALAI_DATA_DIR:DIR,LEGALAI_ACCESS_MODE:'enforce',LEGALAI_CORE:'new',NODE_ENV:'production'},stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const { parsePairingQr } = await import('../../src/lib/pairingQr.ts');
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${tok}`},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
let failures=0;
const check=(n,ok,d)=>{if(!ok)failures+=1;console.log(`${ok?'PASS':'FAIL'}  ${n}${ok||d===undefined?'':'  -> '+JSON.stringify(d)}`);};
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}
 const token=fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8');
 const tok=JSON.parse(token).lawyerDevices[0].authToken;

 // ١) المكتب بيطلع الكود بكل الحقول
 const issued=await call('pc_local',tok,'POST','/api/access/pairing-token',{role:'assistant_lawyer',displayName:'تليفون جديد'},false);
 const payload=issued.body?.payload;
 check('المكتب بيطلع كود ربط', issued.status===200 && Boolean(payload), {status:issued.status});
 check('الكود فيه عنوان الشبكة المحلية', Boolean(payload?.lan), {lan:payload?.lan});
 check('الكود فيه هوية المكتب', Boolean(payload?.officeId), {officeId:payload?.officeId});
 check('الكود فيه نسخة البروتوكول', payload?.proto==='legalai-pair-v1', {proto:payload?.proto});
 check('الكود فيه وقت انتهاء', Boolean(payload?.expiresAt), {expiresAt:payload?.expiresAt});
 check('عنوان Tailscale بيتبعت لو موجود', typeof payload?.tailscale === 'string', {tailscale:payload?.tailscale});

 // ٢) التليفون بيقرا الكود: كل حقل بيروح مكانه
 const parsed=parsePairingQr(JSON.stringify(payload));
 check('التليفون بيقرا الكود كامل', parsed.ok===true, parsed);
 check('الكود اللي في الشاشة هو نفسه كود الربط', parsed.ok && parsed.data.code===issued.body?.pairing?.code, parsed.ok?parsed.data.code:null);
 check('العنوان اللي في الشاشة هو عنوان المكتب', parsed.ok && parsed.data.hub===String(payload.hub).replace(/^https?:\/\//,''), parsed.ok?parsed.data.hub:null);
 check('هوية المكتب وصلت للتليفون', parsed.ok && parsed.data.officeId===payload.officeId);

 // ٣) الربط من غير أي كتابة
 const paired=await call('mob_new','','POST','/api/access/pair-device',{deviceId:'mob_new',code:parsed.ok?parsed.data.code:''});
 const row=JSON.parse(fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8')).lawyerDevices.find(d=>d.deviceId==='mob_new');
 check('الربط كمل من غير كتابة', paired.status===200 && Boolean(paired.body?.deviceToken), {status:paired.status});
 check('والتوكن رجع في رد الربط', typeof paired.body?.deviceToken==='string' && String(paired.body.deviceToken).startsWith('lai1.'), String(paired.body?.deviceToken||'').slice(0,10));
 check('والدور جه من المكتب', row?.role==='assistant_lawyer', {role:row?.role});

 // ٤) الرفض باسمه
 const stale=parsePairingQr(JSON.stringify({...payload,expiresAt:new Date(Date.now()-60000).toISOString()}));
 check('كود قديم بيترفض باسمه', !stale.ok && stale.error==='EXPIRED', stale);
 const otherOffice=parsePairingQr(JSON.stringify(payload),{expectedOfficeId:'office_other'});
 check('كود من مكتب تاني بيترفض باسمه', !otherOffice.ok && otherOffice.error==='OTHER_OFFICE', otherOffice);
 const missing=parsePairingQr(JSON.stringify({proto:'legalai-pair-v1',hub:'',lan:'',tailscale:'',code:'',expiresAt:payload.expiresAt}));
 check('كود ناقص بيترفض باسمه', !missing.ok && missing.error==='MISSING_FIELD', missing);
 const wrongProto=parsePairingQr(JSON.stringify({...payload,proto:'legalai-pair-v0'}));
 check('كود بنسخة بروتوكول تانية بيترفض باسمه', !wrongProto.ok && wrongProto.error==='UNSUPPORTED_VERSION', wrongProto);
} finally { try{process.kill(-child.pid,'SIGKILL');}catch{} }
console.log(failures===0?'ALL PASS':`${failures} FAILED`);
process.exit(failures===0?0:1);
