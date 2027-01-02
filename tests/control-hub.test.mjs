import test from 'node:test';
import assert from 'node:assert/strict';
import {connectHub,hubDestination} from '../connector/control-hub.mjs';

const origin='https://typingmind-standalone.vercel.app',repo='impatientjedi/niche-scout';
const env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'client-fixture-'.repeat(3),CONTROL_HUB_MCP_TOKEN:'server-fixture-'.repeat(3)};
const headers={origin,authorization:'Bearer '+env.MCP_AUTH_TOKEN,'content-type':'application/json','sec-fetch-site':'same-origin'};
const call=(name,args={repo})=>({method:'tools/call',params:{name,arguments:args}});
const proposal=call('create_review_pr',{repo,title:'Example review',body:'Fixture',files:[{path:'docs/example.md',content:'test'}]});
const ok={repo,read:true,write:true,paused:false,review_mode:'review_branch_only'};
const reply=(id,result)=>Response.json({jsonrpc:'2.0',id,result});
const content=data=>({content:[{type:'text',text:JSON.stringify(data)}]});
function request(rpc,send,options={}){
  const envelope={url:hubDestination,options:{method:'POST',headers:{authorization:'Bearer ignored'},body:JSON.stringify({jsonrpc:'2.0',id:1,...rpc})},...options.envelope};
  const req=new Request((options.origin||origin)+'/mcp-connect',{method:'POST',headers:{...headers,...options.headers},body:JSON.stringify(envelope)});
  return connectHub(req,envelope,{...env,...options.env},send);
}
test('initialize, notice, ping and discovery use a fixed, credential-isolated Hub transport',async()=>{
  const sent=[];
  const send=async(url,init)=>{
    sent.push({url,init});
    const rpc=JSON.parse(init.body);
    if(rpc.method==='tools/list')return reply(rpc.id,{tools:['get_repository_access','prepare_claude_task','get_repository','merge','create_review_pr','list_master_skills','create_branch','push_files','create_or_update_file','create_pull_request','create_issue','list_supabase_tables'].map(name=>({name}))});
    return reply(rpc.id,{});
  };
  assert.equal((await request({method:'initialize',params:{protocolVersion:'2025-06-18'}},send)).status,200);
  assert.equal((await request({id:undefined,method:'notifications/initialized'},send)).status,202);
  assert.equal((await request({method:'ping'},send)).status,200);
  const result=await (await request({method:'tools/list'},send)).json();
  assert.deepEqual(result.result.tools.map(x=>x.name),['get_repository_access','get_repository','create_review_pr','list_master_skills']);
  assert.equal(sent.length,3);
  for(const {url,init} of sent){
    assert.equal(url,'https://controlhub.dns137.com/api/mcp/control-hub');
    assert.equal(init.headers.authorization,'Bearer '+env.CONTROL_HUB_MCP_TOKEN);
    assert.equal(init.headers.origin,undefined);
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    assert.ok(!JSON.stringify(init).includes(env.MCP_AUTH_TOKEN));
  }
});
test('reject wrong host, credential reuse, missing auth, unsupported methods and tools before sending',async()=>{
  let calls=0;
  const send=()=>{calls++;throw Error();};
  for(const options of [
    {origin:'https://example.org'},{headers:{origin:'https://example.org'}},{headers:{authorization:''}},
    {headers:{'sec-fetch-site':'cross-site'}},{env:{VERCEL_ENV:'preview'}},{env:{CONTROL_HUB_MCP_TOKEN:''}},
    {env:{CONTROL_HUB_MCP_TOKEN:'',CHUNNEL_MCP_TOKEN:env.CONTROL_HUB_MCP_TOKEN}},
    {env:{CHUNNEL_MCP_TOKEN:env.CONTROL_HUB_MCP_TOKEN}},
    {env:{CONTROL_HUB_MCP_TOKEN:env.MCP_AUTH_TOKEN}},{env:{CONNECTOR_ENFORCER_TOKEN:env.CONTROL_HUB_MCP_TOKEN}},
    {envelope:{url:hubDestination+'?alternate=1'}},{envelope:{options:{method:'GET'}}}
  ])assert.ok((await request(proposal,send,options)).status>=400);
  for(const rpc of [call('merge'),call('prepare_claude_task'),call('create_issue'),call('create_review_pr',{repo:'../wrong'}),call('create_review_pr',{repo,direct:true}),call('create_branch'),call('push_files'),call('create_or_update_file'),call('create_pull_request'),{method:'resources/read'},{method:'tools/list',id:null}])
    assert.equal((await request(rpc,send)).status,400);
  assert.equal((await request(call('create_review_pr',{repo,files:['x'.repeat(33000)]}),send)).status,413);
  assert.equal(calls,0);
});
test('Niche Scout discovery reads app-v1 without a write',async()=>{
  const send=async(_,init)=>{
    const {id,params}=JSON.parse(init.body);
    assert.equal(params.arguments.repo,repo);
    return reply(id,content(params.name==='get_repository_access'?ok:{full_name:repo,default_branch:'app-v1'}));
  };
  for(const name of ['get_repository_access','get_repository']){
    const r=await request(call(name),send);
    assert.equal(r.headers.get('cache-control'),'private, no-store');
    const data=JSON.parse((await r.json()).result.content[0].text);
    assert.deepEqual(data,name==='get_repository_access'?ok:{full_name:repo,default_branch:'app-v1'});
  }
});
test('every write checks fresh access and fails closed for disabled, paused or mismatched scope',async()=>{
  for(const op of ['create_review_pr']){
    for(const scope of [{paused:true},{read:false},{write:false},{repo:'impatientjedi/other'},{review_mode:'disabled'}]){
      const sent=[];
      const response=await request(call(op,{repo}),async(_,init)=>{
        const rpc=JSON.parse(init.body);
        sent.push(rpc.params.name);
        return reply(rpc.id,content({...ok,...scope}));
      });
      assert.equal(response.status,403);
      assert.deepEqual(sent,['get_repository_access']);
    }
  }
});
test('preserve owner review, Enforcer denials and uncertain outcomes without retries',async()=>{
  for(const outcome of [content({status:'awaiting_owner_review',approval_url:'https://example.invalid/review'}),{isError:true,content:[{type:'text',text:'Enforcer denied'}]},null]){
    const sent=[];
    const res=await request(proposal,async(_,init)=>{
      const rpc=JSON.parse(init.body);
      sent.push(rpc.params);
      if(sent.length===1)return reply(rpc.id,content(ok));
      if(!outcome)throw Error(env.CONTROL_HUB_MCP_TOKEN);
      return reply(rpc.id,outcome);
    });
    assert.deepEqual(sent,[call('get_repository_access').params,proposal.params]);
    if(outcome)assert.deepEqual((await res.json()).result,outcome);
    else{assert.equal(res.status,502);assert.match((await res.json()).userMessage,/Unconfirmed write/);}
  }
});
test('malformed or unavailable scope evidence never reaches mutation or exposes upstream secrets',async()=>{
  for(const bad of [()=>new Response(env.CONTROL_HUB_MCP_TOKEN,{status:401}),()=>reply('other',content(ok)),
    ()=>reply('scope',content({token:env.CONTROL_HUB_MCP_TOKEN})),()=>reply('scope',content('x'.repeat(2097152))),
    ()=>reply('scope',{isError:true,...content(ok)}),()=>reply('scope',{})]){
    let count=0;
    const response=await request(proposal,async()=>{count++;return bad();});
    assert.equal(count,1);assert.ok(response.status>=400);
    assert.ok(!(await response.text()).includes(env.CONTROL_HUB_MCP_TOKEN));
  }
});

test('owner-confirmation proposal stays available and direct execution is rejected locally',async()=>{
  const sent=[];
  const send=async(_,init)=>{const rpc=JSON.parse(init.body);sent.push(rpc.params.name);return reply(rpc.id,content(rpc.params.name==='get_repository_access'?{...ok,review_mode:'owner_confirmation'}:{status:'awaiting_owner_review'}));};
  assert.equal((await request(proposal,send)).status,200);
  assert.equal((await request(call('create_review_pr',{repo,direct:true}),send)).status,400);
  assert.deepEqual(sent,['get_repository_access','create_review_pr']);
});
