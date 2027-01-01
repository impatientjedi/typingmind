import test from 'node:test';
import assert from 'node:assert/strict';
import {bdService as originalBDService} from '../connector/bd-approval.mjs';
import {bdOperations,bdGroupTools,bdPlan,bdRequest} from '../connector/bd-rest.mjs';
import {createBDHandler as originalBD} from '../connector/brilliant-directories.mjs';
import {createApprovalHandler as originalApproval,host} from '../connector/aws-approval.mjs';
const allowGate=async()=>{};
const createBDHandler=(env,send,ledger)=>originalBD(env,send,ledger,allowGate);
const createApprovalHandler=(env,ledger,execute)=>originalApproval(env,ledger,execute,allowGate);
const bdService=(env,ledger,execute,now)=>{const svc=originalBDService(env,ledger,execute,now,allowGate);return {...svc,decide:(id,digest,decision,signal)=>svc.decide(id,digest,decision,signal,{confirmed:true,categories:[]})};};

const site='https://scooperfinder.com',key='test-BD-credential-111111111111',env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'a'.repeat(64),MCP_APPROVAL_OWNER_TOKEN:'b'.repeat(64),MCP_AWS_CHANGES_ENABLED:'true',MCP_BD_CHANGES_ENABLED:'true',MCP_BD_SITES:site+',https://second.example'};
function memory(){const map=new Map();return {map,async create(r){map.set(r.id,{record:structuredClone(r),etag:'1'})},async get(id){if(!map.has(id))throw Error();return structuredClone(map.get(id));},async replace(r,etag){const prev=map.get(r.id);if(prev.etag!==etag)throw Error();const next=String(+etag+1);map.set(r.id,{record:structuredClone(r),etag:next});return next;}}}
const rpc=(name,args)=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const req=(b,token=env.MCP_AUTH_TOKEN)=>new Request(host+'/mcp-connect',{method:'POST',headers:{authorization:'Bearer '+token,origin:host,'content-type':'application/json'},body:JSON.stringify({url:'https://brilliantmcp.com',options:{method:'POST',headers:{'X-BD-Site-URL':site,'X-Api-Key':key},body:JSON.stringify(b)}})});
const owner=(b,token=env.MCP_APPROVAL_OWNER_TOKEN)=>new Request(host+'/api/aws-approval',{method:'POST',headers:{authorization:'Bearer '+token,origin:host,'content-type':'application/json'},body:JSON.stringify(b)});
test('all baseline and reference REST operations discoverable in resource groups; failure closed on unknown fields',()=>{
 assert.ok(bdOperations.length>500);assert.ok(bdGroupTools.length>80);
 assert.equal(new Set(bdGroupTools.flatMap(t=>t.inputSchema.properties.operation.enum)).size,bdOperations.length);
 assert.throws(()=>bdPlan(site,'deleteUser',{user_id:1,url:'https://evil.example'},env));
 assert.throws(()=>bdPlan('https://unregistered.example','deleteUser',{user_id:1},env));
 assert.throws(()=>bdPlan(site,'deleteUser',{},env));
 assert.throws(()=>bdPlan(site,'getUser',{user_id:-1},env));
});
test('POST, PUT and DELETE proposals never send upstream and all fields and key are encrypted',async()=>{
 const ledger=memory();let calls=0;const h=createBDHandler(env,async()=>{calls++;throw Error()},()=>ledger);
 for(const [group,operation,args] of [['list_professions','createTopCategory',{name:'verification fixture',filename:'verification-fixture'}],['user','updateUser',{user_id:1,company:'verification fixture'}],['user','deleteUser',{user_id:1}],['website_design_settings','updateDesignSetting',{setting_id:1,setting_value:'verification fixture'}],['website_design_settings','applyDesignSettings',{changes:{set:[{name:'custom_1',value:'verification fixture',expect:'old'}]}}]]){
  const r=await h(req(rpc('bd_api_'+group,{operation,arguments:args})));
  const p=JSON.parse((await r.json()).result.content[0].text);assert.equal(p.state,'pending');
  const raw=JSON.stringify((await ledger.get(p.id)).record);assert.ok(!raw.includes(key)&&!raw.includes('verification fixture'));assert.equal(calls,0);
 }
 const rejected=await (await h(req(rpc('approve',{id:'x'})))).json();assert.equal(rejected.result.isError,true);assert.match(rejected.result.content[0].text,/BD_UNKNOWN_TOOL/);
});
test('owner auth required, exact immutable plan, one atomic execution and no cross-site status',async()=>{
 const ledger=memory();let n=0;const svc=bdService(env,ledger,async(p,k)=>{n++;assert.equal(k,key);assert.equal(p.method,'DELETE');assert.equal(p.url,site+'/api/v2/user/delete');assert.equal(p.body,'user_id=12');return {status:'success'}});
 const p=await svc.propose(site,'deleteUser',{user_id:12},key);
 const view=await svc.inspect(p.id);assert.equal(view.plan.arguments.user_id,12);assert.ok(!JSON.stringify(view).includes(key));
 await assert.rejects(()=>svc.status(p.id,'https://second.example',key));await assert.rejects(()=>svc.status(p.id,site,key+'x'));
 const page=createApprovalHandler(env,()=>ledger);
 assert.equal((await page(owner({id:p.id,action:'inspect'},env.MCP_AUTH_TOKEN))).status,401);
 assert.equal((await page(owner({id:p.id,action:'inspect'}))).status,200);
 await assert.rejects(()=>svc.decide(p.id,'wrong','approve'));
 const rs=await Promise.allSettled([svc.decide(p.id,view.digest,'approve'),svc.decide(p.id,view.digest,'approve')]);assert.equal(rs.filter(x=>x.status==='fulfilled').length,1);assert.equal(n,1);
 assert.equal((await svc.status(p.id,site,key)).state,'succeeded');
});
test('owner rejects through existing shared portal; replay blocked, expiry, tampering and provider failure fail closed',async()=>{
 const ledger=memory();let now=1000,n=0;const svc=bdService(env,ledger,async()=>{n++;throw Error('failure');},()=>now);
 // Shared page uses real clock, use a real-clock proposal for the portal test.
 const live=bdService(env,ledger),r=await live.propose(site,'deleteUser',{user_id:12},key);
 const v=await live.inspect(r.id),page=createApprovalHandler(env,()=>ledger);
 assert.equal((await page(owner({id:r.id,digest:v.digest,action:'reject'}))).status,200);
 assert.equal((await page(owner({id:r.id,digest:v.digest,action:'approve'}))).status,409);
 const p=await svc.propose(site,'deleteUser',{user_id:12},key),a=await svc.inspect(p.id);now=p.expiresAt;
 await assert.rejects(()=>svc.decide(p.id,a.digest,'approve'));
 const q=await svc.propose(site,'deleteUser',{user_id:12},key),b=await svc.inspect(q.id);
 assert.equal((await svc.decide(q.id,b.digest,'approve')).state,'outcome_unknown');await assert.rejects(()=>svc.decide(q.id,b.digest,'approve'));assert.equal(n,1);
 const z=await svc.propose(site,'deleteUser',{user_id:12},key);ledger.map.get(z.id).record.sealed.ct='corrupt';await assert.rejects(()=>svc.inspect(z.id));
});
test('GET is routed only to allowlisted HTTPS REST path and credentials redacted from results',async()=>{
 const p=bdPlan(site,'getUser',{user_id:12},env);
 const data=await bdRequest(p,key,undefined,async(url,options)=>{assert.equal(url,site+'/api/v2/user/get/12');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');return new Response(JSON.stringify({status:'success',message:[{user_id:12,api_token:key,password:'not-returned',company:'Example',note:key}]}))});
 assert.equal(data.message[0].company,'Example');assert.ok(!JSON.stringify(data).includes(key));assert.ok(!JSON.stringify(data).includes('not-returned'));
});

test('BD exact approval rechecks fresh server policy before provider write',async()=>{
 const ledger=memory();let calls=0;
 const svc=originalBDService(env,ledger,async()=>{calls++;},Date.now,async q=>{if(q.phase==='execute')throw Error('Never');});
 const p=await svc.propose(site,'deleteUser',{user_id:12},key),v=await svc.inspect(p.id);
 await assert.rejects(()=>svc.decide(p.id,v.digest,'approve'));
 assert.equal((await svc.decide(p.id,v.digest,'approve',undefined,{confirmed:true,categories:[]})).state,'rejected');
 assert.equal(calls,0);
});