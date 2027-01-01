import {makeEnforcer,readGate,bdReadKinds,EnforcerError} from './enforcer.mjs';
import {bdGroupTools,bdSchemaTool,bdStatusTool,bdOperation,bdGroupMatches,bdPlan,bdRequest,BDRequestError,bdHttpError,bdNetworkError,bdResponseError} from './bd-rest.mjs';
import {bdService,bdEnabled,bdApprovalIdValid} from './bd-approval.mjs';
import {s3Ledger} from './aws-approval.mjs';
import { timingSafeEqual } from 'node:crypto';
import { parseRequest } from './aws-gateway.mjs';
import {inspectTool,inspectPlan,inspectPage,InspectError} from './bd-inspect.mjs';

const origin = 'https://typingmind-standalone.vercel.app';
export const bdDestinations = new Set(['https://brilliantmcp.com','https://brilliantmcp.com/']);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const json = (status, value) => new Response(value === null ? null : JSON.stringify(value), {
  status, headers: {'content-type':'application/json','cache-control':'private, no-store','x-content-type-options':'nosniff'}
});
const fail = (status,userMessage) => json(status,{userMessage});
const rpc = (id,result) => json(200,{jsonrpc:'2.0',id,result});
const invalid = (id,code,message) => json(200,{jsonrpc:'2.0',id,error:{code,message}});
const resultError = (id,message,code) => rpc(id,{isError:true,content:[{type:'text',text:code?'['+code+'] '+message:message}]});
// Tool-level failures must use an MCP CallToolResult, not a JSON-RPC error
// envelope. TypingMind reads result.content for a completed tools/call.
const argumentError=(id,message)=>resultError(id,message+' No directory operation or approval request was made.','BD_INVALID_ARGUMENTS');
const diagnostic=(id,error,fallback)=>error instanceof EnforcerError||error instanceof BDRequestError?resultError(id,error.message,error.code):resultError(id,fallback);
const protocols = new Set(['2024-11-05','2025-03-26','2025-06-18','2025-11-25']);
function allows(req,env) {
  return env.VERCEL_ENV==='production' && new URL(req.url).origin===origin &&
    (!req.headers.has('origin') || req.headers.get('origin')===origin) &&
    (!req.headers.has('sec-fetch-site') || req.headers.get('sec-fetch-site')==='same-origin');
}
function auth(req,env) {
  if(!/^[\w-]{21,128}$/.test(env.MCP_AUTH_TOKEN||''))return false;
  const a=Buffer.from('Bearer '+env.MCP_AUTH_TOKEN),b=Buffer.from(req.headers.get('authorization')||'');
  return a.length===b.length && timingSafeEqual(a,b);
}
function canonical(input) {
  if(typeof input!=='string'||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}\/?$/i.test(input))return null;
  const u=new URL(input);
  return u.origin;
}
const empty={type:'object',properties:{},additionalProperties:false};
const pageSchema={type:'object',properties:{
  limit:{type:'integer',minimum:1,maximum:25,description:'Maximum records returned (default 5).'},
  page:{type:'string',maxLength:128,description:'Opaque next-page token returned by this tool.'}
},additionalProperties:false};
const rowsFields=['user_id','company','active','subscription_id','profession_id','city','state_code','country_code','filename','website'];
const planFields=['subscription_id','subscription_name','subscription_type','monthly_amount','yearly_amount','profile_type','sub_active'];
const categoryFields=['profession_id','name','filename','service_id','sub_categories','sub_sub_categories'];
function pick(row,fields,key){
  if(!object(row))return {};
  const out={};
  for(const field of fields){
    const value=row[field];
    if(typeof value==='string'&&value.length<=2000&&!value.includes(key))out[field]=value;
    else if(typeof value==='number'||typeof value==='boolean'||value===null)out[field]=value;
  }
  return out;
}
function tree(row,key,depth=0){
  const out=pick(row,categoryFields,key);
  if(depth<3){
    for(const prop of ['sub_categories','sub_sub_categories']){
      if(Array.isArray(row?.[prop]))out[prop]=row[prop].slice(0,500).map(c=>tree(c,key,depth+1));
    }
  }
  return out;
}
const catalog=[
  {name:'bd_verify_connection',description:'Verify the API key for this directory; does not expose the key.',inputSchema:empty,path:'token/verify'},
  {name:'bd_list_members',description:'List directory member business-name and location metadata only, excluding private contact and credential fields.',inputSchema:pageSchema,path:'user/get',fields:rowsFields},
  {name:'bd_list_membership_plans',description:'List membership plan names, identifiers and published price fields.',inputSchema:pageSchema,path:'subscription_types/get',fields:planFields},
  {name:'bd_list_categories',description:'List the top-level and nested directory categories.',inputSchema:empty,path:'list_professions/tree'}
];
function valid(schema,args){
  if(!object(args))return false;
  return Object.entries(args).every(([k,v])=>{
    if(!Object.hasOwn(schema.properties,k))return false;
    return k==='limit'?Number.isSafeInteger(v)&&v>=1&&v<=25:k==='page'&&typeof v==='string'&&/^[\w+=/-]{1,128}$/.test(v);
  });
}
async function readBounded(res){
  const chunks=[];let n=0;
  for await(const chunk of res.body){n+=chunk.byteLength;if(n>1024*1024)throw Error();chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function createBDHandler(env=process.env, send=fetch, makeLedger=s3Ledger,gate=makeEnforcer(env)){
  return async req=>{
    if(!allows(req,env))return fail(403,'Brilliant Directories is available only on the production connector.');
    if(!auth(req,env))return fail(401,'Invalid connector token.');
    if(req.method!=='POST')return fail(405,'POST required.');
    if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return fail(415,'JSON required.');
    let body,headers,rpcBody;
    try{
      body=await parseRequest(req);
      if(!bdDestinations.has(body?.url)||body.options?.method!=='POST'||typeof body.options.body!=='string')throw Error();
      headers=new Headers(body.options.headers||{});
      rpcBody=JSON.parse(body.options.body);
    }catch{return fail(400,'Invalid Brilliant Directories connector request.');}
    const site=canonical(headers.get('x-bd-site-url')), key=headers.get('x-api-key');
    const sites=(env.MCP_BD_SITES||'').split(',').map(v=>canonical(v.trim())).filter(Boolean);
    if(!site||!sites.includes(site))return fail(403,'Directory is not allowlisted by this connector. Check X-BD-Site-URL and MCP_BD_SITES (this is separate from Control Hub project registration).');
    if(!key||! /^[\x21-\x7e]{16,500}$/.test(key)||key===env.MCP_AUTH_TOKEN||key===env.MCP_GITHUB_TOKEN||key===env.MCP_APPROVAL_OWNER_TOKEN||key===env.CONNECTOR_ENFORCER_TOKEN)
      return fail(401,'Provide a valid Brilliant Directories API key in X-Api-Key.');
    if(!object(rpcBody)||rpcBody.jsonrpc!=='2.0')return fail(400,'Invalid MCP request.');
    const {id,method,params}=rpcBody;
    if(method==='notifications/initialized'&&!Object.hasOwn(rpcBody,'id'))return json(202,null);
    if(!Number.isSafeInteger(id)&&!(typeof id==='string'&&/^[\w.-]{1,128}$/.test(id)))return fail(400,'Invalid MCP ID.');
    if(method==='initialize'){
      if(typeof params?.protocolVersion!=='string')return invalid(id,-32602,'Invalid protocol version.');
      return rpc(id,{protocolVersion:protocols.has(params.protocolVersion)?params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'typingmind-brilliant-directories',version:'2.0.0'}});
    }
    if(method==='ping')return rpc(id,{});
    if(method==='tools/list')return rpc(id,{tools:[...catalog.map(({name,description,inputSchema})=>({name,description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}})),...(bdEnabled(env)?[...bdGroupTools,bdSchemaTool,bdStatusTool,inspectTool]:[])]});
    if(method!=='tools/call')return invalid(id,-32601,'Method not allowed.');
    if(bdEnabled(env)){
      const a=params?.arguments;
      const respond=value=>rpc(id,{content:[{type:'text',text:JSON.stringify(value)}]});
      try{
        if(params?.name===bdSchemaTool.name){
          if(!object(a)||Object.keys(a).length!==1||!Object.hasOwn(a,'operation')||typeof a.operation!=='string')return argumentError(id,'bd_operation_schema requires exactly one string argument: operation.');
          const op=bdOperation(a.operation);
          if(!op)return argumentError(id,'Unknown operation. Use the operation list in the matching bd_api_<resource> tool.');
          return respond(op);
        }
        if(params?.name===inspectTool.name){
          let plan;try{plan=inspectPlan(site,a);}catch(error){return argumentError(id,error instanceof TypeError?error.message:'Invalid bd_inspect_page arguments.');}
          // Same ordinary-read Enforcer check as other non-export reads. The API key is never sent to the public page.
          await gate(readGate('bd',new URL(site).hostname,inspectTool.name,[]));
          try{return respond(await inspectPage(plan,send,req.signal,key));}catch(error){if(error instanceof InspectError)return resultError(id,error.message,'BD_INSPECT');throw error;}
        }
        if(params?.name===bdStatusTool.name){
          if(!object(a)||Object.keys(a).length!==1||!Object.hasOwn(a,'id')||!bdApprovalIdValid(a.id))return argumentError(id,'bd_change_status requires exactly one argument: the approval request id (UUID) returned by the connector. Use the same verified directory.');
          return respond(await bdService(env,makeLedger(env)).status(a.id,site,key));
        }
        if(bdGroupTools.some(t=>t.name===params?.name)){
          if(!object(a)||Object.keys(a).length!==2||!Object.hasOwn(a,'operation')||!Object.hasOwn(a,'arguments')||typeof a.operation!=='string')return argumentError(id,'Supply exactly operation (a string) and arguments (an object, or {} if empty). Inspect bd_operation_schema first.');
          if(JSON.stringify(a).includes(key))return argumentError(id,'Do not include credentials in tool arguments. The connected directory key is supplied separately.');
          const op=bdOperation(a.operation);
          if(!op)return argumentError(id,'Unknown operation. Use bd_operation_schema and the operation list of the matching resource tool.');
          if(!bdGroupMatches(params.name,a.operation))return argumentError(id,'This operation belongs to bd_api_'+op.path.split('/')[3]+'. Use that resource tool and its advertised schema.');
          let p;try{p=bdPlan(site,a.operation,a.arguments,env);}catch(error){
            if(error instanceof BDRequestError&&error.code==='BD_INVALID_ARGUMENTS')return argumentError(id,error.message);
            return resultError(id,'Operation validation failed. Inspect bd_operation_schema before attempting a corrected request. No directory operation or approval request was made.','BD_INVALID_ARGUMENTS');
          }
          if(p.method==='GET'){await gate(readGate('bd',new URL(site).hostname,p.operation,bdReadKinds(p)));return respond(await bdRequest(p,key,req.signal,send));}
          return respond(await bdService(env,makeLedger(env),undefined,Date.now,gate).propose(site,a.operation,a.arguments,key));
        }
      }catch(error){return diagnostic(id,error,'Brilliant Directories proposal or status unavailable. No unapproved mutation was performed.');}
    }
    if(!bdEnabled(env)&&(params?.name===inspectTool.name||params?.name===bdSchemaTool.name||params?.name===bdStatusTool.name||bdGroupTools.some(t=>t.name===params?.name)))return resultError(id,'The approval-enabled REST catalog is unavailable on this connector. Check tools/list and the configured connector. No directory operation or approval request was made.','BD_TOOL_UNAVAILABLE');
    const tool=catalog.find(t=>t.name===params?.name);
    const args=params?.arguments??{};
    if(!tool)return resultError(id,'Unknown BD tool. Select a tool advertised by tools/list. No directory operation or approval request was made.','BD_UNKNOWN_TOOL');
    if(!valid(tool.inputSchema,args)){
      if(!object(args))return argumentError(id,'Tool arguments must be an object.');
      if(Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)))return argumentError(id,'This tool contains unsupported arguments. Use only the fields in its advertised schema.');
      if(Object.hasOwn(args,'limit')&&(!Number.isSafeInteger(args.limit)||args.limit<1||args.limit>25))return argumentError(id,'arguments.limit must be an integer from 1 to 25.');
      if(Object.hasOwn(args,'page'))return argumentError(id,'arguments.page must be the opaque next_page cursor from the same directory and previous response.');
      return argumentError(id,'Inspect the advertised tool schema for valid arguments.');
    }
    const url=new URL('/api/v2/'+tool.path,site);
    if(tool.fields){
      url.searchParams.set('limit',String(args.limit??5));
      if(args.page)url.searchParams.set('page',args.page);
    }
    try{
      await gate(readGate('bd',new URL(site).hostname,tool.name,tool.name==='bd_list_members'?['export']:[]));
      // Site URL is owner-allowlisted; no redirects, no browser auth, no arbitrary method or path.
      let res;try{res=await send(url.href,{method:'GET',headers:{'X-Api-Key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.any([req.signal,AbortSignal.timeout(15000)])});}catch{throw bdNetworkError();}
      if(!res.ok){await res.body?.cancel().catch(()=>{});throw bdHttpError(res.status);}
      let data;try{data=await readBounded(res);}catch{throw bdResponseError();}
      if(data?.status!=='success')throw bdResponseError();
      let out;
      if(tool.name==='bd_verify_connection'){
        const verified=canonical(data.message?.website);
        if(verified!==site)return resultError(id,'Brilliant Directories returned a different canonical website. Check the connected site URL.','BD_SITE_MISMATCH');
        out={site,verified:true};
      }else{
        if(!Array.isArray(data.message))return resultError(id,'Unexpected directory response shape.');
        if(tool.fields){
          out={site,records:data.message.slice(0,args.limit??5).map(row=>pick(row,tool.fields,key))};
          for(const field of ['total','current_page','total_pages'])if(Number.isSafeInteger(Number(data[field]))&&data[field]!==null&&data[field]!==undefined)out[field]=Number(data[field]);
          if(typeof data.next_page==='string'&&/^[\w+=/-]{1,128}$/.test(data.next_page)&&!data.next_page.includes(key))out.next_page=data.next_page;
        }else{
          if(data.message.length>500)return resultError(id,'Category response too large.');
          out={site,categories:data.message.map(row=>tree(row,key))};
        }
      }
      return rpc(id,{content:[{type:'text',text:JSON.stringify(out)}]});
    }catch(error){return diagnostic(id,error,'Directory read unavailable or invalid. No changes were made.');}
  };
}
