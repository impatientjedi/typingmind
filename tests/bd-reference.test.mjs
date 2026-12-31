import test from 'node:test';
import assert from 'node:assert/strict';
import baseline from '../connector/bd-rest-catalog.json' with {type:'json'};
import {bdOperations,bdGroupTools,bdPlan,bdRequest,bdOperation} from '../connector/bd-rest.mjs';
import {bdReferenceModels} from '../connector/bd-reference.mjs';
import {bdGate,bdReadKinds} from '../connector/enforcer.mjs';
const site='https://fixture.example',env={MCP_BD_SITES:site},key='synthetic-fixture-key';
const plan=(id,args={})=>bdPlan(site,id,args,env);
const response=message=>Response.json({status:'success',message});
test('all original operations and every non-excluded reference route are exposed exactly once',()=>{
 for(const op of baseline)assert.deepEqual(bdOperation(op.id),op);
 assert.equal(new Set(bdOperations.map(o=>o.id)).size,bdOperations.length);
 assert.equal(new Set(bdOperations.map(o=>o.method+' '+o.path)).size,bdOperations.length);
 for(const [model,entry] of Object.entries(bdReferenceModels)){
  for(const [method,path,reason] of entry.routes){
   const exists=bdOperations.some(o=>o.method===method&&o.path===path);
   if(!reason)assert.ok(exists,method+' '+path);
   else assert.equal(exists,false,method+' '+path+' '+reason);
  }
  if(entry.routes.some(r=>r.length===2)&&model!=='site_info')assert.ok(bdGroupTools.some(t=>t.name==='bd_api_'+model),model);
 }
 for(const group of ['bd_api_keys','password_retrieval_sessions','universal_search_cache'])assert.ok(!bdGroupTools.some(t=>t.name==='bd_api_'+group));
});
test('design reads support context, exact names, filters and documented bare field arrays',async()=>{
 const p=plan('getDesignSettingsContext',{names:'website_css,website_footer'});
 assert.deepEqual(bdReadKinds(p),[]);assert.deepEqual(bdReadKinds(plan('getDesignSettingsContext')),['export']);
 const r=await bdRequest(p,key,undefined,async(u,o)=>{
  assert.equal(new URL(u).searchParams.get('names'),'website_css,website_footer');assert.equal(o.method,'GET');
  return response({values:{website_css:'.saved {}',website_footer:'footer',unrequested:'hidden',recaptcha_secret_key:'hidden'},layouts_active:false});
 });
 assert.deepEqual(r.message.values,{website_css:'.saved {}',website_footer:'footer'});
 const f=await bdRequest(plan('getDesignSettingFields'),key,undefined,async()=>Response.json([{key:'setting_value',label:'Setting value',required:1},{key:'api_key',label:'secret',required:0}]));
 assert.deepEqual(f.message,[{key:'setting_value',label:'Setting value',required:1}]);
 assert.throws(()=>plan('getDesignSettingsContext',{names:'api_key'}));
 const filters=plan('listDesignSettings',{property:['setting_name','layout_group'],property_value:['website_css','default_layout'],property_logic:['eq','eq']});
 assert.deepEqual(new URL(filters.url).searchParams.getAll('property[]'),['setting_name','layout_group']);
});
test('design apply form JSON requires expected values, refuses sitewide code, deletion classified',()=>{
 const changes={set:[{name:'custom_1',value:'#fff',expect:'#eee'}],delete:[{name:'custom_2',expect:'old'}],refresh:true};
 const p=plan('applyDesignSettings',{changes});assert.equal(p.method,'POST');
 assert.deepEqual(JSON.parse(new URLSearchParams(p.body).get('changes')),changes);
 assert.deepEqual(bdGate(p,'propose','id','hash').categories,['live','settings','delete']);
 assert.throws(()=>plan('applyDesignSettings',{changes:{set:[{name:'website_css',value:'.saved{}',expect:''}]}}));
 assert.throws(()=>plan('applyDesignSettings',{changes:{set:[{name:'custom_1',value:'x'}]}}));
 assert.throws(()=>plan('applyDesignSettings',{changes:{set:[{name:'custom_1',value:'x',expect:null},{name:'CUSTOM_1',value:'y',expect:null}]}}));
});
test('custom CSS update is exact PUT and validates record before sending, sensitive targets fail closed',async()=>{
 const p=plan('updateDesignSetting',{setting_id:23,setting_value:'.saved {display:none}'});
 let calls=[];
 await bdRequest(p,key,undefined,async(u,o)=>{calls.push(o.method);if(o.method==='GET')return response([{setting_id:'23',setting_name:'website_css',setting_value:'old'}]);assert.equal(new URLSearchParams(o.body).get('setting_value'),'.saved {display:none}');return response({setting_id:23});});
 assert.deepEqual(calls,['GET','PUT']);calls=[];
 await assert.rejects(()=>bdRequest(plan('updateWebsiteSetting',{id:23,result:'new'}),key,undefined,async(u,o)=>{calls.push(o.method);return response([{id:'23',field:'recaptcha_secret_key',result:'unseen'}]);}));
 assert.deepEqual(calls,['GET']);
});
test('key/value secrets and backup snapshots are redacted; settings value filters disallowed',async()=>{
 const result=await bdRequest(plan('getWebsiteSetting',{id:1}),key,undefined,async()=>response([{id:1,field:'sendgrid_api_key',result:'should-not-escape'}]));
 assert.ok(!JSON.stringify(result).includes('should-not-escape'));
 assert.throws(()=>plan('listWebsiteSettings',{property:'result',property_value:'secret'}));
 const op=bdOperations.find(o=>o.path==='/api/v2/bd_history/get/{id}');
 const history=await bdRequest(plan(op.id,{id:1}),key,undefined,async()=>response([{id:1,content:'should-not-escape'}]));
 assert.ok(!JSON.stringify(history).includes('should-not-escape'));
});
