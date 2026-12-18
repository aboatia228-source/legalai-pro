import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DIR='/tmp/hubRev'; // منفذ مختلف لكل تشغيل: مفيش سيرفر قديم بيرد على التشغيل الجديد
const PORT=3200 + (process.pid % 500);
fs.rmSync(DIR,{recursive:true,force:true}); fs.mkdirSync(DIR,{recursive:true});
// الأجهزة المحمولة هنا للمحامي المساعد: تعديلاته بتستنى اعتماد المكتب.
// المدير العام ومدير الفرع تعديلاتهم بتتطبق على طول، فمش بيدخلوا طابور مراجعة.
const seed={users:[{uid:'u',email:'a@b',displayName:'o',role:'general_manager',branchId:'main',deviceIds:['pc_local']},
 {uid:'u2',email:'a2@b',displayName:'assistant',role:'assistant_lawyer',branchId:'main',deviceIds:['mob_1','mob_2']}],
 lawyerDevices:[
  {deviceId:'pc_local',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'PCTOKEN',sessionToken:'PCTOKEN',isActive:true,status:'active'},
  {deviceId:'mob_1',uid:'u2',role:'assistant_lawyer',branchId:'main',lawyerId:'u2',authToken:'M1',sessionToken:'M1',isActive:true,status:'active'},
  {deviceId:'mob_2',uid:'u2',role:'assistant_lawyer',branchId:'main',lawyerId:'u2',authToken:'M2',sessionToken:'M2',isActive:true,status:'active'}],
 clients:[{id:'c1',name:'base',branchId:'main',updated_at:'2026-12-15T20:00:00.000Z'},{id:'c2',name:'base2',branchId:'main',updated_at:'2026-12-15T20:00:00.000Z'}],
 cases:[],sessions:[],hearings:[],documents:[],notes:[],executions:[],borrowings:[],archive:[],audio_notes:[],reviewCases:[],financeTransactions:[],
 pendingConflicts:[],tombstones:{},deletedIds:{},pendingApprovals:[],auditLog:[],meshConfig:{officeName:'o',requireApproval:true},updated_at:'2026-12-15T20:00:00.000Z'};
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

const stop=()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}};
const db=()=>JSON.parse(fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8'));
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${TOKENS[dev] || tok}`,...(CHANNEL_OF[dev]?{'x-legalai-channel':CHANNEL_OF[dev]}:{})},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
const out={};
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}
 const push=(dev,tok,id,name)=>call(dev,tok,'POST','/api/sync',{deviceId:dev,payload:{clients:[{id,name,branchId:'main',updated_at:'2026-12-15T20:05:00.000Z'}]}});
 const r1=await push('mob_1','M1','c1','phone one'); const r2=await push('mob_2','M2','c1','phone two');
 out.push1=(r1.body?.queuedCount ?? 0) > 0 || r1.body?.queued === true;
 out.push2=(r2.body?.queuedCount ?? 0) > 0 || r2.body?.queued === true;
 out.pushRaw=[r1.status, r2.status];
 let store=db();
 out.afterBoth={name:store.clients.find(c=>c.id==='c1').name, reviews:store.reviews.length, candidates:store.reviews[0]?.candidates.map(c=>c.deviceId), approvalStatus:store.pendingApprovals.map(p=>p.status)};
 const list=await call('pc_local','PCTOKEN','GET','/api/sync/reviews',null,false);
 out.reviewsListed=list.body?.reviews?.length;
 const approve=await call('pc_local','PCTOKEN','POST','/api/sync/reviews/decide',{collection:'clients',id:'c1',approveDeviceId:'mob_2'},false);
 out.approve={status:approve.status,review:approve.body?.status,decided:approve.body?.decidedDeviceId};
 store=db();
 out.afterApprove={name:store.clients.find(c=>c.id==='c1').name, reviewStatus:store.reviews[0]?.status};
 // رفض الاتنين على سجل تاني
 await push('mob_1','M1','c2','one on c2');
 await push('mob_2','M2','c2','two on c2');
 const reject=await call('pc_local','PCTOKEN','POST','/api/sync/reviews/decide',{collection:'clients',id:'c2',rejectBoth:true},false);
 store=db();
 out.reject={status:reject.status,review:reject.body?.status,name:store.clients.find(c=>c.id==='c2').name};
 let failures=0;
 const check=(name,ok,detail)=>{if(!ok)failures+=1;console.log(`${ok?'PASS':'FAIL'}  ${name}${ok||detail===undefined?'':'  -> '+JSON.stringify(detail)}`);};
 check('the first phone push is queued as a proposal', out.push1===true, out.push1);
 check('the second phone push is queued as a proposal', out.push2===true, out.push2);
 check('the stored name is not overwritten by a device', out.afterBoth?.name==='base', out.afterBoth?.name);
 check('one review is opened for the conflicting record', out.afterBoth?.reviews===1, out.afterBoth?.reviews);
 check('both devices are listed as candidates', JSON.stringify([...(out.afterBoth?.candidates||[])].sort())===JSON.stringify(['mob_1','mob_2']), out.afterBoth?.candidates);
 check('the office sees the review in the list', out.reviewsListed===1, out.reviewsListed);
 check('approving one device answers 200', out.approve?.status===200, out.approve);
 check('the review is marked approved', out.approve?.review==='approved', out.approve?.review);
 check('the approved device is recorded', out.approve?.decided==='mob_2', out.approve?.decided);
 check('the approved value is the one stored', out.afterApprove?.name==='phone two', out.afterApprove?.name);
 check('rejecting both answers 200', out.reject?.status===200, out.reject?.status);
 check('the review is marked rejected', out.reject?.review==='rejected', out.reject?.review);
 check('rejecting both leaves the office value untouched', out.reject?.name==='base2', out.reject?.name);
 console.log(failures===0?'ALL PASS':`${failures} FAILED`);
 process.exit(failures===0?0:1);
}catch(e){console.log('FAIL  the review proof could not run ->',String(e));console.log(log.slice(-400));process.exit(1);}finally{stop();}
