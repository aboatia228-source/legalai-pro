// ترتيب السلطة: المكتب الرئيسي أولاً، وبعده المدير العام.
// المكتب يعمل كل اللي المدير العام يعمله، والمدير العام ما يبطلش قرار المكتب.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DIR='/tmp/hubAuth'; const PORT=4600 + (process.pid % 200);
fs.rmSync(DIR,{recursive:true,force:true}); fs.mkdirSync(DIR,{recursive:true});
const seed={users:[
  {uid:'u',email:'gm@o',displayName:'المدير العام',role:'general_manager',branchId:'main',deviceIds:['pc_local','mob_g']},
  {uid:'u2',email:'al@o',displayName:'مساعد',role:'assistant_lawyer',branchId:'main',deviceIds:['mob_a']},
  {uid:'u3',email:'bm@o',displayName:'مدير فرع',role:'branch_manager',branchId:'main',deviceIds:['mob_b']}],
 lawyerDevices:[
  {deviceId:'pc_local',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'PCTOKEN',sessionToken:'PCTOKEN',isActive:true,status:'active'},
  {deviceId:'mob_g',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'G1',sessionToken:'G1',isActive:true,status:'active'},
  {deviceId:'mob_a',uid:'u2',role:'assistant_lawyer',branchId:'main',lawyerId:'u2',authToken:'A1',sessionToken:'A1',isActive:true,status:'active'},
  {deviceId:'mob_b',uid:'u3',role:'branch_manager',branchId:'main',lawyerId:'u3',authToken:'B1',sessionToken:'B1',isActive:true,status:'active'},
  {deviceId:'mob_old',uid:'u2',role:'assistant_lawyer',branchId:'main',lawyerId:'u2',authToken:'OLD',sessionToken:'OLD',isActive:false,status:'revoked',revokedAt:'2026-12-15T10:00:00.000Z'}],
 clients:[{id:'c1',name:'حي',branchId:'main',updated_at:'2026-12-15T20:00:00.000Z'}],
 cases:[],sessions:[],hearings:[],documents:[],notes:[],executions:[],borrowings:[],archive:[],audio_notes:[],reviewCases:[],financeTransactions:[],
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
const child=spawn('npx',['tsx','server.ts'],{cwd:process.cwd(),detached:true,env:{...process.env,PORT:String(PORT),LEGALAI_DATA_DIR:DIR,LEGALAI_ACCESS_MODE:'enforce',LEGALAI_CORE:'new',NODE_ENV:'production'},stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// قناة كل جهاز في الإثبات: الدفعة بقت لازم تعلنها (المكتب بيرفض دفعة ساكتة).
const CHANNEL_OF = { pc_local: 'general_manager', mob_g: 'general_manager', mob_b: 'branch_manager', mob_bm: 'branch_manager', mob_a: 'assistant', mob_al: 'assistant', mob_1: 'assistant', mob_2: 'assistant' };

const db=()=>JSON.parse(fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8'));
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${TOKENS[dev] || tok}`,...(CHANNEL_OF[dev]?{'x-legalai-channel':CHANNEL_OF[dev]}:{})},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
let failures=0;
const check=(n,ok,d)=>{if(!ok)failures+=1;console.log(`${ok?'PASS':'FAIL'}  ${n}${ok||d===undefined?'':'  -> '+JSON.stringify(d)}`);};
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}

 // ١) المكتب بيحذف، وبعدها تليفون المدير العام بيعدّل نفس السجل بوقت أحدث: السجل يفضل محذوف.
 const del=await call('pc_local','PCTOKEN','POST','/api/sync',{deviceId:'pc_local',payload:{deletedIds:{c1:'2026-12-16T09:00:00.000Z'}}},false);
 const afterDel=db().clients.find(c=>c.id==='c1');
 check('المكتب حذف السجل', del.status===200 && afterDel && afterDel.is_deleted===true, {status:del.status, row:afterDel});
 const gmEdit=await call('mob_g','G1','POST','/api/sync',{deviceId:'mob_g',payload:{clients:[{id:'c1',name:'تعديل المدير بعد الحذف',branchId:'main',updated_at:'2026-12-16T11:00:00.000Z'}]}});
 const afterEdit=db().clients.find(c=>c.id==='c1');
 check('تعديل تليفون المدير العام ما بيرجّعش سجل حذفه المكتب',
  afterEdit && afterEdit.is_deleted===true && afterEdit.name!=='تعديل المدير بعد الحذف',
  {status:gmEdit.status, row:afterEdit});

 // ٢) المكتب يعتمد طلب، وتليفون المدير العام يحاول يرفضه: قرار المكتب ثابت.
 const pushA=await call('mob_a','A1','POST','/api/sync',{deviceId:'mob_a',payload:{clients:[{id:'c2',name:'طلب مساعد',branchId:'main',updated_at:'2026-12-16T10:00:00.000Z'}]}});
 const apr=(db().pendingApprovals||[]).find(p=>p.recordId==='c2');
 check('طلب المساعد وصل مستني اعتماد', Boolean(apr) && apr.status==='pending_review', {status:pushA.status, apr:apr&&apr.id});
 const officeApprove=await call('pc_local','PCTOKEN','POST',`/api/mesh/approvals/${encodeURIComponent(apr?.id||'')}/approve`,{},false);
 const stAfterApprove=(db().pendingApprovals||[]).find(p=>p.id===apr?.id)?.status;
 check('المكتب اعتمد الطلب', officeApprove.status===200 && stAfterApprove==='approved', {status:officeApprove.status, st:stAfterApprove});
 const gmReject=await call('mob_g','G1','POST',`/api/mesh/approvals/${encodeURIComponent(apr?.id||'')}/reject`,{reason:'رفض من التليفون'});
 const stAfterGm=(db().pendingApprovals||[]).find(p=>p.id===apr?.id)?.status;
 check('تليفون المدير العام ما بيلغيش اعتماد المكتب', stAfterGm==='approved', {status:gmReject.status, st:stAfterGm});

 // ٣) المكتب يرفض طلب، وتليفون المدير العام يحاول يعتمده: يفضل مرفوض.
 await call('mob_a','A1','POST','/api/sync',{deviceId:'mob_a',payload:{clients:[{id:'c3',name:'طلب تاني',branchId:'main',updated_at:'2026-12-16T10:05:00.000Z'}]}});
 const apr3=(db().pendingApprovals||[]).find(p=>p.recordId==='c3');
 await call('pc_local','PCTOKEN','POST',`/api/mesh/approvals/${encodeURIComponent(apr3?.id||'')}/reject`,{reason:'المكتب رفض'},false);
 const gmApprove=await call('mob_g','G1','POST',`/api/mesh/approvals/${encodeURIComponent(apr3?.id||'')}/approve`,{});
 const st3=(db().pendingApprovals||[]).find(p=>p.id===apr3?.id)?.status;
 check('تليفون المدير العام ما بيعتمدش طلب رفضه المكتب', st3==='rejected', {status:gmApprove.status, st:st3});

 // ٤) المكتب فصل جهاز، ورمز ربط من تليفون المدير العام ما يرجّعش الجهاز المفصول.
 const gmCode=await call('mob_g','G1','POST','/api/sync',{deviceId:'mob_g',payload:{pairingCodes:[{code:'R7R-7R7',token:'dd'.repeat(24),role:'assistant_lawyer',branchId:'main',displayName:'جهاز مفصول',username:'revived',uid:'user_revived',expiresAt:new Date(Date.now()+3600e3).toISOString()}]}});
 const pairRevoked=await call('mob_old','','POST','/api/access/pair-device',{deviceId:'mob_old',code:'R7R-7R7'});
 const rowOld=db().lawyerDevices.find(d=>d.deviceId==='mob_old');
 check('رمز من تليفون المدير العام ما بيعيدش تفعيل جهاز فصله المكتب',
  pairRevoked.status!==200 && rowOld && (rowOld.status==='revoked'||rowOld.isActive===false),
  {sync:gmCode.status, pair:pairRevoked.status, err:pairRevoked.body?.error, row:rowOld && rowOld.status});

 // ٥) المكتب بيعمل كل اللي المدير العام بيعمله: اعتماد طلب مباشرة من المكتب.
 await call('mob_a','A1','POST','/api/sync',{deviceId:'mob_a',payload:{clients:[{id:'c4',name:'طلب تالت',branchId:'main',updated_at:'2026-12-16T10:10:00.000Z'}]}});
 const apr4=(db().pendingApprovals||[]).find(p=>p.recordId==='c4');
 const officeApprove4=await call('pc_local','PCTOKEN','POST',`/api/mesh/approvals/${encodeURIComponent(apr4?.id||'')}/approve`,{},false);
 check('المكتب بيعتمد زي المدير العام وأقوى', officeApprove4.status===200, {status:officeApprove4.status});
 // ٥ب) السحب مقيّد بالفرع على السيرفر، والمراجعات بتروح لمن يعتمد بس.
 const pushOther = await call('pc_local','PCTOKEN','POST','/api/sync',{deviceId:'pc_local',payload:{clients:[{id:'cx',name:'موكل فرع تاني',branchId:'other',updated_at:'2026-12-16T10:20:00.000Z'}]}},false);
 const bmPull = await fetch(`http://${lan||'127.0.0.1'}:${PORT}/api/sync`,{headers:{'x-legalai-device-id':'mob_b',authorization:'Bearer B1','x-legalai-channel':'branch_manager'}});
 const bmJson = await bmPull.json().catch(()=>null);
 const bmClients = Array.isArray(bmJson?.clients) ? bmJson.clients : [];
 const alPull = await fetch(`http://${lan||'127.0.0.1'}:${PORT}/api/sync`,{headers:{'x-legalai-device-id':'mob_a',authorization:'Bearer A1','x-legalai-channel':'assistant'}});
 const alJson = await alPull.json().catch(()=>null);
 check('مدير الفرع ما بيستقبلش سجلات فرع تاني',
  !bmClients.some((c)=>c.id==='cx') && bmClients.every((c)=>String(c.branchId||'main')==='main'),
  {status:bmPull.status, ids:bmClients.map(c=>c.id)});
 check('المساعد ما بيستقبلش المراجعات المفتوحة', !('reviews' in (alJson||{})) || (alJson?.reviews||[]).length===0,
  {hasKey:'reviews' in (alJson||{}), count:(alJson?.reviews||[]).length});

 // ٦) رموز الربط: المكتب والمدير العام بس. مدير الفرع والمساعد مالهمش.
 const bmIssue = await call('mob_b','B1','POST','/api/access/pairing-token',{role:'assistant_lawyer',displayName:'من مدير الفرع'});
 const alIssue = await call('mob_a','A1','POST','/api/access/pairing-token',{role:'assistant_lawyer',displayName:'من المساعد'});
 const gmIssue = await call('mob_g','G1','POST','/api/access/pairing-token',{role:'assistant_lawyer',displayName:'من تليفون المدير'});
 const officeIssue = await call('pc_local','PCTOKEN','POST','/api/access/pairing-token',{role:'assistant_lawyer',displayName:'من المكتب'},false);
 check('مدير الفرع ما بيصدرش رمز ربط', bmIssue.status===403 && bmIssue.body?.error==='PAIRING_REQUIRES_GENERAL_MANAGER', {status:bmIssue.status, err:bmIssue.body?.error});
 check('المساعد ما بيصدرش رمز ربط', alIssue.status===403, {status:alIssue.status});
 check('تليفون المدير العام بيصدر رمز ربط', gmIssue.status===200 && Boolean(gmIssue.body?.pairing?.code), {status:gmIssue.status});
 check('المكتب بيصدر رمز ربط', officeIssue.status===200 && Boolean(officeIssue.body?.pairing?.code), {status:officeIssue.status});
} finally { try{process.kill(-child.pid,'SIGKILL');}catch{} }
console.log(failures===0?'ALL PASS':`${failures} FAILED`);
process.exit(failures===0?0:1);
