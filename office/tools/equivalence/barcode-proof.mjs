// الباركود: الكود التعريفي على الورق (المكتب بيحلّه وبيقرر)، وكود النقل الموقّع.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import crypto from 'node:crypto';
const DIR='/tmp/hubBarcode'; const PORT=4900 + (process.pid % 80);
fs.rmSync(DIR,{recursive:true,force:true}); fs.mkdirSync(DIR,{recursive:true});
const PROOF_TOKEN_KEY='proof-token-key';
const CHANNEL_NUMBER={general_manager:1,branch_manager:2,assistant_lawyer:3};
const mintToken=(d,u,r,b)=>{const p={v:1,d,u,r,b,c:CHANNEL_NUMBER[r]||0,iat:Date.now(),n:'proof'};const body=Buffer.from(JSON.stringify(p),'utf8').toString('base64url');return 'lai1.'+body+'.'+crypto.createHmac('sha256',PROOF_TOKEN_KEY).update(body).digest('base64url');};
const seed={users:[
  {uid:'u',email:'gm@o',displayName:'المدير العام',role:'general_manager',branchId:'main',deviceIds:['pc_local','mob_g']},
  {uid:'u2',email:'al@o',displayName:'مساعد',role:'assistant_lawyer',branchId:'main',deviceIds:['mob_a']}],
 lawyerDevices:[
  {deviceId:'pc_local',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',isActive:true,status:'active'},
  {deviceId:'mob_g',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',isActive:true,status:'active'},
  {deviceId:'mob_a',uid:'u2',role:'assistant_lawyer',branchId:'main',lawyerId:'u2',isActive:true,status:'active'}],
 clients:[{id:'c1',name:'موكل الاختبار',branchId:'main'}],
 cases:[{id:'k1',no:'1452',case_no:'1452',court:'محكمة أسيوط',branchId:'main'},{id:'k2',no:'9999',case_no:'9999',court:'فرع تاني',branchId:'other'}],
 sessions:[],hearings:[],documents:[],notes:[],executions:[],borrowings:[],archive:[],audio_notes:[],reviewCases:[],
 financeTransactions:[{id:'f1',no:'77',amount:100,branchId:'main'}],
 pairingTokens:[],pendingConflicts:[],tombstones:{},deletedIds:{},pendingApprovals:[],reviews:[],auditLog:[],
 meshConfig:{officeName:'o',requireApproval:true},updated_at:'2026-12-15T20:00:00.000Z'};
seed.deviceTokenKey=PROOF_TOKEN_KEY;
for(const dv of seed.lawyerDevices){dv.authToken=mintToken(dv.deviceId,dv.uid,dv.role,dv.branchId);dv.sessionToken=dv.authToken;}
fs.writeFileSync(path.join(DIR,'.office_sync_db.json'),JSON.stringify(seed,null,2));
const lan=(()=>{for(const l of Object.values(os.networkInterfaces()))for(const i of l||[])if(i.family==='IPv4'&&!i.internal)return i.address;return '';})();
const child=spawn('npx',['tsx','server.ts'],{cwd:process.cwd(),detached:true,env:{...process.env,PORT:String(PORT),LEGALAI_DATA_DIR:DIR,LEGALAI_ACCESS_MODE:'enforce',LEGALAI_CORE:'new',NODE_ENV:'production'},stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${tok}`},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
const T={}; for(const dv of seed.lawyerDevices) T[dv.deviceId]=dv.authToken;
const luhn=(payload)=>{const A='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';const c=payload.toUpperCase().replace(/[^0-9A-Z]/g,'');let f=2,s=0;for(let i=c.length-1;i>=0;i--){const cp=A.indexOf(c[i]);if(cp<0)continue;let a=f*cp;f=f===2?1:2;a=Math.floor(a/36)+(a%36);s+=a;}return A[(36-(s%36))%36];};
const codeOf=(type,num)=>`LAI1|${type}|${num}|${luhn(`LAI1${type}${num}`)}`;
let failures=0;
const check=(n,ok,d)=>{if(!ok)failures+=1;console.log(`${ok?'PASS':'FAIL'}  ${n}${ok||d===undefined?'':'  -> '+JSON.stringify(d)}`);};
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}

 // ١) الكود التعريفي: المكتب بيحلّه لصاحب الدور الصح.
 const gm=await call('mob_g',T.mob_g,'POST','/api/barcode/resolve',{code:codeOf('K','1452')});
 check('كود القضية بيتحل للمدير العام', gm.status===200 && gm.body?.record?.id==='k1', {status:gm.status, id:gm.body?.record?.id});
 const al=await call('mob_a',T.mob_a,'POST','/api/barcode/resolve',{code:codeOf('K','1452')});
 check('نفس الكود بيتحل للمساعد (قضية فرعه)', al.status===200 && al.body?.record?.id==='k1', {status:al.status});

 // ٢) الكود ما بيتحوّلش لبيانات عند جهاز مالوش حق.
 const finAl=await call('mob_a',T.mob_a,'POST','/api/barcode/resolve',{code:codeOf('F','77')});
 check('سند مالي بكوده: المساعد بيترفض باسمها', finAl.status===404 && finAl.body?.error==='NOT_PERMITTED_FOR_ROLE', {status:finAl.status, err:finAl.body?.error});
 const finGm=await call('mob_g',T.mob_g,'POST','/api/barcode/resolve',{code:codeOf('F','77')});
 check('ونفس الكود للمدير العام بيرجّع السند', finGm.status===200 && finGm.body?.record?.id==='f1', {status:finGm.status});
 const other=await call('mob_a',T.mob_a,'POST','/api/barcode/resolve',{code:codeOf('K','9999')});
 check('سجل فرع تاني بيترفض', other.status===404 && other.body?.error==='WRONG_BRANCH', {status:other.status, err:other.body?.error});
 const unknown=await call('mob_g',T.mob_g,'POST','/api/barcode/resolve',{code:codeOf('K','0000')});
 check('كود مش معروف بيقول كده باسمه', unknown.status===404 && unknown.body?.error==='NOT_FOUND', {status:unknown.status, err:unknown.body?.error});
 const bad=await call('mob_g',T.mob_g,'POST','/api/barcode/resolve',{code:'LAI1|K|1452|0'});
 check('كود رقم تحققه غلط بيترفض', bad.status!==200, {status:bad.status});

 // ٣) كود النقل: المكتب بيوقّعه، والتليفون بيتحقق من التوقيع بالمفتاح العام.
 const key=await call('mob_a',T.mob_a,'GET','/api/barcode/public-key');
 const transfer=await call('mob_g',T.mob_g,'POST','/api/barcode/transfer',{code:codeOf('K','1452')});
 const qr=String(transfer.body?.qr||'');
 check('المكتب بيصدر كود نقل موقّع', transfer.status===200 && qr.startsWith('LAIT1.'), {status:transfer.status, head:qr.slice(0,12)});
 const [,payload,sig]=qr.split('.');
 const packed=Buffer.from(payload,'base64url');
 const verify=(p,s,k)=>{try{return crypto.verify('sha256',p,{key:k,dsaEncoding:'der'},Buffer.from(s,'base64url'));}catch{return false;}};
 check('التوقيع بيتحقق بالمفتاح العام اللي بيوصل للتليفون', verify(packed,sig,key.body?.publicKey)===true);
 const tampered=Buffer.from(packed); tampered[5]=tampered[5]^0xff;
 check('كود اتغيّر محتواه بيترفض', verify(tampered,sig,key.body?.publicKey)===false);
 const zlib=await import('node:zlib');
 const header=JSON.parse(zlib.gunzipSync(packed).toString('utf8'));
 check('الكود جواه رأس السجل مش المستند', header.type==='K' && header.number==='1452' && !('extracted_text' in header), Object.keys(header));
} finally { try{process.kill(-child.pid,'SIGKILL');}catch{} }
console.log(failures===0?'ALL PASS':`${failures} FAILED`);
process.exit(failures===0?0:1);
