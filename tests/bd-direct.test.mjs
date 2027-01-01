import test from 'node:test';
import assert from 'node:assert/strict';
import {createBDHandler} from '../connector/brilliant-directories.mjs';
import {bdOperations,bdGroupTools,bdPlan,bdRequest} from '../connector/bd-rest.mjs';
import {createApprovalHandler,host} from '../connector/aws-approval.mjs';

const site='https://scooperfinder.com',key='test-BD-credential-111111111111';
const env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'a'.repeat(64),MCP_BD_SITES:site+',https://second.example'};
const rpc=(name,args)=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const req=(b,token=env.MCP_AUTH_TOKEN)=>new Request(host+'/mcp-connect',{method:'POST',headers:{authorization:'Bearer '+token,origin:host,'content-type':'application/json'},body:JSON.stringify({url:'https://brilliantmcp.com',options:{method:'POST',headers:{'X-BD-Site-URL':site,'X-Api-Key':key},body:JSON.stringify(b)}})});
const call=async(h,group,operation,args)=> (await (await h(req(rpc('bd_api_'+group,{operation,arguments:args})))).json()).result;
const result=r=>JSON.parse(r.content[0].text);

test('all supported operations retain fixed routes and reject malformed targets',()=>{
 assert.equal(bdOperations.length,599);assert.equal(bdGroupTools.length,86);
 assert.equal(new Set(bdGroupTools.flatMap(t=>t.inputSchema.properties.operation.enum)).size,bdOperations.length);
 assert.throws(()=>bdPlan(site,'deleteUser',{user_id:1,url:'https://evil.example'},env));
 assert.throws(()=>bdPlan('https://unregistered.example','deleteUser',{user_id:1},env));
 assert.throws(()=>bdPlan(site,'deleteUser',{},env));
 assert.throws(()=>bdPlan(site,'getUser',{user_id:-1},env));
});
test('POST, PUT, DELETE and cache refresh execute directly once without policy, owner token or ledger',async()=>{
 const requests=[
  ['list_professions','createTopCategory',{name:'fixture',filename:'fixture'},'POST','/api/v2/list_professions/create'],
  ['user','updateUser',{user_id:1,company:'fixture'},'PUT','/api/v2/user/update'],
  ['user','deleteUser',{user_id:1},'DELETE','/api/v2/user/delete'],
  ['website_settings','refreshSiteCache',{},'POST','/api/v2/website_settings/refreshCache'],
  ['website_design_settings','applyDesignSettings',{changes:{set:[{name:'custom_1',value:'fixture',expect:'old'}]}},'POST','/api/v2/website_design_settings/apply']
 ];
 for(const [group,op,args,method,path] of requests){
  let calls=0;
  const h=createBDHandler(env,async(url,options)=>{
   calls++;assert.equal(url,site+path);assert.equal(options.method,method);assert.equal(options.redirect,'error');
   assert.equal(options.headers['X-Api-Key'],key);assert.equal(options.headers['content-type'],'application/x-www-form-urlencoded');
   assert.equal(options.headers.authorization,undefined);assert.equal(options.body,bdPlan(site,op,args,env).body);
   return Response.json({status:'success',message:{id:1,detail:'actual provider response',api_key:key}});
  });
  const r=await call(h,group,op,args);assert.equal(r.isError,undefined,JSON.stringify(r));assert.equal(calls,1);
  assert.deepEqual(result(r),{status:'success',message:{id:1,detail:'actual provider response'}});
 }
});
test('POST search preserves all results and pagination with credential redaction',async()=>{
 let calls=0;const h=createBDHandler(env,async(url,options)=>{
  calls++;assert.equal(url,site+'/api/v2/user/search');assert.equal(options.method,'POST');
  return Response.json({status:'success',message:[{user_id:1,company:'First',password:'hidden'},{user_id:2,company:'Second',notes:key}],total:'2',next_page:'fixture'});
 });
 const r=await call(h,'user','searchUsers',{});assert.equal(calls,1);
 assert.deepEqual(result(r),{status:'success',message:[{user_id:1,company:'First'},{user_id:2,company:'Second',notes:'[redacted]'}],total:'2',next_page:'fixture'});
});
test('provider permission denial is returned for each method; no retries or alternate calls',async()=>{
 for(const [op,args] of [['getUser',{user_id:1}],['searchUsers',{}],['updateUser',{user_id:1}],['deleteUser',{user_id:1}]]){
  for(const [status,code] of [[401,'BD_AUTH'],[403,'BD_PERMISSION'],[429,'BD_RATE_LIMIT']]){
   let n=0;const h=createBDHandler(env,async()=>{n++;return new Response(key,{status});});
   const r=await call(h,'user',op,args);assert.equal(n,1);assert.equal(r.isError,true);assert.match(r.content[0].text,new RegExp(code));assert.ok(!JSON.stringify(r).includes(key));
  }
 }
});
test('interrupted or unconfirmed mutations are never retried or reported as successful',async()=>{
 for(const [send,code] of [[()=>{throw Error(key)},'BD_OUTCOME_UNKNOWN'],[()=>new Response('invalid JSON'),'BD_OUTCOME_UNKNOWN'],[()=>new Response('',{status:503}),'BD_OUTCOME_UNKNOWN'],[()=>Response.json({status:'error',message:key}),'BD_RESPONSE']]){
  let n=0;const h=createBDHandler(env,async()=>{n++;return send();});
  const r=await call(h,'user','updateUser',{user_id:1});assert.equal(n,1);assert.equal(r.isError,true);assert.match(r.content[0].text,new RegExp(code));assert.match(r.content[0].text,/before retrying/);assert.ok(!JSON.stringify(r).includes(key));
 }
});
test('GET is routed only to allowlisted HTTPS REST path and credentials redacted',async()=>{
 const p=bdPlan(site,'getUser',{user_id:12},env);
 const data=await bdRequest(p,key,undefined,async(url,options)=>{
  assert.equal(url,site+'/api/v2/user/get/12');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  return Response.json({status:'success',message:[{user_id:12,api_token:key,password:'not-returned',company:'Example',note:key}]});
 });
 assert.equal(data.message[0].company,'Example');assert.ok(!JSON.stringify(data).includes(key));assert.ok(!JSON.stringify(data).includes('not-returned'));
});
test('legacy BD approval records cannot be inspected, approved or executed through AWS portal',async()=>{
 const awsEnv={...env,MCP_APPROVAL_OWNER_TOKEN:'b'.repeat(64),MCP_AWS_CHANGES_ENABLED:'true'};
 const id='12345678-1234-4123-8123-123456789012';
 const ledger={get:async()=>({record:{id,plan:{kind:'bd'},state:'pending',sealed:{ct:'old'}},etag:'1'}),replace:async()=>assert.fail('must not claim'),create:async()=>assert.fail('must not create')};
 const h=createApprovalHandler(awsEnv,()=>ledger,async()=>assert.fail('must not execute'),async()=>assert.fail('must not call policy'));
 for(const action of ['inspect','approve','reject']){
  const response=await h(new Request(host+'/api/aws-approval',{method:'POST',headers:{authorization:'Bearer '+awsEnv.MCP_APPROVAL_OWNER_TOKEN,origin:host,'content-type':'application/json'},body:JSON.stringify({id,action,digest:'old'})}));
  assert.equal(response.status,409);assert.match(await response.text(),/Legacy BD request retired/);
 }
});
