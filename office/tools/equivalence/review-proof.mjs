import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DIR='/tmp/hubRev'; const PORT=3077;
fs.rmSync(DIR,{recursive:true,force:true}); fs.mkdirSync(DIR,{recursive:true});
const seed={users:[{uid:'u',email:'a@b',displayName:'o',role:'general_manager',branchId:'main',deviceIds:['pc_local','mob_1','mob_2']}],
 lawyerDevices:[
  {deviceId:'pc_local',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'PCTOKEN',sessionToken:'PCTOKEN',isActive:true,status:'active'},
  {deviceId:'mob_1',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'M1',sessionToken:'M1',isActive:true,status:'active'},
  {deviceId:'mob_2',uid:'u',role:'general_manager',branchId:'main',lawyerId:'u',authToken:'M2',sessionToken:'M2',isActive:true,status:'active'}],
 clients:[{id:'c1',name:'base',branchId:'main',updated_at:'2026-12-15T20:00:00.000Z'},{id:'c2',name:'base2',branchId:'main',updated_at:'2026-12-15T20:00:00.000Z'}],
 cases:[],sessions:[],hearings:[],documents:[],notes:[],executions:[],borrowings:[],archive:[],audio_notes:[],reviewCases:[],financeTransactions:[],
 pendingConflicts:[],tombstones:{},deletedIds:{},pendingApprovals:[],auditLog:[],meshConfig:{officeName:'o',requireApproval:true},updated_at:'2026-12-15T20:00:00.000Z'};
fs.writeFileSync(path.join(DIR,'.office_sync_db.json'),JSON.stringify(seed,null,2));
const lan=(()=>{for(const l of Object.values(os.networkInterfaces()))for(const i of l||[])if(i.family==='IPv4'&&!i.internal)return i.address;return '';})();
const child=spawn('npx',['tsx','server.ts'],{cwd: process.cwd(),detached:true,env:{...process.env,PORT:String(PORT),LEGALAI_DATA_DIR:DIR,LEGALAI_ACCESS_MODE:'enforce',LEGALAI_CORE:'new',NODE_ENV:'production'},stdio:['ignore','pipe','pipe']});
let log=''; child.stdout.on('data',d=>log+=d); child.stderr.on('data',d=>log+=d);
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const stop=()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}};
const db=()=>JSON.parse(fs.readFileSync(path.join(DIR,'.office_sync_db.json'),'utf8'));
const call=async(dev,tok,method,url,body,useLan=true)=>{const r=await fetch(`http://${useLan?lan:'127.0.0.1'}:${PORT}${url}`,{method,headers:{'content-type':'application/json','x-legalai-device-id':dev,authorization:`Bearer ${tok}`},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json();}catch{}return{status:r.status,body:j};};
const out={};
try{
 for(let i=0;i<60;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/api/health`);if(r.status===200)break;}catch{}await sleep(500);}
 const push=(dev,tok,id,name)=>call(dev,tok,'POST','/api/sync',{deviceId:dev,payload:{clients:[{id,name,branchId:'main',updated_at:'2026-12-15T20:05:00.000Z'}]}});
 out.push1=(await push('mob_1','M1','c1','phone one')).body?.queued;
 out.push2=(await push('mob_2','M2','c1','phone two')).body?.queued;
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
 console.log(JSON.stringify(out,null,2));
}catch(e){console.log('ERROR',String(e));console.log(log.slice(-400));}finally{stop();}
