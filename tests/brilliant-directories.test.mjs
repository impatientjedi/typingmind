import test from 'node:test';
import assert from 'node:assert/strict';
import {createBDHandler} from '../connector/brilliant-directories.mjs';
import {createRouter} from '../connector/router.mjs';

const host='https://typingmind-standalone.vercel.app';
const env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'mock_private_connector_secret_12345',MCP_BD_SITES:'https://scooperfinder.com,https://second.example'};
const key='mock_bd_key_12345678901234567890';
const call=(name,args={})=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const req=(rpc=call('bd_verify_connection'),{site='https://scooperfinder.com',apiKey=key,authorization='Bearer '+env.MCP_AUTH_TOKEN,origin=host,destination='https://brilliantmcp.com',method='POST'}={})=>new Request(host+'/mcp-connect',{method:'POST',headers:{authorization,origin,'content-type':'application/json'},body:JSON.stringify({url:destination,options:{method,headers:{'X-Api-Key':apiKey,'X-BD-Site-URL':site,Authorization:'must-not-forward'},body:JSON.stringify(rpc)}})});
const mock=(value)=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
test('BD route discovers the entire catalog without GitHub, Enforcer or approval credentials',async()=>{
 const r=await createRouter('connect',env)(req({jsonrpc:'2.0',id:1,method:'tools/list'}));
 const result=(await r.json()).result;
 assert.equal(result.tools.length,91); assert.ok(result.tools.some(t=>t.name==='bd_operation_schema')); assert.ok(result.tools.some(t=>t.name==='bd_api_user')); assert.ok(!result.tools.some(t=>t.name==='bd_change_status')); assert.ok(result.tools.slice(0,4).every(t=>t.annotations.readOnlyHint));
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
test('BD blocks undocumented tools and arbitrary parameters before network calls',async()=>{
 let n=0;const h=createBDHandler(env,async()=>{n++});
 for(const [c,code] of [[call('create_user'),'BD_UNKNOWN_TOOL'],[call('bd_list_members',{url:'https://evil.example'}),'BD_INVALID_ARGUMENTS'],[call('bd_list_members',{limit:100}),'BD_INVALID_ARGUMENTS'],[call('bd_verify_connection',{site:'https://second.example'}),'BD_INVALID_ARGUMENTS'],[call('bd_list_members',{page:'x&include_token=1'}),'BD_INVALID_ARGUMENTS']]){
  const r=await (await h(req(c))).json();
  assert.equal(r.error,undefined);assert.equal(r.result.isError,true);assert.match(r.result.content[0].text,new RegExp(code));
 }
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

test('ordinary and previously guarded BD reads and writes use only provider API key permissions',async()=>{
 const upstream=[];
 const h=createBDHandler(env,async(url,opts)=>{
  upstream.push({url,method:opts.method});assert.ok(url.startsWith('https://scooperfinder.com/api/v2/'));
  assert.equal(opts.headers['X-Api-Key'],key);
  const msg=url.includes('/token/')?{website:'https://scooperfinder.com'}:url.includes('/user/get')?[{user_id:1,company:'synthetic fixture'}]:{website_id:59691};
  return mock({status:'success',message:msg});
 });
 for(const c of [call('bd_verify_connection'),call('bd_api_token',{operation:'verifyToken',arguments:{}}),call('bd_api_site_info',{operation:'getSiteInfo',arguments:{}}),call('bd_list_members'),call('bd_api_user',{operation:'getUser',arguments:{user_id:1}}),call('bd_api_user',{operation:'updateUser',arguments:{user_id:1,company:'synthetic fixture'}})]){
  const r=await (await h(req(c))).json();assert.ok(!r.result?.isError,JSON.stringify(r));assert.ok(r.result);
 }
 assert.equal(upstream.length,6);assert.equal(upstream.at(-1).method,'PUT');
});
test('provider HTTP diagnostics on convenience and grouped reads never expose upstream bodies or keys',async()=>{
 const config=env;
 for(const request of [call('bd_verify_connection'),call('bd_api_token',{operation:'verifyToken',arguments:{}})]){
  for(const [status,code] of [[401,'BD_AUTH'],[403,'BD_PERMISSION'],[429,'BD_RATE_LIMIT'],[503,'BD_UNAVAILABLE'],[400,'BD_HTTP']]){
   const h=createBDHandler(config,async()=>new Response(key,{status}));
   const r=await (await h(req(request))).json();assert.equal(r.result.isError,true);assert.match(r.result.content[0].text,new RegExp(code));assert.ok(!JSON.stringify(r).includes(key));
  }
 }
});

const restConfig=env;
const groupCall=(operation,args,group='website_design_settings')=>call('bd_api_'+group,{operation,arguments:args});
test('invalid ScooperFinder design filters are MCP tool results with the exact correction, without calling BD',async()=>{
 const h=createBDHandler(restConfig,async()=>assert.fail('BD must not be called'));
 for(const setting of ['website_footer','website_css']){
  const response=await h(req(groupCall('listDesignSettings',{property:'name',property_value:setting,limit:5})));
  const r=await response.json();
  assert.equal(response.status,200);assert.equal(r.id,1);assert.equal(r.error,undefined);
  assert.equal(r.result.isError,true);assert.equal(r.result.content[0].type,'text');
  assert.match(r.result.content[0].text,/BD_INVALID_ARGUMENTS/);
  assert.match(r.result.content[0].text,/property: "setting_name"/);
  assert.match(r.result.content[0].text,/property_logic: "eq"/);
  assert.match(r.result.content[0].text,/No directory operation was made/);
  assert.ok(!JSON.stringify(r).includes(key));
 }
});
test('schema explains lookup field and corrected read reaches the expected REST URL',async()=>{
 let calls=0;
 const h=createBDHandler(restConfig,async(url,opt)=>{
  calls++;assert.equal(opt.method,'GET');const u=new URL(url);
  assert.equal(u.pathname,'/api/v2/website_design_settings/get');assert.equal(u.searchParams.get('property'),'setting_name');
  assert.equal(u.searchParams.get('property_value'),'website_css');assert.equal(u.searchParams.get('property_logic'),'eq');assert.equal(u.searchParams.get('limit'),'5');
  return mock({status:'success',message:[{setting_id:1,setting_name:'website_css',setting_value:'.fixture {}'}]});
 });
 const schema=await (await h(req(call('bd_operation_schema',{operation:'listDesignSettings'})))).json();
 assert.match(JSON.parse(schema.result.content[0].text).params.property.description,/setting_name/);
 const r=await (await h(req(groupCall('listDesignSettings',{property:'setting_name',property_value:'website_css',property_logic:'eq',limit:5})))).json();
 assert.equal(r.result.isError,undefined);assert.equal(JSON.parse(r.result.content[0].text).message[0].setting_id,1);
 assert.equal(calls,1);
});
test('malformed known tool arguments give field-specific guidance without echoing data or reaching provider',async()=>{
 const h=createBDHandler(restConfig,async()=>assert.fail('must not call BD'));
 const sensitive='synthetic-private-input';
 for(const [c,expected] of [
  [groupCall('getDesignSetting',{}),/Missing required argument arguments.setting_id/],
  [groupCall('listDesignSettings',{limit:101}),/arguments.limit.*integer.*at least 1.*at most 100/],
  [groupCall('listDesignSettings',{[sensitive]:sensitive}),/unsupported fields/],
  [groupCall('getDesignSetting',{setting_id:sensitive}),/arguments.setting_id.*integer/],
  [groupCall('getDesignSetting',null),/arguments must be an object/],
  [groupCall('applyDesignSettings',{changes:{set:[{name:'custom_1',value:'value'}]}}),/arguments.changes.set.0..expect/],
  [groupCall('applyDesignSettings',{changes:{set:[{name:'website_css',value:'.fixture {}',expect:null}]}}),/cannot modify site-wide code.*updateDesignSetting/],
  [groupCall('getDesignSettingsContext',{names:sensitive+'-token'}),/verified non-sensitive setting names/],
  [groupCall('listDesignSettings',{property:'setting_value',property_value:sensitive}),/setting metadata/],
  [groupCall('listDesignSettings',{order_column:sensitive}),/arguments.order_column/],
  [groupCall('listDesignSettings',{group_by:sensitive}),/arguments.group_by/],
  [groupCall('getSiteInfo',{}),/belongs to bd_api_site_info/],
  [groupCall(sensitive,{}),/Unknown operation/],
  [groupCall('listDesignSettings',{property_value:key}),/Do not include credentials/],
  [call('bd_api_website_design_settings',{operation:'listDesignSettings',unexpected:{}}),/Supply exactly operation/],
  [call('bd_operation_schema',{operation:sensitive}),/Unknown operation/],
  [call('bd_operation_schema',{extra:sensitive}),/requires exactly one string argument/],
  [call('bd_list_members',{limit:sensitive}),/limit must be an integer from 1 to 25/],
  [call('bd_list_members',{page:sensitive+'&token=1'}),/opaque next_page cursor/]
 ]){
  const response=await h(req(c));const r=await response.json();
  assert.equal(response.status,200);assert.equal(r.error,undefined);assert.equal(r.result.isError,true);
  const t=r.result.content[0].text;assert.match(t,/BD_INVALID_ARGUMENTS/);assert.match(t,expected);
  assert.ok(!t.includes(sensitive)&&!t.includes(key),t);
 }
});
test('retired status and unknown tools are actionable tool errors but protocol failures retain RPC envelope',async()=>{
 const h=createBDHandler(env,async()=>assert.fail());
 for(const [c,code] of [[call('bd_change_status',{id:'legacy'}),'BD_UNKNOWN_TOOL'],[call('bd_operation_schema'),'BD_INVALID_ARGUMENTS'],[call('approve'),'BD_UNKNOWN_TOOL']]){
  const r=await (await h(req(c))).json();assert.equal(r.result.isError,true);assert.match(r.result.content[0].text,new RegExp(code));assert.equal(r.error,undefined);
 }
 for(const [c,code] of [[{jsonrpc:'2.0',id:1,method:'unknown'},-32601],[{jsonrpc:'2.0',id:1,method:'initialize',params:{}},-32602]]){
  const r=await (await h(req(c))).json();assert.equal(r.error.code,code);assert.equal(r.result,undefined);
 }
});
