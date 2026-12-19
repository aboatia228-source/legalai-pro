// إثبات قنوات الفرز الثلاث على المكتب: مساعد، مدير عام، مدير فرع.
// القناة بتتحدد من التوكن/سجل الجهاز عند المكتب، مش من اللي الجهاز بيقوله.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DIR='/tmp/hubChan';
const PORT=3800 + (process.pid % 400);
fs.rmSync(DIR,{recursive:true,force:true}); fs.mkdirSync(DIR,{recursive:true});
const seed={users:[
  {uid:'u',email:'a@b',displayName:'gm',role:'general_manager',branchId:'main',deviceIds:['pc_local']},
  {uid:'u2',email:'a2@b',displayName:'assistant',role:'assistant_lawyer',branchId:'main',deviceIds:['mob_a']},
  {uid:'u3',email:'a3@b',displayName:'branch',role:'branch_manager',branchId:'main',deviceIds:['mob_b']},
  {uid:'u4',email:'a4@b',displayName:'gmphone',role:'general_manager',branchId:'main',deviceIds:['mob_g']}],
 lawyerDevices:[
  {deviceId:'pc_local',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'PCTOKEN',sessionToken:'PCTOKEN',isActive:true,status:'active'},
  {deviceId:'mob_a',uid:'u2',role:'assistant_lawyer',branchId:'main',lawyerId:'u2',authToken:'A1',sessionToken:'A1',isActive:true,status:'active'},
  {deviceId:'mob_b',uid:'u3',role:'branch_manager',branchId:'main',lawyerId:'u3',authToken:'B1',sessionToken:'B1',isActive:true,status:'active'},
  {deviceId:'mob_g',uid:'u4',role:'general_manager',branchId:'main',lawyerId:'u4',authToken:'G1',sessionToken:'G1',isActive:true,status:'active'}],
 clients:[],cases:[],sessions:[],hearings:[],documents:[],notes:[],executions:[],borrowings:[],archive:[],audio_notes:[],reviewCases:[],financeTransactions:[],
 pendingConflicts:[],tombstones:{},deletedIds:{},pendingApprovals:[],reviews:[],auditLog:[],meshConfig:{officeName:'o',requireApproval:true},updated_at:'2026-12-15T20:00:00.000Z'};
