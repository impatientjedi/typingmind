import test from 'node:test';
import assert from 'node:assert/strict';
import {createBDHandler as originalBD} from '../connector/brilliant-directories.mjs';
import {bdService as originalBDService} from '../connector/bd-approval.mjs';
import {inspectPlan,inspectPage,parseSelector,inspectTool} from '../connector/bd-inspect.mjs';

const host='https://typingmind-standalone.vercel.app';
const site='https://scooperfinder.com';
const key='mock_bd_key_12345678901234567890';
const env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'mock_private_connector_secret_12345',MCP_BD_SITES:site,MCP_APPROVAL_OWNER_TOKEN:'b'.repeat(64),MCP_BD_CHANGES_ENABLED:'true'};
const allowGate=async()=>{};
const call=(name,args={})=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const req=rpc=>new Request(host+'/mcp-connect',{method:'POST',headers:{authorization:'Bearer '+env.MCP_AUTH_TOKEN,origin:host,'content-type':'application/json'},body:JSON.stringify({url:'https://brilliantmcp.com',options:{method:'POST',headers:{'X-Api-Key':key,'X-BD-Site-URL':site},body:JSON.stringify(rpc)}})});
const text=async r=>JSON.parse((await r.json()).result.content[0].text);
function memory(){const map=new Map();return {map,async create(r){map.set(r.id,{record:structuredClone(r),etag:'1'})},async get(id){if(!map.has(id))throw Error();return structuredClone(map.get(id));},async replace(r,etag){const prev=map.get(r.id);if(prev.etag!==etag)throw Error();const next=String(+etag+1);map.set(r.id,{record:structuredClone(r),etag:next});return next;}}}

// Synthetic ScooperFinder-like site: one stylesheet holds the floating Saved pill.
function fakeSite(){
 const state={css:'.sfv-pill{position:fixed;right:16px}@media (max-width:600px){.sfv-pill{bottom:80px}}',urls:[],headers:[],redirects:[]};
 const page='<!doctype html><html><head><title>Scooper Finder</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/site.css"><link rel="stylesheet" href="https://cdn.other.example/x.css"><script src="https://evil.example/a.js"></script></head><body><main><!-- <div class="sfv-pill">comment</div> --><button class="sfv-pill sfv-open" data-count="0" aria-label="Saved">Saved</button></main></body></html>';
 state.send=async(url,options)=>{
  state.urls.push(url);state.headers.push(options.headers);state.redirects.push(options.redirect);
  const u=new URL(url);
  if(u.origin!==site)assert.fail('cross-origin request: '+url);
  if(u.pathname==='/css/site.css')return new Response(state.css);
  if(u.pathname==='/')return new Response(page);
  if(u.pathname==='/missing')return new Response('nope',{status:404});
  if(u.pathname==='/json')return new Response('{"a":1}');
  assert.fail('unexpected request: '+url);
 };
 return state;
}

test('selector and path validation fail closed with field guidance',()=>{
 assert.deepEqual(parseSelector('div.sfv-pill#x'),{tag:'div',id:'x',classes:['sfv-pill']});
 for(const bad of ['','a b','a>b','.a,.b','#a#b','.',':hover','[x]','x'.repeat(101),null,5])assert.throws(()=>parseSelector(bad),TypeError);
 for(const args of [null,[],{},{selector:'.a',extra:1},{selector:'.a',path:'//evil.example'},{selector:'.a',path:'https://evil.example/'},{selector:'.a',path:'/a?b=1'},{selector:'.a',path:'/../x'},{selector:'.a',path:5}])assert.throws(()=>inspectPlan(site,args),TypeError);
 assert.equal(inspectPlan(site,{selector:'.a'}).url,site+'/');
 assert.equal(inspectPlan(site,{selector:'.a',path:'/about/contact'}).url,site+'/about/contact');
});

test('inspection finds the rendered pill, its CSS rules and @media context, sending no credentials',async()=>{
 const s=fakeSite();
 const r=await inspectPage(inspectPlan(site,{selector:'.sfv-pill'}),s.send,undefined,key);
 assert.equal(r.found,true);assert.equal(r.elements.length,1);
 assert.equal(r.elements[0].tag,'button');assert.deepEqual(r.elements[0].classes,['sfv-pill','sfv-open']);assert.equal(r.elements[0].attributes['aria-label'],'Saved');
 assert.deepEqual(r.elements[0].ancestors,['html','body','main']);
 assert.equal(r.css_matches.length,2);
 assert.ok(r.css_matches.some(m=>m.source==='/css/site.css'&&/position:fixed/.test(m.rule)&&!m.within));
 assert.ok(r.css_matches.some(m=>/max-width:600px/.test(m.within||'')&&/bottom:80px/.test(m.rule)));
 assert.deepEqual(r.skipped_cross_origin.sort(),['cdn.other.example','evil.example']);
 assert.ok(r.limitations.some(l=>/No computed styles/.test(l)));
 assert.ok(s.redirects.every(x=>x==='error'));
 for(const h of s.headers)assert.deepEqual(Object.keys(h).map(k=>k.toLowerCase()).sort(),['accept','user-agent']);
 assert.ok(!JSON.stringify(r).includes(key));
});

