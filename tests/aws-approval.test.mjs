import test from 'node:test';
import assert from 'node:assert/strict';
import {createChangeHandler as originalChange,createApprovalHandler as originalApproval,service as originalService,host} from '../connector/aws-approval.mjs';
import {plan,catalogFor} from '../connector/aws-change-catalog.mjs';
import {policies} from '../connector/aws-change-policies.mjs';
import {createRouter} from '../connector/router.mjs';
const allowGate=async()=>{};
const createChangeHandler=(kind,route,env,ledger)=>originalChange(kind,route,env,ledger,allowGate);
const createApprovalHandler=(env,ledger,execute)=>originalApproval(env,ledger,execute,allowGate);
const service=(env,ledger,execute,now)=>originalService(env,ledger,execute,now,allowGate);

const env={VERCEL_ENV:'production',MCP_AWS_CHANGES_ENABLED:'true',MCP_AUTH_TOKEN:'a'.repeat(64),MCP_APPROVAL_OWNER_TOKEN:'b'.repeat(64),MCP_AWS_OPERATIONS_ROLE_ARN:'arn:aws:iam::123456789012:role/Operations',MCP_AWS_IAM_ROLE_ARN:'arn:aws:iam::123456789012:role/IAM',MCP_APPROVAL_BUCKET:'approval-ledger',MCP_APPROVAL_LEDGER_ROLE_ARN:'arn:aws:iam::123456789012:role/Ledger'};
const memory=()=>{const records=new Map();return {async create(r){if(records.has(r.id))throw Error();records.set(r.id,{record:structuredClone(r),etag:'1'});},async get(id){if(!records.has(id))throw Error();return structuredClone(records.get(id));},async replace(r,etag){const current=records.get(r.id);if(current.etag!==etag)throw Error();const next=String(+etag+1);records.set(r.id,{record:structuredClone(r),etag:next});return next;}}};
const request=(url,body,token=env.MCP_AUTH_TOKEN,origin=host)=>new Request(host+url,{method:'POST',headers:{authorization:'Bearer '+token,origin,'content-type':'application/json'},body:JSON.stringify(body)});
const rpc=(name,args={})=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const power={region:'us-east-1',instanceId:'i-0123456789abcdef0',action:'stop'};
test('proposal, inspect, reject or approve once, simultaneous approval does not replay',async()=>{
 let calls=0;const ledger=memory(),svc=service(env,ledger,async p=>{calls++;assert.equal(p.operation,'StopInstances');return {requestId:'mock'};});
 const r=await svc.propose('operations','aws_propose_instance_power',power);
 assert.equal(calls,0);assert.equal(r.state,'pending');assert.equal((await svc.inspect(r.id)).digest,r.digest);
 await assert.rejects(()=>svc.decide(r.id,'tampered','approve'));
 const results=await Promise.allSettled([svc.decide(r.id,r.digest,'approve'),svc.decide(r.id,r.digest,'approve')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls,1);
 assert.equal((await svc.status(r.id,'operations')).state,'succeeded');
 await assert.rejects(()=>svc.status(r.id,'iam'));
 const other=await svc.propose('operations','aws_propose_instance_power',power);await svc.decide(other.id,other.digest,'reject');
 await assert.rejects(()=>svc.decide(other.id,other.digest,'approve'));assert.equal(calls,1);
});
test('expiry, deployment changes, AWS failure, ledger failure all fail closed',async()=>{
 let now=1000,calls=0;const ledger=memory(),svc=service(env,ledger,async()=>{calls++;throw Error('secret');},()=>now);
 const r=await svc.propose('operations','aws_propose_instance_power',power);now=r.expiresAt;await assert.rejects(()=>svc.decide(r.id,r.digest,'approve'));
 const n=await svc.propose('operations','aws_propose_instance_power',power);
 await assert.rejects(()=>service({...env,MCP_AWS_OPERATIONS_ROLE_ARN:'arn:aws:iam::123456789012:role/Other'},ledger,async()=>{},()=>now).decide(n.id,n.digest,'approve'));
 assert.equal((await svc.decide(n.id,n.digest,'approve')).state,'outcome_unknown');await assert.rejects(()=>svc.decide(n.id,n.digest,'approve'));assert.equal(calls,1);
 const q=await svc.propose('operations','aws_propose_instance_power',power);const bad={...ledger,replace:async()=>{throw Error();}};
 await assert.rejects(()=>service(env,bad,async()=>{calls++},()=>now).decide(q.id,q.digest,'approve'));assert.equal(calls,1);
});
test('owner auth separate, MCP cannot execute or approve, same origin and production only',async()=>{
 const ledger=memory();let calls=0;const op=createChangeHandler('operations','direct',env,()=>ledger),owner=createApprovalHandler(env,()=>ledger,async()=>{calls++;return{}});
 const response=await (await op(request('/api/aws-operations',rpc('aws_propose_instance_power',power)))).json();
 const r=JSON.parse(response.result.content[0].text);const b={id:r.id,action:'approve',digest:(await ledger.get(r.id)).record.digest};
 assert.equal(calls,0);
 assert.equal((await owner(request('/api/aws-approval',b))).status,401);
 assert.equal((await owner(request('/api/aws-approval',b,env.MCP_APPROVAL_OWNER_TOKEN,'https://evil.example'))).status,403);
 assert.equal((await (await op(request('/api/aws-operations',rpc('approve',b)))).json()).error.code,-32602);
 assert.equal((await (await op(request('/api/aws-operations',rpc('aws_propose_restricted_user',{userName:'x'})))).json()).error.code,-32602);
 assert.equal((await owner(request('/api/aws-approval',b,env.MCP_APPROVAL_OWNER_TOKEN))).status,200);assert.equal(calls,1);
 assert.equal((await owner(request('/api/aws-approval',b,env.MCP_APPROVAL_OWNER_TOKEN))).status,409);assert.equal(calls,1);
 assert.equal((await createChangeHandler('operations','direct',{...env,VERCEL_ENV:'preview'})(request('/api/aws-operations',rpc('aws_propose_instance_power',power)))).status,403);
 assert.equal((await createApprovalHandler({...env,MCP_APPROVAL_OWNER_TOKEN:env.MCP_AUTH_TOKEN})(request('/api/aws-approval',b))).status,403);
});
test('fixed scope excludes deletions, arbitrary policies, ledger mutation and escalation',()=>{
 assert.equal(catalogFor('operations').length,5);assert.equal(catalogFor('iam').length,2);
 assert.throws(()=>plan('operations','aws_propose_bucket_cors',{bucket:env.MCP_APPROVAL_BUCKET,region:'us-east-1',origin:'https://x.com'},env));
 assert.throws(()=>plan('operations','aws_propose_dns_record',{zoneId:'ZTEST',name:'x.com',type:'A',value:'1.2.3.4',ttl:60,action:'DELETE'},env));
 assert.throws(()=>plan('iam','aws_propose_inventory_policy',{userName:'x',policyArn:'AdministratorAccess'},env));
 const x=plan('iam','aws_propose_restricted_user',{userName:'x'},env);assert.equal(x.parameters.Path,'/typingmind-managed/');assert.match(x.parameters.PermissionsBoundary,/TypingMindManagedInventoryBoundary$/);
 const p=policies('123456789012',env.MCP_APPROVAL_BUCKET);assert.ok(p.iam.Statement.every(s=>s.Resource.includes('/typingmind-managed/')));assert.ok(!JSON.stringify(p).includes('iam:PassRole'));assert.ok(!JSON.stringify(p).includes('s3:DeleteObject'));
});
test('router discovers both fixed destinations without running AWS',async()=>{
 const h=createRouter('connect',env);
 for(const [kind,count] of [['operations',6],['iam',3]]){
  const b={url:host+'/api/mcp/aws-'+kind,options:{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}};
  const r=await (await h(request('/mcp-connect',b))).json();assert.equal(r.result.tools.length,count);
 }
});

test('server gate blocks proposal and rechecks approved request without any AWS mutation',async()=>{
 const ledger=memory();let calls=0,checks=[];
 const gate=async request=>{checks.push(request.phase);if(request.phase==='execute')throw Error('policy changed');};
 const svc=originalService(env,ledger,async()=>{calls++;},Date.now,gate);
 const r=await svc.propose('operations','aws_propose_instance_power',power);
 assert.equal((await svc.decide(r.id,r.digest,'approve')).state,'rejected');
 assert.deepEqual(checks,['propose','execute']);assert.equal(calls,0);
 await assert.rejects(()=>originalService(env,memory(),async()=>{calls++;},Date.now,async()=>{throw Error('unavailable')}).propose('operations','aws_propose_instance_power',power));
 assert.equal(calls,0);
});