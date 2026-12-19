// إثبات تفويض الربط: جهاز المدير العام بيصدر رمز ربط وهو أوفلاين، والمكتب
// بيستقبله ويضيف الجهاز والحساب كأنهم صادرين من الشاشة الرئيسية، على طول.
// حتمي وidempotent، وأي جهاز غير المدير العام بيترفض.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DIR='/tmp/hubPair';
const PORT=4200 + (process.pid % 400);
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
 pairingTokens:[],pendingConflicts:[],tombstones:{},deletedIds:{},pendingApprovals:[],reviews:[],auditLog:[],meshConfig:{officeName:'o',requireApproval:true},updated_at:'2026-12-15T20:00:00.000Z'};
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
fs.writeFileSync(path.join(DIR,'.office_sync_db.json'),JSON.stringify(seed,null,2));
const lan=(()=>{for(const l of Object.values(os.networkInterfaces()))for(const i of l||[])if(i.family==='IPv4'&&!i.internal)return i.address;return '';})();
const child=spawn('npx',['tsx','server.ts'],{cwd: process.cwd(),detached:true,env:{...process.env,PORT:String(PORT),LEGALAI_DATA_DIR:DIR,LEGALAI_ACCESS_MODE:'enforce',LEGALAI_CORE:'new',NODE_ENV:'production'},stdio:['ignore','pipe','pipe']});
let log=''; child.stdout.on('data',d=>log+=d); child.stderr.on('data',d=>log+=d);
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));

// قناة كل جهاز في الإثبات: الدفعة بقت لازم تعلنها (المكتب بيرفض دفعة ساكتة).
const CHANNEL_OF = { pc_local: 'general_manager', mob_g: 'general_manager', mob_b: 'branch_manager', mob_bm: 'branch_manager', mob_a: 'assistant', mob_al: 'assistant', mob_1: 'assistant', mob_2: 'assistant' };

