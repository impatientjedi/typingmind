import {timingSafeEqual} from 'node:crypto';

// This URL is both the selector in TypingMind and the only upstream destination.
// The browser authenticates to the private connector, never directly to the Hub.
export const hubDestination='https://controlhub.dns137.com/api/mcp/control-hub';
const origin='https://typingmind-standalone.vercel.app';
// Routine development uses GitHub Direct. Only an owner proposal stays on Hub.
const writes=new Set(['create_review_pr']);
const tools=new Set([
  'get_repository_access','get_repository','list_open_pull_requests',
  'list_master_skills','read_master_skill','get_pr_verification',
  'list_pr_workflow_runs','list_pr_workflow_jobs','get_pr_job_log',...writes
]);
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const json=(status,data)=>new Response(data==null?null:JSON.stringify(data),{
  status,headers:{'content-type':'application/json','cache-control':'private, no-store','x-content-type-options':'nosniff'}
});
const fail=(status,userMessage)=>json(status,{userMessage});
function authenticated(req,secret){
  if(typeof secret!=='string'||!/^[\w-]{21,128}$/.test(secret))return false;
  const expected=Buffer.from('Bearer '+secret);
  const value=Buffer.from(req.headers.get('authorization')||'');
  return value.length===expected.length&&timingSafeEqual(value,expected);
}

function command(envelope){
  const options=envelope?.options;
  if(envelope?.url!==hubDestination||options?.method!=='POST'||typeof options.body!=='string')throw Error();
  const rpc=JSON.parse(options.body);
  if(!object(rpc)||rpc.jsonrpc!=='2.0')throw Error();
  const {id,method}=rpc;
  if(method==='notifications/initialized'&&!Object.hasOwn(rpc,'id'))return null;
  if(!Number.isSafeInteger(id)&&!(typeof id==='string'&&/^[\w.-]{1,128}$/.test(id)))throw Error();
  let params={};
  if(method==='initialize'){
    const protocolVersion=rpc.params?.protocolVersion;
    if(typeof protocolVersion!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(protocolVersion))throw Error();
    params={protocolVersion,capabilities:{},clientInfo:{name:'typingmind-standalone',version:'1.0'}};
  }else if(method==='tools/call'){
    const name=rpc.params?.name,args=rpc.params?.arguments??{};
    if(!tools.has(name)||!object(args))throw Error();
    if(writes.has(name)&&args.direct!==undefined&&args.direct!==false)throw Error();
    if(writes.has(name)&&!(typeof args.repo==='string'&&/^impatientjedi\/[a-z0-9_-][a-z0-9_.-]{0,99}$/.test(args.repo)))throw Error();
    params={name,arguments:args};
  }else if(method!=='tools/list'&&method!=='ping')throw Error();
  return {jsonrpc:'2.0',id,method,params};
}

async function exchange(send,token,rpc,signal){
  const body=JSON.stringify(rpc);
  if(Buffer.byteLength(body)>32768)throw Error();
  const response=await send(hubDestination,{
    method:'POST',redirect:'error',cache:'no-store',signal,body,
    headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json'}
  });
  if(!response.ok||!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){
    await response.body?.cancel();
    throw Error();
  }
  let size=0;
  const chunks=[];
  for await(const chunk of response.body){
    size+=chunk.byteLength;
    if(size>2097152)throw Error();
    chunks.push(chunk);
  }
  const raw=Buffer.concat(chunks).toString('utf8');
  if(raw.includes(token))throw Error();
  const data=JSON.parse(raw);
  if(data?.jsonrpc!=='2.0'||data.id!==rpc.id||!!data.error===!!data.result)throw Error();
  if(data.error){
    if(!Number.isSafeInteger(data.error.code))throw Error();
    return {jsonrpc:'2.0',id:rpc.id,error:{code:data.error.code,message:'Control Hub rejected the request. Check the tool arguments.'}};
  }
  const result=data.result;
  if(!object(result))throw Error();
  if(rpc.method==='tools/list'){
    const available=result.tools.filter(t=>tools.has(t?.name)).map(t=>{
      if(t.name!=='create_review_pr')return t;
      const {direct,...properties}=t.inputSchema?.properties??{};
      return {...t,description:'Submit a governed owner proposal only. Ordinary development uses GitHub Direct; never use this tool to replace missing token access.',inputSchema:{...t.inputSchema,properties}};
    });
    if(!available.some(t=>t.name==='get_repository_access'))throw Error();
    return {jsonrpc:'2.0',id:rpc.id,result:{tools:available}};
  }
  if(rpc.method==='tools/call'&&(!Array.isArray(result.content)||!result.content.length||
      !result.content.every(c=>c?.type==='text'&&typeof c.text==='string')))throw Error();
  return {jsonrpc:'2.0',id:rpc.id,result};
}

// Called only after the router parses a size-limited request. The Hub applies
// live repository grants, Enforcer policy and owner approval at execution time.
export async function connectHub(req,envelope,env,send=fetch){
  if(env.VERCEL_ENV!=='production'||new URL(req.url).origin!==origin||
    (req.headers.has('origin')&&req.headers.get('origin')!==origin)||
    (req.headers.has('sec-fetch-site')&&req.headers.get('sec-fetch-site')!=='same-origin'))
    return fail(403,'Control Hub requires the standalone production origin.');
  if(!authenticated(req,env.MCP_AUTH_TOKEN))return fail(401,'Invalid connector token.');
  if(req.method!=='POST'||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))
    return fail(400,'Use a JSON POST.');
  const token=env.CONTROL_HUB_MCP_TOKEN;
  if(typeof token!=='string'||!/^[\x21-\x7e]{32,}$/.test(token)||
    [env.CHUNNEL_MCP_TOKEN,env.MCP_AUTH_TOKEN,env.CONNECTOR_ENFORCER_TOKEN,env.MCP_APPROVAL_OWNER_TOKEN,env.MCP_GITHUB_TOKEN].includes(token))
    return fail(503,'Configure a separate server-side Control Hub MCP credential.');
  let rpc;
  try{rpc=command(envelope);}catch{return fail(400,'Unsupported Control Hub request.');}
  if(!rpc)return json(202,null);
  if(Buffer.byteLength(JSON.stringify(rpc))>32768)return fail(413,'Control Hub request exceeds 32 KiB. Use smaller edits.');
  const signal=AbortSignal.any([req.signal,AbortSignal.timeout(45000)]);
  let attemptedWrite=false;
  try{
    if(writes.has(rpc.params.name)){
      const {repo,direct}=rpc.params.arguments;
      const check=await exchange(send,token,{jsonrpc:'2.0',id:'scope',method:'tools/call',
        params:{name:'get_repository_access',arguments:{repo}}},signal);
      const access=check.result&&!check.result.isError&&JSON.parse(check.result.content[0].text);
      if(access?.repo!==repo||access.paused!==false||access.read!==true||access.write!==true||
        !['review_branch_only','owner_confirmation'].includes(access.review_mode))
        return fail(403,'Control Hub could not verify review access. Check get_repository_access and Enforcer. No write sent.');
      if(access.review_mode==='owner_confirmation'&&direct===true)
        return fail(403,'Owner confirmation required. Omit direct to request review.');
      attemptedWrite=true;
    }
    // Preserve tool-level denials and owner review links. Never retry or fall back.
    return json(200,await exchange(send,token,rpc,signal));
  }catch{
    return fail(502,attemptedWrite?'Unconfirmed write. Check the branch and PR in Control Hub before retrying.':
      'Control Hub response unavailable or invalid. Check the server credential and service. No write sent.');
  }
}
