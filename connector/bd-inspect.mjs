// Read-only, static inspection of ONE public page of a registered directory.
// No API key, cookie or browser session is sent. Only same-origin assets are read.
// It reports what the server actually delivers; it does not execute JavaScript.
const VOID=new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr']);
const MAX_PAGE=1536*1024,MAX_ASSET=512*1024,MAX_ASSETS=6,MAX_ELEMENTS=10,MAX_CSS=12,MAX_JS=8;
const SELECTOR_HELP='arguments.selector must be a simple selector of 1 to 100 characters: a tag, .class, #id or a combination such as div.sfv-pill.';
const LIMITATIONS=[
 'Static inspection: HTML, inline styles and same-origin CSS/JS as delivered. JavaScript is not executed, so elements created at runtime are found only through the script matches.',
 'No computed styles, screenshots, viewport emulation or console output.',
 'CSS is matched by class or id text; check the reported @media context before concluding which rule applies on mobile.'
];
export class InspectError extends Error{constructor(m){super(m);this.name='InspectError';}}
export const inspectTool={
 name:'bd_inspect_page',
 description:'Read-only static inspection of one public page of the connected directory: elements matching a simple selector, their inline style, and the same-origin CSS and JavaScript rules that mention the selector. Sends no API key or cookies. Does not compute styles or take screenshots.',
 inputSchema:{type:'object',properties:{
  selector:{type:'string',maxLength:100,description:'Simple selector: tag, .class, #id or a combination (for example .sfv-pill).'},
  path:{type:'string',maxLength:200,description:'Site-relative page path, default /. No host or query string.'}
 },required:['selector'],additionalProperties:false},
 annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}
};
export function parseSelector(input){
 const m=typeof input==='string'&&input.length>=1&&input.length<=100?/^([a-z][a-z0-9-]*)?((?:[.#][A-Za-z_][\w-]*)*)$/i.exec(input):null;
 if(!m)throw new TypeError(SELECTOR_HELP);
 const parts=m[2]?m[2].match(/[.#][^.#]+/g):[];
 const ids=parts.filter(p=>p[0]==='#').map(p=>p.slice(1));
 const classes=parts.filter(p=>p[0]==='.').map(p=>p.slice(1));
 if(ids.length>1||(!m[1]&&!parts.length))throw new TypeError(SELECTOR_HELP);
 return {tag:m[1]?m[1].toLowerCase():null,id:ids[0]||null,classes};
}
export function inspectPlan(site,args){
 if(args===null||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>k!=='path'&&k!=='selector'))throw new TypeError('Supply only selector and, optionally, path.');
 const path=args.path===undefined?'/':args.path;
 if(typeof path!=='string'||path.length>200||!/^\/[\w\-./~%]*$/.test(path)||path.startsWith('//')||path.includes('..'))throw new TypeError('arguments.path must be a site-relative path such as /, /search or /about/contact, without host or query string.');
 const selector=parseSelector(args.selector);
 const url=new URL(path,site);
 if(url.origin!==site)throw new TypeError('arguments.path must stay on the connected site.');
 return {site,url:url.href,selector,raw:args.selector};
}
const esc=s=>s.replace(/[.*+?^(){}|$[\]\\]/g,'\\$&');
function attrs(s){
 const out={};
 for(const m of s.matchAll(/([^\s=\/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g))out[m[1].toLowerCase()]??=m[2]??m[3]??m[4]??'';
 return out;
}
async function fetchText(url,send,signal,limit){
 const res=await send(url,{method:'GET',redirect:'error',headers:{accept:'text/html,text/css,application/javascript,*/*;q=0.1','user-agent':'directory-inspector/1'},signal:AbortSignal.any([signal,AbortSignal.timeout(15000)].filter(Boolean))});
 if(!res.ok){await res.body?.cancel().catch(()=>{});throw Error('status');}
 const chunks=[];let n=0;
 for await(const c of res.body){n+=c.byteLength;if(n>limit)throw Error('size');chunks.push(c);}
 const all=new Uint8Array(n);let at=0;for(const c of chunks){all.set(c,at);at+=c.byteLength;}
 return new TextDecoder().decode(all);
}
function cssHits(code,tokens,source){
 const out=[],seen=new Set();
 for(const t of tokens){
  for(const m of code.matchAll(new RegExp(esc(t)+'(?![\\w-])','g'))){
   const start=code.lastIndexOf('}',m.index)+1;
   if(seen.has(start))continue;seen.add(start);
   let end=code.indexOf('}',m.index);end=end<0?Math.min(code.length,m.index+400):end+1;
   let within=null,depth=0;
   for(let i=start-1;i>=0;i--){
    const c=code[i];
    if(c==='}')depth++;
    else if(c==='{'){
     if(depth===0){const head=code.slice(Math.max(code.lastIndexOf('}',i),code.lastIndexOf(';',i))+1,i).trim();if(head.startsWith('@'))within=head.slice(0,200);break;}
     depth--;
    }
   }
   out.push({source,...(within?{within}:{}),rule:code.slice(start,end).trim().slice(0,800)});
   if(out.length>=6)return out;
  }
 }
 return out;
}
function scriptHits(code,names,source){
 const out=[],seen=new Set();
 for(const n of names){
  for(const m of code.matchAll(new RegExp(esc(n)+'(?![\\w-])','g'))){
   const bucket=Math.floor(m.index/300);if(seen.has(bucket))continue;seen.add(bucket);
   out.push({source,context:code.slice(Math.max(0,m.index-150),m.index+150)});
   if(out.length>=4)return out;
  }
 }
 return out;
}
export async function inspectPage(plan,send,signal,key=''){
 const {site,url,selector}=plan;
 let html;
 try{html=await fetchText(url,send,signal,MAX_PAGE);}catch{throw new InspectError('The page could not be read from the connected site.');}
 if(!/<html|<!doctype|<body/i.test(html.slice(0,4000)))throw new InspectError('The response was not an HTML page.');
 const styles=[],scripts=[],links=[];
 let body=html.replace(/<!--[\s\S]*?-->/g,'');
 body=body.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi,(_,c)=>{styles.push({source:'inline <style> #'+(styles.length+1),code:c});return '';});
 body=body.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi,(_,a,c)=>{
  const at=attrs(a);
  if(at.src)links.push({kind:'script',href:at.src});
  else if(c.trim()&&!/json/i.test(at.type||''))scripts.push({source:'inline <script> #'+(scripts.length+1),code:c});
  return '';
 });
 for(const m of body.matchAll(/<link\b([^>]*)>/gi)){const at=attrs(m[1]);if(/stylesheet/i.test(at.rel||'')&&at.href)links.push({kind:'style',href:at.href});}
 const elements=[],stack=[];
 for(const m of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)([^>]*)>/g)){
  const name=m[2].toLowerCase();
  if(m[1]){const i=stack.map(s=>s.name).lastIndexOf(name);if(i>=0)stack.length=i;continue;}
  const at=attrs(m[3]),classes=(at.class||'').split(/\s+/).filter(Boolean);
  const label=name+(at.id?'#'+at.id:'')+classes.slice(0,2).map(c=>'.'+c).join('');
  const hit=(!selector.tag||selector.tag===name)&&(!selector.id||selector.id===at.id)&&selector.classes.every(c=>classes.includes(c));
  if(hit&&elements.length<MAX_ELEMENTS){
   const keep={};
   for(const [k,v] of Object.entries(at))if(/^(data-|aria-)/.test(k)||['role','href','type','title','name','onclick'].includes(k))if(Object.keys(keep).length<12)keep[k]=String(v).slice(0,200);
   elements.push({tag:name,id:at.id||null,classes,...(at.style?{inline_style:at.style.slice(0,500)}:{}),attributes:keep,ancestors:stack.slice(-5).map(s=>s.label)});
  }
  if(!VOID.has(name)&&!/\/\s*$/.test(m[3]))stack.push({name,label});
 }
 const external=new Set(),sources=[];
 const counts={style:0,script:0};
 for(const l of links){
  let u;try{u=new URL(l.href,url);}catch{continue;}
  if(u.origin!==site){external.add(u.hostname);continue;}
  if(counts[l.kind]>=MAX_ASSETS)continue;
  counts[l.kind]++;
  try{
   const code=await fetchText(u.href,send,signal,MAX_ASSET);
   (l.kind==='style'?styles:scripts).push({source:u.pathname,code});
  }catch{sources.push({source:u.pathname,read:false});}
 }
 const tokens=[...selector.classes.map(c=>'.'+c),...(selector.id?['#'+selector.id]:[])];
 const names=[...selector.classes,...(selector.id?[selector.id]:[])];
 const css_matches=[],script_matches=[];
 if(tokens.length){
  for(const s of styles){sources.push({source:s.source,read:true});css_matches.push(...cssHits(s.code,tokens,s.source));}
  for(const s of scripts){sources.push({source:s.source,read:true});script_matches.push(...scriptHits(s.code,names,s.source));}
 }
 const title=/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
 const viewport=/<meta\b[^>]*name=["']viewport["'][^>]*>/i.exec(html);
 const result={site,url,selector:plan.raw,page:{title:title?title[1].trim().slice(0,200):null,viewport:viewport?(attrs(viewport[0].slice(5)).content||null):null},found:elements.length>0,elements,css_matches:css_matches.slice(0,MAX_CSS),script_matches:script_matches.slice(0,MAX_JS),sources_read:sources.slice(0,20),skipped_cross_origin:[...external].slice(0,10),limitations:tokens.length?LIMITATIONS:[...LIMITATIONS,'A tag-only selector is not searched in CSS or scripts.']};
 if(key&&JSON.stringify(result).includes(key))throw new InspectError('Inspection output withheld.');
 return result;
}
