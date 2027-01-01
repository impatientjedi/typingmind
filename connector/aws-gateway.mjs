import {makeEnforcer,readGate} from './enforcer.mjs';
import { timingSafeEqual } from 'node:crypto';
import { inventory, catalog } from './aws-inventory.mjs';

export const AWS_MCP_PATH = '/api/mcp/aws';
export const awsDestination = req => new URL(req.url).origin + AWS_MCP_PATH;
const production = 'https://typingmind-standalone.vercel.app';
const previewBranch = 'review/reusable-aws-mcp';
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const json = (status, value) => new Response(value == null ? null : JSON.stringify(value), {
  status, headers: {'content-type':'application/json','cache-control':'private, no-store','x-content-type-options':'nosniff'}
});
const fail = (status, userMessage) => json(status,{userMessage});
const rpc = (id,result) => json(200,{jsonrpc:'2.0',id,result});
const rpcError = (id,code,message) => json(200,{jsonrpc:'2.0',id,error:{code,message}});
const protocols = new Set(['2024-11-05','2025-03-26','2025-06-18','2025-11-25']);

export function allowedHost(req,env) {
  const url = new URL(req.url);
  if(url.protocol !== 'https:') return false;
  const permitted = env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === previewBranch
    ? [env.VERCEL_URL,env.VERCEL_BRANCH_URL].filter(v=>typeof v==='string' && /^[a-z0-9.-]+\.vercel\.app$/i.test(v)).map(v=>'https://'+v)
    : env.VERCEL_ENV === 'production' && env.MCP_AWS_PRODUCTION_ENABLED === 'true' ? [production] : [];
  return permitted.includes(url.origin) &&
    (!req.headers.has('origin') || req.headers.get('origin') === url.origin) &&
    (!req.headers.has('sec-fetch-site') || req.headers.get('sec-fetch-site') === 'same-origin');
}
function auth(req,env) {
  const secret=env.MCP_AUTH_TOKEN || '';
  if(!/^[\w-]{21,128}$/.test(secret)) return false;
  const a=Buffer.from('Bearer '+secret), b=Buffer.from(req.headers.get('authorization')||'');
  return a.length===b.length && timingSafeEqual(a,b);
}
export async function parseRequest(req) {
  if(!req.body || Number(req.headers.get('content-length'))>65536) throw Error();
  const chunks=[]; let size=0;
  // Routing reads a clone. Awaiting automatic cancellation on an early exit
  // can wait forever for the original branch that the router has not read.
  try{
    for await(const chunk of req.body.values({preventCancel:true})){
      size+=chunk.byteLength;
      if(size>65536)throw Error();
      chunks.push(chunk);
    }
  }catch(error){
    void req.body.cancel().catch(()=>{});
    throw error;
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function validArgs(schema,args) {
  if(!object(args))return false;
  return Object.entries(args).every(([k,v])=>{
    const prop=schema.properties[k];
    if(!prop || !Object.hasOwn(schema.properties,k))return false;
    if(prop.type==='string')return typeof v==='string' && v.length>=1 && v.length<=prop.maxLength && (!prop.pattern || new RegExp(prop.pattern).test(v));
    if(prop.type==='integer')return Number.isSafeInteger(v)&&v>=prop.minimum&&v<=prop.maximum;
    return false;
  }) && (schema.required||[]).every(k=>Object.hasOwn(args,k));
}
export function createAWSHandler(route,env=process.env,run=inventory,gate=makeEnforcer(env)) {
  return async req=>{
    if(!allowedHost(req,env))return fail(403,'AWS connector unavailable on this deployment.');
    if(!auth(req,env))return fail(401,'Invalid connector token.');
    if(route==='ping')return req.method==='GET'?json(200,{status:'ok'}):fail(405,'GET required.');
    if(req.method!=='POST')return fail(405,'POST required.');
    if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return fail(415,'JSON required.');
    let body;
    try{body=await parseRequest(req);}catch{return fail(400,'Invalid or oversized request.');}
    if(route==='connect'){
      if(!object(body)||body.url!==awsDestination(req)||!object(body.options)||body.options.method!=='POST'||typeof body.options.body!=='string')
        return fail(403,'Only the configured AWS destination is allowed.');
      try{body=JSON.parse(body.options.body);}catch{return fail(400,'Invalid MCP request.');}
    }
    if(!object(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string')return fail(400,'Invalid MCP request.');
    const {id,method,params}=body;
    if(method==='notifications/initialized'&&!Object.hasOwn(body,'id'))return json(202,null);
    if(!Number.isSafeInteger(id)&&!(typeof id==='string'&&/^[\w.-]{1,128}$/.test(id)))return fail(400,'Invalid MCP ID.');
    if(method==='initialize'){
      if(!object(params)||typeof params.protocolVersion!=='string')return rpcError(id,-32602,'Invalid protocol version.');
      return rpc(id,{protocolVersion:protocols.has(params.protocolVersion)?params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'typingmind-aws-inventory',version:'1.0.0'}});
    }
    if(method==='ping')return rpc(id,{});
    if(method==='tools/list')return rpc(id,{tools:catalog.map(({name,description,inputSchema})=>({name,description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}}))});
    if(method!=='tools/call')return rpcError(id,-32601,'Method not allowed.');
    const tool=catalog.find(x=>x.name===params?.name);
    const args=params?.arguments??{};
    if(!tool||!validArgs(tool.inputSchema,args))return rpcError(id,-32602,'Unknown tool or invalid arguments.');
    if(!/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/.test(env.MCP_AWS_ROLE_ARN||''))return fail(503,'Configure the dedicated AWS read-only role.');
    try{await gate(readGate('aws',env.MCP_AWS_ROLE_ARN.split(':')[4],tool.name));}catch{return rpc(id,{isError:true,content:[{type:'text',text:'Enforcer blocked this read or its policy is unavailable. No AWS request made.'}]});}
    try{
      const data=await run(tool.name,args,env,req.signal);
      const content=JSON.stringify(data);
      if(Buffer.byteLength(content)>1024*1024)return rpc(id,{isError:true,content:[{type:'text',text:'Result too large; narrow the query or use pagination.'}]});
      return rpc(id,{content:[{type:'text',text:content}]});
    }catch(e){
      const code=typeof e?.name==='string'&&/^[a-zA-Z][a-zA-Z0-9]{0,79}$/.test(e.name)?e.name:'Error';
      return rpc(id,{isError:true,content:[{type:'text',text:'AWS read failed: '+code+'. Verify IAM, region and resource setup.'}]});
    }
  };
}
