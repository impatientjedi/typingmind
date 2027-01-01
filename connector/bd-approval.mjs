import {makeEnforcer,bdGate} from './enforcer.mjs';
import {randomUUID,randomBytes,createHash,createHmac,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
import {bdPlan,bdRequest,allowedBD} from './bd-rest.mjs';
export const bdApprovalIdValid=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
export const bdEnabled=env=>env.MCP_BD_CHANGES_ENABLED==='true'&&/^[a-f0-9]{64}$/.test(env.MCP_APPROVAL_OWNER_TOKEN||'')&&env.MCP_APPROVAL_OWNER_TOKEN!==env.MCP_AUTH_TOKEN;
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(stable(x))).digest('hex');
const derive=(env,purpose)=>createHmac('sha256',env.MCP_APPROVAL_OWNER_TOKEN).update('bd-approval-v1:'+purpose).digest();
const fingerprint=(env,site,key)=>createHmac('sha256',derive(env,'binding')).update(site+'\0'+key).digest('hex');
function seal(env,id,digest,value){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',derive(env,'encryption'),iv);
 c.setAAD(Buffer.from(id+':'+digest));
 const ct=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);
 return {iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),ct:ct.toString('base64')};
}
function open(env,r){
 const d=createDecipheriv('aes-256-gcm',derive(env,'encryption'),Buffer.from(r.sealed.iv,'base64'));d.setAAD(Buffer.from(r.id+':'+r.digest));d.setAuthTag(Buffer.from(r.sealed.tag,'base64'));
 const v=JSON.parse(Buffer.concat([d.update(Buffer.from(r.sealed.ct,'base64')),d.final()]).toString('utf8'));
 if(hash(v.plan)!==r.digest||v.plan.site!==r.plan.site||!eq(fingerprint(env,v.plan.site,v.key),r.binding))throw Error('Invalid proposal');
 return v;
}
function view(r,p){return {id:r.id,state:r.state,createdAt:r.createdAt,expiresAt:r.expiresAt,plan:p,digest:r.digest,decisionAt:r.decisionAt,result:r.result};}
export function bdService(env,ledger,execute=bdRequest,now=Date.now,gate=makeEnforcer(env)){
 const load=async id=>{if(!bdEnabled(env)||!bdApprovalIdValid(id))throw Error('Invalid request');const x=await ledger.get(id);if(x.record.id!==id||x.record.plan?.kind!=='bd')throw Error('Invalid request');return x;};
 return {
  async propose(site,op,args,key){
   if(!bdEnabled(env)||!allowedBD(site,env)||typeof key!=='string'||key.length<16||JSON.stringify(args).includes(key))throw Error('BD writes disabled or credential invalid');
   const p=bdPlan(site,op,args,env);if(p.method==='GET')throw Error('Not a write');
   // Bind the immutable exact operation and credential. The ledger contains ciphertext, never plaintext credentials or form contents.
   const id=randomUUID(),createdAt=now(),digest=hash(p),binding=fingerprint(env,site,key);
   const r={id,state:'pending',createdAt,expiresAt:createdAt+900000,plan:{kind:'bd',site,operation:op,method:p.method},digest,binding,sealed:seal(env,id,digest,{plan:p,key})};
   if(Buffer.byteLength(JSON.stringify(r))>31000)throw Error('Proposal exceeds secure ledger limit');
   await gate(bdGate(p,'propose',id,digest));
   await ledger.create(r);return {id,state:'pending',expiresAt:r.expiresAt,plan:r.plan,approvalUrl:'https://typingmind-standalone.vercel.app/api/aws-approval?id='+id,notice:'No directory mutation performed. Open the approval page to review exact fields and approve or reject.'};
  },
  async status(id,site,key){const {record:r}=await load(id);if(r.plan.site!==site||!eq(r.binding,fingerprint(env,site,key)))throw Error('Wrong directory or credential');return {id,state:r.state==='pending'&&r.expiresAt<=now()?'expired':r.state,expiresAt:r.expiresAt,result:r.result};},
  async inspect(id){const {record:r}=await load(id);const {plan}=open(env,r);return view(r,plan);},
  async decide(id,digest,decision,signal,review){
   const {record:r,etag}=await load(id);
   if(!['approve','reject'].includes(decision)||r.state!=='pending'||r.expiresAt<=now()||!eq(digest,r.digest))throw Error('Invalid decision');
   const {plan:p,key}=open(env,r);
   if(hash(bdPlan(p.site,p.operation,p.arguments,env))!==r.digest)throw Error('Catalog changed');
   const request=decision==='approve'?bdGate(p,'execute',id,r.digest,review):null;
   const claim={...r,state:decision==='approve'?'executing':'rejected',decisionAt:now()};
   const next=await ledger.replace(claim,etag);
   if(decision==='reject')return view(claim,p);
   let finished;
   try{await gate(request);}
   catch{finished={...claim,state:'rejected',result:{message:'Enforcer blocked or unavailable. No BD call made.'}};await ledger.replace(finished,next);return view(finished,p);}
   try{const result=await execute(p,key,signal);finished={...claim,state:'succeeded',result};}
   catch{finished={...claim,state:'outcome_unknown',result:{message:'Directory call failed or was interrupted. Inspect the live directory before proposing a new change. No automatic retry.'}};}
   await ledger.replace(finished,next);return view(finished,p);
  }
 };
}
