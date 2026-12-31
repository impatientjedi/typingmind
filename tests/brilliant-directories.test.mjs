import test from 'node:test';
import assert from 'node:assert/strict';
import {createBDHandler as originalBD} from '../connector/brilliant-directories.mjs';
import {createRouter} from '../connector/router.mjs';
const allowGate=async()=>{};
const createBDHandler=(env,send,ledger)=>originalBD(env,send,ledger,allowGate);

const host='https://typingmind-standalone.vercel.app';
const env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'mock_private_connector_secret_12345',MCP_BD_SITES:'https://scooperfinder.com,https://second.example'};
const key='mock_bd_key_12345678901234567890';
const call=(name,args={})=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const req=(rpc=call('bd_verify_connection'),{site='https://scooperfinder.com',apiKey=key,authorization='Bearer '+env.MCP_AUTH_TOKEN,origin=host,destination='https://brilliantmcp.com',method='POST'}={})=>new Request(host+'/mcp-connect',{method:'POST',headers:{authorization,origin,'content-type':'application/json'},body:JSON.stringify({url:destination,options:{method,headers:{'X-Api-Key':apiKey,'X-BD-Site-URL':site,Authorization:'must-not-forward'},body:JSON.stringify(rpc)}})});
const mock=(value)=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
test('BD route discovers exactly four read tools, without GitHub credentials',async()=>{
 const r=await createRouter('connect',env)(req({jsonrpc:'2.0',id:1,method:'tools/list'}));
 const result=(await r.json()).result;
 assert.equal(result.tools.length,4); assert.ok(result.tools.every(t=>t.annotations.readOnlyHint));
});
test('BD rejects wrong origin, credentials, unregistered URLs and preview deployments',async()=>{
 let n=0; const send=async()=>{n++;return mock({})};
 const h=createBDHandler(env,send);
 for(const [options,status] of [[{origin:'https://evil.example'},403],[{authorization:'bad'},401],[{apiKey:''},401],[{apiKey:env.MCP_AUTH_TOKEN},401],[{site:'https://unregistered.example'},403],[{site:'https://scooperfinder.com@evil.example'},403],[{site:'https://scooperfinder.com/api'},403],[{site:'http://scooperfinder.com'},403],[{method:'DELETE'},400],[{destination:'https://evil.example'},400]])assert.equal((await h(req(undefined,options))).status,status);
 assert.equal((await createBDHandler({...env,VERCEL_ENV:'preview'},send)(req())).status,403);assert.equal(n,0);
});
test('each site has independently routed credentials; never forwards unrelated headers',async()=>{
 let n=0; const handler=createBDHandler(env,async(url,options)=>{
  n++;const site=n===1?'https://scooperfinder.com':'https://second.example';
  assert.equal(url,site+'/api/v2/token/verify');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  assert.equal(options.headers['X-Api-Key'],n===1?key:key+'2');assert.equal(options.headers.Authorization,undefined);
  return mock({status:'success',message:{website:site,key:key}});
 });
 for(const [site,apiKey] of [['https://scooperfinder.com',key],['https://second.example',key+'2']]){
 const r=await handler(req(undefined,{site,apiKey}));assert.deepEqual(JSON.parse((await r.json()).result.content[0].text),{site,verified:true});
 }
});
test('BD blocks mutation and arbitrary parameters before network calls',async()=>{
 let n=0;const h=createBDHandler(env,async()=>{n++});
 for(const c of [call('create_user'),call('bd_list_members',{url:'https://evil.example'}),call('bd_list_members',{limit:100}),call('bd_verify_connection',{site:'https://second.example'}),call('bd_list_members',{page:'x&include_token=1'})])assert.equal((await (await h(req(c))).json()).error.code,-32602);
 assert.equal(n,0);
});
test('BD member projections retain pagination but strip credentials, email, card and unknown fields',async()=>{
 const h=createBDHandler(env,async(url,opt)=>{
 assert.equal(url,'https://scooperfinder.com/api/v2/user/get?limit=2&page=abc');
 return mock({status:'success',message:[{user_id:1,company:'Test',email:'private',card_info:'secret',api_token:key,website:key}],total:'1',next_page:'foo'});
 });
 const r=await h(req(call('bd_list_members',{limit:2,page:'abc'})));
 assert.deepEqual(JSON.parse((await r.json()).result.content[0].text),{site:'https://scooperfinder.com',records:[{user_id:1,company:'Test'}],total:1,next_page:'foo'});
});
test('BD failures and mismatched site identity never return provider secrets',async()=>{
 for(const response of [()=>{throw Error(key)},()=>mock({status:'error',message:key}),()=>mock({status:'success',message:{website:'https://second.example',key}})]){
 const r=await createBDHandler(env,response)(req());const t=await r.text();assert.ok(JSON.parse(t).result.isError);assert.ok(!t.includes(key));
 }
});
