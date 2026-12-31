import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler as originalHandler} from '../connector/github.mjs';
const allowGate=async()=>{};
const createHandler=(route,env,send)=>originalHandler(route,env,send,allowGate);


const host='https://typingmind-standalone.vercel.app';
const github='https://api.githubcopilot.com/mcp/';
const env={VERCEL_ENV:'production', MCP_AUTH_TOKEN:'random_mock_secret_123456',
  MCP_GITHUB_TOKEN:'mock-github', MCP_GITHUB_REPOS:'example/project'};
const auth='Bearer '+env.MCP_AUTH_TOKEN;
const args={owner:'example',repo:'project',path:'README.md'};
const call={jsonrpc:'2.0',id:'abc',method:'tools/call',params:{name:'get_file_contents',arguments:args}};
function post(rpc=call,changes={},headers={}) {
  return new Request(host+'/mcp-connect',{method:'POST',headers:{authorization:auth,origin:host,'content-type':'application/json',...headers},
    body:JSON.stringify({url:github,options:{method:'POST',body:JSON.stringify(rpc),
      headers:{authorization:'Bearer bad','MCP-Protocol-Version':'2025-03-26','MCP-Session-ID':'abc','X-MCP-Readonly':'false'}},...changes})});
}
test('ping requires a configured connector token on the production host',async()=>{
  const ping=createHandler('ping',env);
  for(const [url,authorization,status] of [[host,auth,200],[host,'wrong',401],['https://elsewhere.example',auth,403]]){
    const r=await ping(new Request(url+'/ping',{headers:{authorization}}));
    assert.equal(r.status,status);
    assert.match(r.headers.get('cache-control'),/no-store/);
    if(status===200) assert.deepEqual(await r.json(),{status:'ok'});
  }
});
test('unauthorized requests and arbitrary destinations never reach GitHub',async()=>{
  let calls=0;
  const handle=(req,extra={})=>createHandler('connect',{...env,...extra},async()=>{calls++;})(req);
  for (const [req,extra,status] of [[post(),{VERCEL_ENV:'preview'},403],[post(),{MCP_AUTH_TOKEN:''},401],
    [post(),{MCP_GITHUB_TOKEN:''},503],[post(),{MCP_GITHUB_REPOS:''},503],
    [post(call,{}, {origin:'https://wrong.example'}),{},403],[post(call,{}, {authorization:'bad'}),{},401],
    [post(call,{url:github+'?redirect=bad'}),{},403],[post(call,{url:'https://wrong.example/'}),{},403],
    [post(call,{options:{method:'GET'}}),{},403],[post(call,{data:'z'.repeat(70000)}),{},400],
    [post([call]),{},403],[post({...call,method:'resources/read'}),{},403]]){
    assert.equal((await handle(req,extra)).status,status);
  }
  for(const params of [{...call.params,name:'create_branch'},...[
    {repo:'private'},{owner:'elsewhere'},{path:'../other'},{ref:{}},{extra:1},{repo:['project']}
  ].map(fields=>({name:'get_file_contents',arguments:{...args,...fields}}))]){
    assert.equal((await handle(post({...call,params}))).status,403);
  }
  assert.equal(calls,0);
});
test('initialization, notification, session and restricted discovery work without a client PAT',async()=>{
  const handler=createHandler('connect',env,async(url,init)=>{
    assert.equal(url,github);
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.get('authorization'),'Bearer mock-github');
    assert.equal(init.headers.get('x-mcp-readonly'),'true');
    assert.equal(init.headers.get('mcp-session-id'),'abc');
    assert.equal(init.headers.get('mcp-protocol-version'),'2025-03-26');
    const {id,method}=JSON.parse(init.body);
    if(method==='notifications/initialized')return new Response(null,{status:202});
    const result=method==='initialize'?{capabilities:{prompts:{}}}:{tools:[
      {name:'get_file_contents',inputSchema:{properties:{owner:{},repo:{},path:{},extra:{}}}},
      {name:'push_files'}],nextCursor:'more'};
    return Response.json({id,jsonrpc:'2.0',result},{headers:{'mcp-session-id':'abc','set-cookie':'private'}});
  });
  const init=await handler(post({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}}));
  assert.equal(init.headers.get('mcp-session-id'),'abc');
  assert.equal(init.headers.get('set-cookie'),null);
  assert.deepEqual((await init.json()).result.capabilities,{tools:{}});
  assert.equal((await handler(post({jsonrpc:'2.0',method:'notifications/initialized'}))).status,202);
  const list=await handler(post({jsonrpc:'2.0',id:2,method:'tools/list'}));
  const {result}=await list.json();
  assert.deepEqual(result.tools.map(x=>x.name),['get_file_contents']);
  assert.equal(result.nextCursor,undefined);
  assert.equal(result.tools[0].inputSchema.properties.extra,undefined);
});
test('SSE tool results select only the matching request',async()=>{
  const out={jsonrpc:'2.0',id:'abc',result:{content:[{type:'text',text:'fixture'}]}};
  const handler=createHandler('connect',env,async(_,opts)=>{
    assert.deepEqual(JSON.parse(opts.body),call);
    return new Response('data: {"id":"other"}\r\n\r\ndata: '+JSON.stringify(out)+'\r\n\r\n',
      {headers:{'content-type':'text/event-stream; charset=utf-8'}});
  });
  assert.deepEqual(await (await handler(post())).json(),out);
});
test('malformed or large replies, failures and upstream errors stay private',async()=>{
  for(const reply of [()=>Response.json({id:'wrong',jsonrpc:'2.0',result:{}}),
    ()=>new Response('mock-github',{status:401}),()=>Response.json({id:'abc',jsonrpc:'2.0',error:{message:'mock-github'}}),
    ()=>Response.json({data:'x'.repeat(2097152)}),()=>{throw Error('mock-github');}]){
    const r=await createHandler('connect',env,reply)(post());
    assert.equal(r.status,502);
    assert.doesNotMatch(await r.text(),/mock-github/);
  }
});

test('missing or denied server gate cannot reach GitHub even without a loaded skill',async()=>{
 let calls=0;const send=async()=>{calls++;};
 assert.equal((await originalHandler('connect',env,send)(post())).status,403);
 assert.equal((await originalHandler('connect',env,send,async()=>{throw Error('Never')})(post())).status,403);
 assert.equal(calls,0);
});
