import raw from './bd-rest-catalog.json' with {type:'json'};
const byId=new Map(raw.map(o=>[o.id,o]));
export const bdOperations=raw;
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export const canonicalBD=input=>{
 if(typeof input!=='string'||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}\/?$/i.test(input))return null;
 return new URL(input).origin;
};
export const allowedBD=(site,env)=>!!site&&canonicalBD(site)===site&&(env.MCP_BD_SITES||'').split(',').map(v=>canonicalBD(v.trim())).includes(site);
const group=o=>o.path.split('/')[3];
const groups=[...new Set(raw.map(group))];
export const bdGroupTools=groups.map(g=>({
 name:'bd_api_'+g,
 description:'Brilliant Directories '+g+' API. GET reads immediately; all POST, PUT and DELETE requests require separate owner approval. Use bd_operation_schema for exact fields. Operations: '+raw.filter(o=>group(o)===g).map(o=>o.id+' ('+o.method+')').join(', '),
 inputSchema:{type:'object',additionalProperties:false,required:['operation','arguments'],properties:{operation:{type:'string',enum:raw.filter(o=>group(o)===g).map(o=>o.id)},arguments:{type:'object',description:'Exact documented parameters for the selected operation. Retrieve schema first.',additionalProperties:true}}},
 annotations:{readOnlyHint:raw.filter(o=>group(o)===g).every(o=>o.method==='GET'),destructiveHint:raw.some(o=>group(o)===g&&o.method==='DELETE'),openWorldHint:true}
}));
export const bdSchemaTool={name:'bd_operation_schema',description:'Inspect exact documented parameters for a Brilliant Directories API operation, before reading or proposing a change.',inputSchema:{type:'object',properties:{operation:{type:'string',enum:raw.map(o=>o.id)}},required:['operation'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false}};
export const bdStatusTool={name:'bd_change_status',description:'Check an approval request for the connected directory. Cannot approve or execute.',inputSchema:{type:'object',properties:{id:{type:'string',maxLength:36}},required:['id'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false}};
function valid(s,v,depth=0){
 if(depth>5)return false;
 if(s.anyOf||s.oneOf)return (s.anyOf||s.oneOf).some(x=>valid(x,v,depth+1));
 if(s.enum&&!s.enum.includes(v))return false;
 if(s.type==='string')return typeof v==='string'&&v.length<=Math.min(s.maxLength??14000,14000)&&!/[\u0000]/.test(v);
 if(s.type==='integer'||s.type==='number')return typeof v==='number'&&Number.isFinite(v)&&(s.type==='number'||Number.isSafeInteger(v))&&v>=(s.minimum??-Number.MAX_SAFE_INTEGER)&&v<=(s.maximum??Number.MAX_SAFE_INTEGER);
 if(s.type==='boolean')return typeof v==='boolean';
 if(s.type==='array')return Array.isArray(v)&&v.length<=200&&v.every(x=>valid(s.items,x,depth+1));
 if(s.type==='object')return obj(v)&&Object.keys(v).every(k=>Object.hasOwn(s.properties||{},k)&&valid(s.properties[k],v[k],depth+1))&&(s.required||[]).every(k=>Object.hasOwn(v,k));
 return false;
}
export function bdOperation(id){return byId.get(id);}
export function bdGroupMatches(name,id){const op=byId.get(id);return !!op&&name==='bd_api_'+group(op);}
export function bdPlan(site,id,args,env){
 const op=byId.get(id);
 if(!allowedBD(site,env)||!op||!obj(args)||!Object.keys(args).every(k=>Object.hasOwn(op.params,k)&&valid(op.params[k],args[k]))||!op.required.every(k=>Object.hasOwn(args,k)))throw Error('Invalid operation or parameters');
 if(JSON.stringify(args).length>14000)throw Error('Proposal too large');
 const query=new URLSearchParams(),body=new URLSearchParams();let path=op.path;
 for(const k of Object.keys(args).sort()){
  const v=args[k],pos=op.positions[k];
  if(pos==='path'){
   if(!/^\d{1,18}$/.test(String(v))||Number(v)<=0)throw Error('Invalid record ID');
   path=path.replace('{'+k+'}',encodeURIComponent(String(v)));
  }else if(pos==='query'||pos==='body'){
   const target=pos==='query'?query:body;
   if(k==='_clear_fields'&&Array.isArray(v))target.set('__clear_fields',v.join(','));
   else if(k==='replace'||k==='copy_of')throw Error('Hosted MCP helper field is not a direct REST operation');
   else target.set(k,typeof v==='object'?JSON.stringify(v):String(v));
  }else throw Error('Unsupported field');
 }
 if(path.includes('{'))throw Error('Missing path parameter');
 const url=new URL(path,site);url.search=query.toString();
 return {kind:'bd',site,operation:id,method:op.method,url:url.href,arguments:args,body:body.toString(),impact:op.method==='DELETE'?'Permanent deletion may be irreversible.':op.method==='GET'?'Read only.':'This operation may change live directory data or trigger side effects.'};
}
const secretField=/password|passwd|(^|_)token($|_)|api[_-]?key|secret|card[_-]?(info|number|cvc|cvv)|authorization|session[_-]?id/i;
function scrub(value,key,depth=0){
 if(depth>20)return null;
 if(typeof value==='string')return value.split(key).join('[redacted]');
 if(Array.isArray(value))return value.map(x=>scrub(x,key,depth+1));
 if(obj(value))return Object.fromEntries(Object.entries(value).filter(([k])=>!secretField.test(k)&&!k.includes(key)).map(([k,v])=>[k,scrub(v,key,depth+1)]));
 return value;
}
export class BDRequestError extends Error {
 constructor(code,message){super(message);this.name='BDRequestError';this.code=code;}
}
export function bdHttpError(status){
 if(status===401)return new BDRequestError('BD_AUTH','Brilliant Directories rejected the API key (HTTP 401). Check the connected site key.');
 if(status===403)return new BDRequestError('BD_PERMISSION','Brilliant Directories denied this operation (HTTP 403). Check the site API key endpoint permissions.');
 if(status===429)return new BDRequestError('BD_RATE_LIMIT','Brilliant Directories rate limit reached (HTTP 429). Stop and retry later only for a safe read.');
 if(status>=500)return new BDRequestError('BD_UNAVAILABLE','Brilliant Directories service is unavailable (HTTP '+status+').');
 return new BDRequestError('BD_HTTP','Brilliant Directories returned HTTP '+status+'. Check the operation, site URL and API permissions.');
}
export const bdNetworkError=()=>new BDRequestError('BD_UNAVAILABLE','The Brilliant Directories API could not be reached, timed out, or attempted a redirect. Check the canonical site URL and connectivity.');
export const bdResponseError=()=>new BDRequestError('BD_RESPONSE','Brilliant Directories did not confirm success or returned an invalid response. Inspect the API key and endpoint permissions.');
async function bounded(res){const chunks=[];let len=0;for await(const chunk of res.body){len+=chunk.byteLength;if(len>1048576)throw Error('Too large');chunks.push(chunk)}return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
export async function bdRequest(p,key,signal,send=fetch){
 const headers={'X-Api-Key':key,accept:'application/json'};
 if(p.method!=='GET')headers['content-type']='application/x-www-form-urlencoded';
 let r;try{r=await send(p.url,{method:p.method,headers,...(p.method==='GET'?{}:{body:p.body}),redirect:'error',signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(18000)])});}catch{throw bdNetworkError();}
 if(!r.ok){await r.body?.cancel().catch(()=>{});throw bdHttpError(r.status);}
 let data;try{data=await bounded(r);}catch{throw bdResponseError();}
 if(data?.status!=='success')throw bdResponseError();
 if(p.method!=='GET'){
  const ids={};const row=Array.isArray(data.message)?data.message[0]:data.message;
  if(obj(row))for(const [k,v] of Object.entries(row))if(/^(id|[a-z_]+_id)$/.test(k)&&(/^\d{1,18}$/.test(String(v))))ids[k]=v;
  return {status:'success',site:p.site,operation:p.operation,ids};
 }
 // Verification returns only the canonical site, not key name or token.
 if(p.operation==='verifyToken'){if(canonicalBD(data.message?.website)!==p.site)throw new BDRequestError('BD_SITE_MISMATCH','Brilliant Directories returned a different canonical website. Check the connected site URL.');return {site:p.site,verified:true};}
 return scrub(data,key);
}

