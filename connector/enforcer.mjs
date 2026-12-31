// Trusted backend only. Never expose this token or gate as an MCP tool.
const endpoint='https://control-hub-two.vercel.app/api/mcp/connector-enforcer';
export const categories=['money','contact','live','settings','dns','delete','database','access','publish','export','secrets','other'];
export function makeEnforcer(env=process.env,send=fetch){
 return async request=>{
  const token=env.CONNECTOR_ENFORCER_TOKEN;
  if(env.VERCEL_ENV!=='production'||! /^[a-f0-9]{64}$/.test(token||'')||[env.MCP_AUTH_TOKEN,env.MCP_APPROVAL_OWNER_TOKEN,env.MCP_GITHUB_TOKEN].includes(token))throw Error('Enforcer unavailable');
  let r;
  try{r=await send(endpoint,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(request),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});}
  catch{throw Error('Enforcer unavailable');}
  if(!r.ok)throw Error('Enforcer denied or unavailable');
  let result;try{result=await r.json();}catch{throw Error('Enforcer unavailable');}
  if(result?.allowed!==true||!['allow','ask'].includes(result.decision)||request.phase==='read'&&result.decision!=='allow')throw Error('Enforcer denied');
 };
}
const awsKinds={
 CreateBucket:['live','money','settings'],PutBucketCors:['live','settings','access'],
 ChangeResourceRecordSets:['live','dns'],StartInstances:['live','money','settings'],
 StopInstances:['live','settings'],CreateTags:['live','settings'],CreateUser:['live','access'],AttachUserPolicy:['live','access']
};
export function awsGate(p,phase,ref,digest){
 const kinds=awsKinds[p.operation];if(!kinds)throw Error('Unclassified AWS operation');
 return {kind:'aws',resource:p.account,operation:p.operation,phase,categories:kinds,ref,digest};
}
export function bdGate(p,phase,ref,digest,review){
 const mandatory=p.method==='DELETE'?['live','delete']:['live'];
 let kinds=mandatory;
 if(phase==='execute'){
  if(review?.confirmed!==true||!Array.isArray(review.categories)||review.categories.length>12||review.categories.some(k=>!categories.includes(k)))throw Error('Owner must classify effects');
  kinds=[...new Set([...mandatory,...review.categories])];
 }
 return {kind:'bd',resource:new URL(p.site).hostname,operation:p.operation,phase,categories:kinds,ref,digest};
}
export function readGate(kind,resource,operation,categories=[]){return {kind,resource,operation,phase:'read',categories};}

// Metadata-only groups are not a customer export. Unknown/read groups are
// treated conservatively, without maintaining a second API permissions matrix.
export function bdReadKinds(p){
 const group=new URL(p.url).pathname.split('/')[3];
 return p.operation==='verifyToken'||['site_info','data_widgets','menus','menu_items','sidebars','form','form_fields','redirect_301','list_seo','email_templates','list_countries','list_professions','list_services','location_cities','location_states','subscription_types','tag_groups','tag_types','tags','data_types'].includes(group)?[]:['export'];
}
