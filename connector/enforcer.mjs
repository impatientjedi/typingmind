// Trusted backend only. Never expose this token or gate as an MCP tool.
const endpoint='https://control-hub-two.vercel.app/api/mcp/connector-enforcer';
export const categories=['money','contact','live','settings','dns','delete','database','access','publish','export','secrets','other'];
const messages=Object.freeze({
 ENFORCER_CONFIG:'Enforcer connection is not configured correctly on the production connector. The dedicated server token must exceed 24 characters and contain uppercase and lowercase letters, digits and symbols, using printable ASCII without whitespace. Use a separate token; never send it in chat.',
 ENFORCER_AUTH:'Enforcer authentication failed. The production Control Hub and connector must use the same dedicated server token.',
 ENFORCER_UNAVAILABLE:'Control Hub Enforcer is unavailable or the connection timed out.',
 ENFORCER_PROTOCOL:'Enforcer returned an invalid or unexpected response. Verify the deployed Control Hub endpoint and connector versions.',
 ENFORCER_SCOPE:'Enforcer blocked a guarded operation: the service resource is not linked to an active Control Hub project.',
 ENFORCER_NEVER:'Enforcer denied the operation: a current rule is Never.',
 ENFORCER_RESTRICT:'Enforcer restricted the operation: a current rule is missing or does not permit it.',
 ENFORCER_ASK_READ:'Enforcer requires authorization for this guarded read; the connector cannot consume a write approval for a read.',
 ENFORCER_APPROVAL:'Enforcer rejected the proposal or execution receipt: it is duplicate, expired, changed, or already used.',
 ENFORCER_POLICY_CHANGED:'Enforcer blocked execution because the current policy changed.',
 ENFORCER_DENIED:'Enforcer denied the operation.',
});
export class EnforcerError extends Error {
 constructor(code){super(Object.hasOwn(messages,code)?messages[code]:messages.ENFORCER_DENIED);this.name='EnforcerError';this.code=Object.hasOwn(messages,code)?code:'ENFORCER_DENIED';}
}
const reasons=Object.freeze({unregistered_resource:'ENFORCER_SCOPE',never:'ENFORCER_NEVER',restrict:'ENFORCER_RESTRICT',ask:'ENFORCER_ASK_READ',policy_unavailable:'ENFORCER_UNAVAILABLE',policy_changed:'ENFORCER_POLICY_CHANGED',duplicate_proposal:'ENFORCER_APPROVAL',proposal_changed_or_expired:'ENFORCER_APPROVAL',already_claimed:'ENFORCER_APPROVAL',invalid_request:'ENFORCER_PROTOCOL'});
// Keep this contract identical to Control Hub's credential validation.
export function validConnectorToken(token){
 return typeof token==='string'&&token.length>24&&!/[^\x21-\x7e]/.test(token)&&/[A-Z]/.test(token)&&/[a-z]/.test(token)&&/[0-9]/.test(token)&&/[^A-Za-z0-9]/.test(token);
}
export function makeEnforcer(env=process.env,send=fetch){
 return async request=>{
  const token=env.CONNECTOR_ENFORCER_TOKEN;
  if(env.VERCEL_ENV!=='production'||!validConnectorToken(token)||[env.MCP_AUTH_TOKEN,env.MCP_APPROVAL_OWNER_TOKEN,env.MCP_GITHUB_TOKEN].includes(token))throw new EnforcerError('ENFORCER_CONFIG');
  let r;
  try{r=await send(endpoint,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(request),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});}
  catch{throw new EnforcerError('ENFORCER_UNAVAILABLE');}
  if(r.status===401)throw new EnforcerError('ENFORCER_AUTH');
  let result;try{result=await r.json();}catch{throw new EnforcerError(r.status>=500?'ENFORCER_UNAVAILABLE':'ENFORCER_PROTOCOL');}
  if(!r.ok){
   const reason=result?.reason;
   if(typeof reason==='string'&&Object.hasOwn(reasons,reason))throw new EnforcerError(reasons[reason]);
   throw new EnforcerError(r.status>=500?'ENFORCER_UNAVAILABLE':r.status===403?'ENFORCER_DENIED':'ENFORCER_PROTOCOL');
  }
  if(result?.allowed!==true||!['allow','ask'].includes(result.decision))throw new EnforcerError('ENFORCER_PROTOCOL');
  if(request.phase==='read'&&result.decision!=='allow')throw new EnforcerError('ENFORCER_ASK_READ');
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
 const group=new URL(p.url).pathname.split('/')[3];
 // New endpoint families with intrinsically guarded effects cannot be
 // under-classified by an AI or by omitting a checkbox at owner review.
 if(p.operation!=='refreshSiteCache'&&['website_settings','website_design_settings','data_flows','data_flow_actions','bd_webhooks','installer_groups','installer_steps','plugin_records','image_settings'].includes(group))mandatory.push('settings');
 if(['bd_webhooks','data_flow_actions','data_flows','installer_groups','installer_steps','plugin_records'].includes(group))mandatory.push('access');
 if(['email_schedule','email_automation_settings','email_outbox','messages','chat_message_items','chat_message_threads'].includes(group))mandatory.push('contact');
 if(['post_transactions','marketing_offers'].includes(group))mandatory.push('money');
 if(p.operation==='applyDesignSettings'&&p.arguments?.changes?.delete?.length)mandatory.push('delete');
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
 if(group==='website_design_settings'){
  // A bounded named context or single design record is ordinary presentation metadata;
  // whole-site discovery receives the existing export policy.
  return p.operation==='getDesignSetting'||p.operation==='getDesignSettingFields'||(p.operation==='getDesignSettingsContext'&&p.arguments?.names)||p.operation==='listDesignSettings'&&p.arguments?.property==='setting_name'&&p.arguments?.property_value?[]:['export'];
 }
 return p.operation==='verifyToken'||['site_info','data_widgets','menus','menu_items','sidebars','form','form_fields','redirect_301','list_seo','email_templates','list_countries','list_professions','list_services','location_cities','location_states','subscription_types','tag_groups','tag_types','tags','data_types','data_widgets_rel','website_labels','website_labels_translation','list_seo_template','image_settings','category_group','list_states'].includes(group)?[]:['export'];
}

