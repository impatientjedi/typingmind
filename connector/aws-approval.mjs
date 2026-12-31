import {makeEnforcer,awsGate,categories} from './enforcer.mjs';
import {bdService,bdEnabled} from './bd-approval.mjs';
import {randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {awsCredentialsProvider} from '@vercel/oidc-aws-credentials-provider';
import {S3Client,PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';
import {parseRequest} from './aws-gateway.mjs';
import {catalogFor,plan,executePlan,accountOf} from './aws-change-catalog.mjs';
export const host='https://typingmind-standalone.vercel.app';
export const pathFor=kind=>'/api/mcp/aws-'+kind;
const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const json=(status,obj)=>new Response(obj===null?null:JSON.stringify(obj),{status,headers:{...headers,'content-type':'application/json'}});
const fail=(status,userMessage)=>json(status,{userMessage});
const rpc=(id,result)=>json(200,{jsonrpc:'2.0',id,result});
const rpcFail=(id,code,message)=>json(200,{jsonrpc:'2.0',id,error:{code,message}});
const result=(id,value,isError=false)=>rpc(id,{...(isError?{isError:true}:{}),content:[{type:'text',text:JSON.stringify(value)}]});
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const secretValid=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const ownerSecret=env=>secretValid(env.MCP_APPROVAL_OWNER_TOKEN)&&!eq(env.MCP_APPROVAL_OWNER_TOKEN,env.MCP_AUTH_TOKEN);
const production=(req,env)=>env.VERCEL_ENV==='production'&&env.MCP_AWS_CHANGES_ENABLED==='true'&&new URL(req.url).origin===host&&(!req.headers.has('origin')||req.headers.get('origin')===host)&&(!req.headers.has('sec-fetch-site')||['same-origin','none'].includes(req.headers.get('sec-fetch-site')));
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const path=id=>'requests/'+id+'.json';
const recordView=r=>({id:r.id,state:r.state,createdAt:r.createdAt,expiresAt:r.expiresAt,plan:r.plan,digest:r.digest,decisionAt:r.decisionAt,result:r.result});
export function s3Ledger(env){
 const role=env.MCP_APPROVAL_LEDGER_ROLE_ARN,bucket=env.MCP_APPROVAL_BUCKET;
 if(!accountOf(role)||!bucket||!/^[a-z0-9-]{3,63}$/.test(bucket))throw Error('Ledger not configured');
 const run=async (Command,input)=>{
  const c=new S3Client({region:'us-east-1',credentials:awsCredentialsProvider({roleArn:role}),maxAttempts:1});
  try{return await c.send(new Command({Bucket:bucket,ExpectedBucketOwner:accountOf(role),...input}),{abortSignal:AbortSignal.timeout(12000)});}finally{c.destroy();}
 };
 return {
  async get(id){const r=await run(GetObjectCommand,{Key:path(id)}); if(!r.ETag||r.ContentLength>32768)throw Error('Invalid record');return {record:JSON.parse(await r.Body.transformToString()),etag:r.ETag};},
  async create(record){await run(PutObjectCommand,{Key:path(record.id),Body:JSON.stringify(record),ContentType:'application/json',ServerSideEncryption:'AES256',IfNoneMatch:'*'});},
  async replace(record,etag){if(!etag)throw Error('Missing ETag');const r=await run(PutObjectCommand,{Key:path(record.id),Body:JSON.stringify(record),ContentType:'application/json',ServerSideEncryption:'AES256',IfMatch:etag});if(!r.ETag)throw Error('Missing ETag');return r.ETag;}
 };
}
export function service(env,ledger,execute=executePlan,now=Date.now,gate=makeEnforcer(env)){
 return {
  async propose(kind,name,args){
   const p=plan(kind,name,args,env),id=randomUUID(),createdAt=now();
   const r={id,state:'pending',createdAt,expiresAt:createdAt+15*60*1000,plan:p,digest:digest(p)};
   await gate(awsGate(p,'propose',id,r.digest));
   await ledger.create(r);return recordView(r);
  },
  async status(id,kind){
   if(!validId(id))throw Error('Invalid request');
   const {record:r}=await ledger.get(id);
   if(r.id!==id||r.plan.kind!==kind)throw Error('Invalid request');
   return {id:r.id,state:r.state==='pending'&&r.expiresAt<=now()?'expired':r.state,expiresAt:r.expiresAt,result:r.result};
  },
  async inspect(id){
   if(!validId(id))throw Error('Invalid request');
   const {record:r}=await ledger.get(id);
   if(r.id!==id||digest(r.plan)!==r.digest)throw Error('Invalid record');
   return recordView(r);
  },
  async decide(id,expectedDigest,decision,signal){
   if(!validId(id)||!['approve','reject'].includes(decision))throw Error('Invalid decision');
   const {record:r,etag}=await ledger.get(id);
   // Reconstruct from the current fixed catalog; changed deployment config invalidates old requests.
   const p=plan(r.plan.kind,r.plan.name,r.plan.args,env);
   if(r.id!==id||r.state!=='pending'||r.expiresAt<=now()||!eq(expectedDigest,r.digest)||digest(r.plan)!==r.digest||digest(p)!==r.digest)throw Error('Expired, changed or already decided');
   const claimed={...r,state:decision==='approve'?'executing':'rejected',decisionAt:now()};
   const next=await ledger.replace(claimed,etag); // atomic claim before any AWS business mutation
   if(decision==='reject')return recordView(claimed);
   let finished;
   try{await gate(awsGate(p,'execute',id,r.digest));}
   catch{finished={...claimed,state:'rejected',result:{message:'Enforcer blocked or unavailable. No AWS call made.'}};await ledger.replace(finished,next);return recordView(finished);}
   try{const output=await execute(p,env,signal);finished={...claimed,state:'succeeded',result:output};}
   catch{finished={...claimed,state:'outcome_unknown',result:{message:'AWS call failed or was interrupted; inspect AWS/CloudTrail before submitting a new request. No automatic retry.'}};}
   // If recording fails, the durable executing claim remains and cannot be replayed.
   await ledger.replace(finished,next);
   return recordView(finished);
  }
 };
}
const statusTool={name:'aws_change_status',description:'Check the status of a previously proposed request. Cannot approve or execute.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:36}},required:['id'],additionalProperties:false}};
export function createChangeHandler(kind,route,env=process.env,makeLedger=s3Ledger,gate=makeEnforcer(env)){
 return async req=>{
  if(!production(req,env))return fail(403,'Change connector disabled.');
  if(!secretValid(env.MCP_AUTH_TOKEN)||!eq(req.headers.get('authorization'),'Bearer '+env.MCP_AUTH_TOKEN))return fail(401,'Invalid connector token.');
  if(!ownerSecret(env))return fail(503,'Owner approval is not configured.');
  if(req.method!=='POST'||!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return fail(415,'POST JSON required.');
  let b;try{b=await parseRequest(req);if(route==='connect'){
    if(b.url!==host+pathFor(kind)||b.options?.method!=='POST'||typeof b.options.body!=='string')return fail(403,'Invalid destination.');
    b=JSON.parse(b.options.body);
  }}catch{return fail(400,'Invalid request.');}
  if(!b||b.jsonrpc!=='2.0')return fail(400,'Invalid MCP request.');
  const {id,method,params}=b;
  if(method==='notifications/initialized'&&!Object.hasOwn(b,'id'))return json(202,null);
  if(!Number.isSafeInteger(id)&&!(typeof id==='string'&&/^[\w.-]{1,128}$/.test(id)))return fail(400,'Invalid ID.');
  if(method==='initialize')return rpc(id,{protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)?params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'typingmind-aws-'+kind,version:'1.0.0'}});
  if(method==='ping')return rpc(id,{});
  if(method==='tools/list')return rpc(id,{tools:[...catalogFor(kind),statusTool].map(t=>({...t,annotations:{readOnlyHint:t===statusTool,destructiveHint:false,openWorldHint:true}}))});
  if(method!=='tools/call')return rpcFail(id,-32601,'Method not allowed.');
  try{
   const svc=service(env,makeLedger(env),executePlan,Date.now,gate),args=params?.arguments;
   if(params?.name===statusTool.name&&args&&Object.keys(args).length===1)return result(id,await svc.status(args.id,kind));
   if(!catalogFor(kind).some(t=>t.name===params?.name))return rpcFail(id,-32602,'Unknown tool. Only proposals and status are available.');
   const r=await svc.propose(kind,params.name,args);
   return result(id,{id:r.id,state:r.state,expiresAt:r.expiresAt,plan:r.plan,approvalUrl:host+'/api/aws-approval?id='+r.id,notice:'No resource change performed. Owner must open the separate approval page and authorize this exact request.'});
  }catch{return result(id,{message:'Proposal/status rejected or unavailable. No resource mutation performed.'},true);}
 };
}
export function createApprovalHandler(env=process.env,makeLedger=s3Ledger,execute=executePlan,gate=makeEnforcer(env)){
 return async req=>{
  if(!production(req,env)||!ownerSecret(env))return fail(403,'Approval page unavailable.');
  if(req.method==='GET')return new Response(page,{headers:{...headers,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'sha256-"+scriptHash+"'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'x-frame-options':'DENY'}});
  if(req.method!=='POST'||req.headers.get('origin')!==host||!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return fail(403,'Same-origin POST JSON required.');
  if(!eq(req.headers.get('authorization'),'Bearer '+env.MCP_APPROVAL_OWNER_TOKEN))return fail(401,'Owner authentication required.');
  try{
   const b=await parseRequest(req),ledger=makeLedger(env);
   if(!validId(b.id))return fail(400,'Invalid request ID.');
   const {record}=await ledger.get(b.id);
   const svc=record.plan?.kind==='bd'&&bdEnabled(env)?bdService(env,ledger,undefined,Date.now,gate):service(env,ledger,execute,Date.now,gate);
   if(b.action==='inspect')return json(200,await svc.inspect(b.id));
   if(b.action==='approve'||b.action==='reject')return json(200,await svc.decide(b.id,b.digest,b.action,req.signal,b.review));
   return fail(400,'Invalid action.');
  }catch{return fail(409,'Request invalid, expired, already decided or unavailable. Do not retry an uncertain operation.');}
 };
}
const script=`const $=id=>document.getElementById(id);let current=null;
$('request').value=new URLSearchParams(location.search).get('id')||'';
async function send(action){const id=$('request').value.trim(), token=$('token').value.trim();
 if(action!=='inspect'&&(!current||current.id!==id))return;
 $('inspect').disabled=$('approve').disabled=$('reject').disabled=true;
 try{const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,id,digest:current?.digest,review:current?.plan?.kind==='bd'&&action==='approve'?{confirmed:$('classified').checked,categories:[...document.querySelectorAll('input[data-kind]:checked')].map(x=>x.value)}:undefined})});const data=await r.json();
 $('output').textContent=JSON.stringify(data,null,2);current=r.ok?data:null;$('classification').hidden=current?.plan?.kind!=='bd';$('classified').checked=false;for(const x of document.querySelectorAll('input[data-kind]'))x.checked=false;
 }catch{current=null;$('output').textContent='Request unavailable. Check the target system before retrying.';}
 $('inspect').disabled=false;const ready=current?.state==='pending'&&current.expiresAt>Date.now();$('approve').disabled=$('reject').disabled=!ready;
 if(action!=='inspect')$('token').value='';
}
$('inspect').onclick=()=>send('inspect');$('approve').onclick=()=>{if(confirm('Execute exactly the displayed operation once?'))send('approve')};$('reject').onclick=()=>send('reject');
$('request').oninput=()=>{current=null;$('approve').disabled=$('reject').disabled=true;};`;
const scriptHash=createHash('sha256').update(script).digest('base64');
const page='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Change approval</title><style>body{font:16px system-ui;background:#10151c;color:#eef2f7;margin:0}main{max-width:720px;margin:48px auto;padding:24px}label{display:block;margin-top:20px}input{box-sizing:border-box;width:100%;padding:12px;margin:6px 0;background:#1e2937;color:white;border:1px solid #526173;border-radius:6px}button{padding:12px 18px;border:0;border-radius:6px;margin:12px 8px 0 0;background:#3872c5;color:white}button:disabled{opacity:.42}#reject{background:#85463f}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#1e2937;padding:18px;border-radius:8px}</style></head><body><main><h1>Change approval</h1><p>Review the exact AWS or Brilliant Directories operation. Approval executes it once; rejection makes no resource change.</p><label for="request">Request ID</label><input id="request" autocomplete="off"><label for="token">Owner approval token (not the MCP token)</label><input id="token" type="password" autocomplete="off"><button id="inspect">Inspect request</button><pre id="output">No request loaded.</pre><fieldset id="classification" hidden><legend>Classify all effects of this BD change (live and deletion are automatic)</legend>'+categories.filter(k=>k!=='live').map(k=>'<label><input style="width:auto" type="checkbox" data-kind value="'+k+'"> '+k+'</label>').join('')+'<label><input style="width:auto" type="checkbox" id="classified"> I have reviewed and selected all applicable effects.</label></fieldset><button id="approve" disabled>Approve and execute</button><button id="reject" disabled>Reject</button></main><script>'+script+'</script></body></html>';