const db=()=>JSON.parse(fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8'));
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${TOKENS[dev] || tok}`,...(CHANNEL_OF[dev]?{'x-legalai-channel':CHANNEL_OF[dev]}:{})},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
const out={}; let failures=0;
const check=(name,ok,detail)=>{if(!ok)failures+=1;console.log(`${ok?'PASS':'FAIL'}  ${name}${ok||detail===undefined?'':'  -> '+JSON.stringify(detail)}`);};
const code={code:'K7Q-4M2',token:'aa'.repeat(24),role:'assistant_lawyer',branchId:'main',displayName:'محامي جديد',username:'newlawyer',uid:'user_offline1',expiresAt:new Date(Date.now()+3600e3).toISOString()};
const pushCodes=(dev,tok,codes)=>call(dev,tok,'POST','/api/sync',{deviceId:dev,payload:{clients:[],pairingCodes:codes}});
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}

 // ١) جهاز المدير العام بيبعت الرمز وهو أوفلاين: المكتب بيضيفه على طول.
 const r1=await pushCodes('mob_g','G1',[code]);
 let store=db();
 out.first={status:r1.status,accepted:r1.body?.pairing?.accepted?.length,tokens:store.pairingTokens.length,user:store.users.find(u=>u.uid==='user_offline1')?.role,source:store.pairingTokens[0]?.source};
 check('رمز الربط من جهاز المدير العام اتدخل المكتب', out.first.status===200 && out.first.accepted===1 && out.first.tokens===1, out.first);
 check('والحساب اتعمل بدوره الصح', out.first.user==='assistant_lawyer', out.first);
 check('والصف مسجّل إنه جاي من جهاز المدير العام', out.first.source==='general_manager_device', out.first);

 // ٢) نفس الرمز يوصل تاني: صف واحد وحساب واحد، مش اتنين.
 const r2=await pushCodes('mob_g','G1',[code]);
 store=db();
 out.twice={status:r2.status,accepted:r2.body?.pairing?.accepted?.length,duplicates:r2.body?.pairing?.duplicates?.length,tokens:store.pairingTokens.length,users:store.users.filter(u=>u.username==='newlawyer').length};
 check('نفس الرمز تاني: مفيش صف تاني', out.twice.tokens===1 && out.twice.duplicates===1 && out.twice.accepted===0, out.twice);
 check('ونفس الرمز تاني: مفيش حساب تاني', out.twice.users===1, out.twice);

 // ٣) الجهاز بيربط بالكود: المكتب بيضيفه ويصنّفه زي شاشة المكتب.
 const pair1=await call('mob_new','','POST','/api/access/pair-device',{deviceId:'mob_new',code:code.code});
 store=db();
 const newDevice=store.lawyerDevices.find(d=>d.deviceId==='mob_new');
 out.pair={status:pair1.status,role:newDevice?.role,uid:newDevice?.uid,devicesOnUser:store.users.find(u=>u.uid==='user_offline1')?.deviceIds};
 check('الربط بالكود نجح والجهاز اتضاف', out.pair.status===200 && out.pair.role==='assistant_lawyer', out.pair);
 check('والجهاز اتربط بالحساب اللي اتعمل', out.pair.uid==='user_offline1' && (out.pair.devicesOnUser||[]).includes('mob_new'), out.pair);

 // ٤) نفس الكود تاني: مرفوض، ومفيش جهاز تاني ولا حساب تاني.
 const pair2=await call('mob_new2','','POST','/api/access/pair-device',{deviceId:'mob_new2',code:code.code});
 store=db();
 out.pairAgain={status:pair2.status,error:pair2.body?.error,devices:store.lawyerDevices.filter(d=>d.deviceId==='mob_new2').length};
 check('نفس الكود تاني مرفوض PAIRING_USED', out.pairAgain.status===409 && out.pairAgain.error==='PAIRING_USED', out.pairAgain);
 check('وما اتعملش جهاز تاني', out.pairAgain.devices===0, out.pairAgain);

 // ٥) جهاز مساعد بيحاول يصدر رمز ربط: مرفوض، وما اتدخلش حاجة.
 const before=db().pairingTokens.length;
 const r3=await pushCodes('mob_a','A1',[{...code,code:'Z9Z-9Z9',token:'bb'.repeat(24),username:'sneaky',uid:'user_sneaky'}]);
 store=db();
 out.assistant={status:r3.status,error:r3.body?.error,tokens:store.pairingTokens.length,user:!!store.users.find(u=>u.uid==='user_sneaky'),before};
 check('جهاز المساعد ما يقدرش يصدر رمز ربط', out.assistant.status===403 && out.assistant.error==='PAIRING_REQUIRES_GENERAL_MANAGER', out.assistant);
 check('ولا رمز ولا حساب اتضاف من محاولته', out.assistant.tokens===out.assistant.before && out.assistant.user===false, out.assistant);

 // ٦) جهاز مدير الفرع كذلك مرفوض: الإصدار من جهاز للمدير العام بس.
 const r4=await pushCodes('mob_b','B1',[{...code,code:'Y8Y-8Y8',token:'cc'.repeat(24),username:'branchmade',uid:'user_branchmade'}]);
 out.branch={status:r4.status,error:r4.body?.error};
 check('جهاز مدير الفرع ما يقدرش يصدر رمز ربط', out.branch.status===403 && out.branch.error==='PAIRING_REQUIRES_GENERAL_MANAGER', out.branch);

 // ٧) المكتب نفسه (الشاشة الرئيسية) لسه بيصدر رموز عادي.
 const officeToken=await call('pc_local','PCTOKEN','POST','/api/access/pairing-token',{role:'assistant_lawyer',displayName:'من المكتب'},false);
 out.office={status:officeToken.status,code:officeToken.body?.pairing?.code};
 check('المكتب الرئيسي لسه بيصدر رموز', out.office.status===200 && !!out.office.code, out.office);
} finally {
 try{process.kill(-child.pid,'SIGKILL');}catch{}
}
console.log(failures===0?'ALL PASS':`${failures} FAILED`);
process.exit(failures===0?0:1);