// التوكن بيحمل الدور والفرع ورقم القناة: الإثبات بيوقّع توكنات بنفس مفتاح المكتب.
const PROOF_TOKEN_KEY = 'proof-token-key';
const CHANNEL_NUMBER = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
const mintToken = (deviceId, uid, role, branchId) => {
  const payload = { v: 1, d: String(deviceId || ''), u: String(uid || ''), r: String(role || ''), b: String(branchId || 'main'), c: CHANNEL_NUMBER[String(role || '')] || 0, iat: Date.now(), n: 'proof' };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return 'lai1.' + body + '.' + crypto.createHmac('sha256', PROOF_TOKEN_KEY).update(body).digest('base64url');
};
const TOKENS = {};
seed.deviceTokenKey = PROOF_TOKEN_KEY;
for (const dv of (seed.lawyerDevices || [])) {
  dv.authToken = mintToken(dv.deviceId, dv.uid, dv.role, dv.branchId);
  dv.sessionToken = dv.authToken;
  TOKENS[dv.deviceId] = dv.authToken;
}
// جهاز بتوكن قديم (مش حامل رقم قناة) — المكتب لازم يرفض دفعاته.
seed.lawyerDevices.push({ deviceId: 'mob_legacy', uid: 'u2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u2', authToken: 'legacy-token', sessionToken: 'legacy-token', isActive: true, status: 'active' });
fs.writeFileSync(path.join(DIR,'.office_sync_db.json'),JSON.stringify(seed,null,2));
const lan=(()=>{for(const l of Object.values(os.networkInterfaces()))for(const i of l||[])if(i.family==='IPv4'&&!i.internal)return i.address;return '';})();
const child=spawn('npx',['tsx','server.ts'],{cwd: process.cwd(),detached:true,env:{...process.env,PORT:String(PORT),LEGALAI_DATA_DIR:DIR,LEGALAI_ACCESS_MODE:'enforce',LEGALAI_CORE:'new',NODE_ENV:'production'},stdio:['ignore','pipe','pipe']});
let log=''; child.stdout.on('data',d=>log+=d); child.stderr.on('data',d=>log+=d);
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const db=()=>JSON.parse(fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8'));
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${TOKENS[dev] || tok}`},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
const out={}; let failures=0;
const check=(name,ok,detail)=>{if(!ok)failures+=1;console.log(`${ok?'PASS':'FAIL'}  ${name}${ok||detail===undefined?'':'  -> '+JSON.stringify(detail)}`);};
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}
 const push=(dev,tok,channel,id,name,extra={})=>call(dev,tok,'POST',`/api/sync/channel/${channel}`,{deviceId:dev,channel,payload:{clients:[{id,name,branchId:'main',updated_at:'2026-12-15T20:05:00.000Z'}]},...extra});

 // ١) مساعد بيبعت على قناة المدير العام: المكتب بيرفض قبل أي كتابة.
 const wrong1=await push('mob_a','A1','general_manager','ca1','assistant on gm channel');
 out.wrong1={status:wrong1.status,error:wrong1.body?.error,expected:wrong1.body?.expected,declared:wrong1.body?.declared};
 check('جهاز المساعد على قناة المدير العام بيترفض 403', out.wrong1.status===403 && out.wrong1.error==='CHANNEL_MISMATCH', out.wrong1);
 check('والرفض بيحمل رقم القناة الصح (3) عشان التطبيق يصحح ويعيد', wrong1.body?.expectedChannel===3 && wrong1.body?.expectedChannelName==='assistant', {ch:wrong1.body?.expectedChannel, name:wrong1.body?.expectedChannelName});
 let store=db();
 check('ولا حاجة اتكتبت من الطلب المرفوض', !store.pendingApprovals.some(p=>p.recordId==='ca1') && !store.clients.some(c=>c.id==='ca1'), {approvals:store.pendingApprovals.length,clients:store.clients.length});

 // ٢) نفس الجهاز على قناته: الطلب بيوصل ويستنى اعتماد، والقناة مسجّلة عليه.
 const ok1=await push('mob_a','A1','assistant','ca2','assistant on own channel');
 store=db();
 const apr=store.pendingApprovals.find(p=>p.recordId==='ca2');
 out.ok1={status:ok1.status,queued:(ok1.body?.queuedCount??0)>0,channel:apr?.channel,role:apr?.channel_role,device:apr?.deviceId};
 check('المساعد على قناته بيوصل كطلب مستني اعتماد', out.ok1.status===200 && out.ok1.queued===true, out.ok1);
 check('الطلب متسجّل على قناة المساعد', out.ok1.channel==='assistant' && out.ok1.device==='mob_a', out.ok1);

 // ٣) جهاز المدير العام على قناته: بيتطبق على طول، من غير طابور.
 const ok2=await push('mob_g','G1','general_manager','cg1','gm phone applied');
 store=db();
 out.ok2={status:ok2.status,name:store.clients.find(c=>c.id==='cg1')?.name,approvals:store.pendingApprovals.filter(p=>p.recordId==='cg1').length};
 check('تعديل المدير العام على قناته بيتطبق على طول', out.ok2.status===200 && out.ok2.name==='gm phone applied', out.ok2);
 check('وما بيفتحش طلب اعتماد', out.ok2.approvals===0, out.ok2);

 // ٤) مدير الفرع على قناته: بيتطبق على طول.
 const ok3=await push('mob_b','B1','branch_manager','cb1','branch applied');
 store=db();
 out.ok3={status:ok3.status,name:store.clients.find(c=>c.id==='cb1')?.name};
 check('تعديل مدير الفرع على قناته بيتطبق على طول', out.ok3.status===200 && out.ok3.name==='branch applied', out.ok3);

 // ٥) مدير الفرع على قناة المدير العام: مرفوض.
 const wrong2=await push('mob_b','B1','general_manager','cb2','branch on gm channel');
 out.wrong2={status:wrong2.status,error:wrong2.body?.error,expected:wrong2.body?.expected};
 check('مدير الفرع على قناة المدير العام بيترفض 403', out.wrong2.status===403 && out.wrong2.error==='CHANNEL_MISMATCH', out.wrong2);

 // ٥ب) الاتجاه التاني كمان: جهاز مدير ما يبعتش على قناة المساعد.
 const wrong3=await push('mob_g','G1','assistant','cg2','gm on assistant channel');
 const wrong4=await push('mob_b','B1','assistant','cb3','branch on assistant channel');
 out.wrong3={gm:wrong3.status,gmErr:wrong3.body?.error,bm:wrong4.status,bmErr:wrong4.body?.error};
 check('جهاز المدير العام على قناة المساعد مرفوض 403', out.wrong3.gm===403 && out.wrong3.gmErr==='CHANNEL_MISMATCH', out.wrong3);
 check('وجهاز مدير الفرع على قناة المساعد مرفوض 403', out.wrong3.bm===403 && out.wrong3.bmErr==='CHANNEL_MISMATCH', out.wrong3);

 // ٦) تليفون مساعد بيدّعي في الجسم إنه مدير عام: المكتب بيقرا الدور من سجله.
 const lie1=await push('mob_a','A1','assistant','ca3','assistant lying on own channel',{role:'general_manager',deviceRole:'general_manager'});
 store=db();
 const aprLie=store.pendingApprovals.find(p=>p.recordId==='ca3');
 out.lie1={status:lie1.status,queued:(lie1.body?.queuedCount??0)>0,channel:aprLie?.channel,name:store.clients.find(c=>c.id==='ca3')?.name??null};
 check('تليفون بيدّعي إنه مدير عام وبيبعت على قناته: بيفضل طلب مستني اعتماد', out.lie1.status===200 && out.lie1.queued===true && out.lie1.name===null, out.lie1);

 // ٧) ونفس الدعوة على قناة المدير العام: مرفوضة.
 const lie2=await push('mob_a','A1','general_manager','ca4','assistant lying on gm channel',{role:'general_manager'});
 out.lie2={status:lie2.status,error:lie2.body?.error};
 check('الدعوة نفسها على قناة المدير العام مرفوضة 403', out.lie2.status===403 && out.lie2.error==='CHANNEL_MISMATCH', out.lie2);

 // ٧ب) توكن قديم مش حامل رقم قناة: المكتب بيرفض الدفعة، وما بتتكتبش.
 const legacy = await call('mob_legacy','legacy-token','POST','/api/sync',{deviceId:'mob_legacy',payload:{clients:[{id:'ca5',name:'توكن قديم',branchId:'main',updated_at:'2026-12-15T20:06:00.000Z'}]}});
 store=db();
 out.legacy={status:legacy.status,error:legacy.body?.error,written:store.clients.some(c=>c.id==='ca5')||store.pendingApprovals.some(p=>p.recordId==='ca5')};
 check('توكن مش حامل رقم قناة بيترفض 403', out.legacy.status===403 && ['TOKEN_INVALID','TOKEN_CHANNEL_MISSING'].includes(out.legacy.error), out.legacy);
 check('وما اتكتبش منها حاجة', out.legacy.written===false, out.legacy);

 // ٨) المكتب بيقرا التفرزة من قناة واحدة.
 const chans=await call('pc_local','PCTOKEN','GET','/api/sync/channels',null,false);
 out.channels={status:chans.status,assistant:chans.body?.channels?.assistant?.pending,general:chans.body?.channels?.general_manager?.pending,branch:chans.body?.channels?.branch_manager?.pending,total:chans.body?.totalPending};
 check('المكتب بيشوف قناة المساعد فيها طلبين مستنيين', out.channels.status===200 && out.channels.assistant===2, out.channels);
 check('وقناة المدير العام وقناة مدير الفرع فاضيين', out.channels.general===0 && out.channels.branch===0, out.channels);

 // ٩) جهاز مساعد ما يقدرش يقرا القنوات.
 const chansDenied=await call('mob_a','A1','GET','/api/sync/channels');
 check('جهاز المساعد ما يقدرش يقرا قنوات المكتب', chansDenied.status===403, chansDenied.status);
} finally {
 try{process.kill(-child.pid,'SIGKILL');}catch{}
}
console.log(failures===0?'ALL PASS':`${failures} FAILED`);
process.exit(failures===0?0:1);