test('missing element, unreadable page, non-HTML and leaked key are reported safely',async()=>{
 const s=fakeSite();
 assert.equal((await inspectPage(inspectPlan(site,{selector:'.nothing'}),s.send)).found,false);
 await assert.rejects(()=>inspectPage(inspectPlan(site,{selector:'.a',path:'/missing'}),s.send),/could not be read/);
 await assert.rejects(()=>inspectPage(inspectPlan(site,{selector:'.a',path:'/json'}),s.send),/not an HTML page/);
 await assert.rejects(()=>inspectPage(inspectPlan(site,{selector:'.a'}),async()=>{throw Error(key)}),e=>!e.message.includes(key));
 const leaky=async()=>new Response('<html><body><div class="'+key.replace(/_/g,'-')+'">x</div></body></html>');
 await assert.rejects(()=>inspectPage(inspectPlan(site,{selector:'.'+key.replace(/_/g,'-')}),leaky,undefined,key.replace(/_/g,'-')),/withheld/);
});

test('tool is advertised only with the approval-enabled catalog and is read-only',async()=>{
 const on=await (await originalBD(env,async()=>assert.fail(),undefined,allowGate)(req({jsonrpc:'2.0',id:1,method:'tools/list'}))).json();
 const tool=on.result.tools.find(t=>t.name==='bd_inspect_page');
 assert.ok(tool);assert.equal(tool.annotations.readOnlyHint,true);assert.deepEqual(tool.inputSchema,inspectTool.inputSchema);
 const {MCP_BD_CHANGES_ENABLED,...off}=env;
 const list=await (await originalBD(off,async()=>assert.fail(),undefined,allowGate)(req({jsonrpc:'2.0',id:1,method:'tools/list'}))).json();
 assert.equal(list.result.tools.length,4);assert.ok(!list.result.tools.some(t=>t.name==='bd_inspect_page'));
});

test('handler validates arguments before any Enforcer or network call and uses the ordinary read gate',async()=>{
 const s=fakeSite();const gates=[];
 const bad=originalBD(env,async()=>assert.fail('no network'),undefined,async()=>assert.fail('no gate'));
 for(const args of [{},{selector:'a b'},{selector:'.a',path:'//evil.example'},{selector:'.a',extra:1}]){
  const r=await (await bad(req(call('bd_inspect_page',args)))).json();
  assert.equal(r.result.isError,true);assert.match(r.result.content[0].text,/BD_INVALID_ARGUMENTS/);
 }
 const good=originalBD(env,s.send,undefined,async q=>{gates.push(q)});
 const out=await text(await good(req(call('bd_inspect_page',{selector:'.sfv-pill'}))));
 assert.equal(out.found,true);
 assert.deepEqual(gates,[{kind:'bd',resource:'scooperfinder.com',operation:'bd_inspect_page',phase:'read',categories:[]}]);
 const denied=originalBD(env,async()=>assert.fail('denied before fetch'),undefined,async()=>{throw Object.assign(new Error('x'),{})});
 const r=await (await denied(req(call('bd_inspect_page',{selector:'.sfv-pill'})))).json();
 assert.equal(r.result.isError,true);
});

test('pilot: locate Saved pill, propose minimal CSS, owner approval, single execution, verified result',async()=>{
 const s=fakeSite();const ledger=memory();let executions=0,upstreamWrites=0;
 const wrapped=async(url,options)=>{if(options.method!=='GET')upstreamWrites++;return s.send(url,options)};
 const handler=originalBD(env,wrapped,()=>ledger,allowGate);
 // 1. Investigate: the rendered selector and its controlling stylesheet.
 const before=await text(await handler(req(call('bd_inspect_page',{selector:'.sfv-pill'}))));
 assert.equal(before.found,true);assert.ok(before.css_matches.length>0);
 // 2. Prepare: smallest change, preserving existing CSS.
 const merged=s.css+'\n/* hide Saved pill for now */\n.sfv-pill{display:none!important}';
 // 3. Request approval: exact change becomes a proposal; nothing changes yet.
 const proposal=await text(await handler(req(call('bd_api_website_design_settings',{operation:'updateDesignSetting',arguments:{setting_id:1,setting_value:merged}}))));
 assert.equal(proposal.state,'pending');assert.ok(proposal.id);
 assert.equal(upstreamWrites,0);
 assert.ok(!JSON.stringify((await ledger.get(proposal.id)).record).includes(key));
 assert.ok(!(await text(await handler(req(call('bd_inspect_page',{selector:'.sfv-pill'}))))).css_matches.some(m=>/display:none/.test(m.rule)));
 // 4. Execute: only after owner approval through the existing service, exactly once.
 const svc=originalBDService(env,ledger,async(plan,k)=>{
  executions++;assert.equal(k,key);assert.equal(plan.method,'PUT');assert.equal(plan.url,site+'/api/v2/website_design_settings/update');
  s.css=new URLSearchParams(plan.body).get('setting_value');return {status:'success'};
 },Date.now,allowGate);
 const view=await svc.inspect(proposal.id);
 const results=await Promise.allSettled([svc.decide(proposal.id,view.digest,'approve',undefined,{confirmed:true,categories:[]}),svc.decide(proposal.id,view.digest,'approve',undefined,{confirmed:true,categories:[]})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(executions,1);
 // 5. Verify: approval status, then the rendered site actually shows the change.
 assert.equal((await text(await handler(req(call('bd_change_status',{id:proposal.id}))))).state,'succeeded');
 const after=await text(await handler(req(call('bd_inspect_page',{selector:'.sfv-pill'}))));
 assert.ok(after.css_matches.some(m=>/display:none!important/.test(m.rule)));
 assert.ok(after.css_matches.some(m=>/position:fixed/.test(m.rule)),'existing CSS preserved');
});
