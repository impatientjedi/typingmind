import {makeEnforcer,readGate} from './enforcer.mjs';
import { timingSafeEqual } from 'node:crypto';

const origin = 'https://typingmind-standalone.vercel.app';
const github = 'https://api.githubcopilot.com/mcp/';
const tools = new Map([
  ['get_file_contents', ['path', 'ref', 'sha']],
  ['list_branches', ['page', 'perPage']],
  ['list_commits', ['sha', 'page', 'perPage']],
]);
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const reply = (status, body, extra = {}) => new Response(body == null ? null : JSON.stringify(body), {
  status, headers: { 'cache-control': 'private, no-store', 'content-type': 'application/json',
    'x-content-type-options': 'nosniff', ...extra },
});
const error = (status, userMessage) => reply(status, { userMessage });

function authorized(req, secret) {
  if (!/^[a-zA-Z0-9_-]{21,128}$/.test(secret || '')) return false;
  const expected = Buffer.from('Bearer ' + secret);
  const value = Buffer.from(req.headers.get('authorization') || '');
  return expected.length === value.length && timingSafeEqual(value, expected);
}

async function readBounded(message, limit) {
  if (!message.body || Number(message.headers.get('content-length')) > limit) throw Error();
  const chunks = [];
  let size = 0;
  for await (const chunk of message.body) {
    size += chunk.byteLength;
    if (size > limit) throw Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function scopedCall(params, repos) {
  const args = params?.arguments;
  const fields = tools.get(params?.name);
  if (!fields || !isObject(args)) return null;
  const {owner, repo} = args;
  if (![owner, repo].every(s => typeof s === 'string' && /^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(s)) ||
      !repos.includes((owner + '/' + repo).toLowerCase())) return null;
  if (!Object.keys(args).every(key => ['owner','repo',...fields].includes(key))) return null;
  for (const key of ['path','ref','sha']) {
    if (!Object.hasOwn(args,key)) continue;
    const value = args[key];
    if (typeof value !== 'string' || value.length > 1024 || /[\x00-\x1f\\]/.test(value) ||
        value.split('/').some(part => part === '..' || part === '.')) return null;
  }
  for (const key of ['page','perPage']) {
    if (Object.hasOwn(args,key) && (!Number.isSafeInteger(args[key]) || args[key] < 1 ||
        (key === 'perPage' && args[key] > 100))) return null;
  }
  return {name:params.name, arguments:args};
}

// Reconstruct the RPC and headers. Never proxy arbitrary browser URLs,
// commands, credentials, tool names, or client-provided transport options.
function command(envelope, repos) {
  if (envelope?.url !== github && envelope?.url !== github.slice(0,-1)) return null;
  const options = envelope.options;
  if (options?.method !== 'POST' || typeof options.body !== 'string') return null;
  const rpc = JSON.parse(options.body);
  if (rpc?.jsonrpc !== '2.0') return null;
  const {id, method} = rpc;
  const notice = method === 'notifications/initialized' && !Object.hasOwn(rpc,'id');
  if (!notice && !Number.isSafeInteger(id) && !(typeof id === 'string' && /^[\w.-]{1,128}$/.test(id))) return null;
  const headers = new Headers(options.headers || {});
  const protocol = headers.get('mcp-protocol-version') || rpc.params?.protocolVersion;
  if (protocol && (typeof protocol !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(protocol))) return null;
  const session = headers.get('mcp-session-id');
  if (session && !/^[!-~]{1,512}$/.test(session)) return null;
  let params = {};
  if (method === 'initialize') {
    if (!protocol) return null;
    params = {protocolVersion:protocol, capabilities:{}, clientInfo:{name:'typingmind-standalone',version:'1.0'}};
  } else if (method === 'tools/call') {
    params = scopedCall(rpc.params,repos);
    if (!params) return null;
  } else if (!notice && method !== 'tools/list' && method !== 'ping') return null;
  return {rpc:{jsonrpc:'2.0',id,method,params}, protocol, session, notice};
}

function decode(text, type, id) {
  if (type === 'application/json') return JSON.parse(text);
  if (type === 'text/event-stream') {
    for (const event of text.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter(s => s.startsWith('data:')).map(s => s.slice(5)).join('\n');
      if (!data || data.trim() === '[DONE]') continue;
      const parsed = JSON.parse(data);
      if (parsed?.id === id) return parsed;
    }
  }
  throw Error();
}

export function createHandler(route, env = process.env, send = fetch, gate=makeEnforcer(env)) {
  return async req => {
    if (env.VERCEL_ENV !== 'production' || new URL(req.url).origin !== origin)
      return error(403,'Connector unavailable on this deployment.');
    if ((req.headers.has('origin') && req.headers.get('origin') !== origin) ||
        (req.headers.has('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin'))
      return error(403,'Same-origin requests only.');
    if (!authorized(req,env.MCP_AUTH_TOKEN)) return error(401,'Invalid connector token.');
    if (route === 'ping') return req.method === 'GET' ? reply(200,{status:'ok'}) : error(405,'GET required.');
    if (req.method !== 'POST') return error(405,'POST required.');
    if (!/^application\/json(?:;|$)/i.test(req.headers.get('content-type') || '')) return error(415,'JSON required.');
    const repos = (env.MCP_GITHUB_REPOS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
    if (!repos.length || !env.MCP_GITHUB_TOKEN || env.MCP_GITHUB_TOKEN === env.MCP_AUTH_TOKEN)
      return error(503,'Configure GitHub credentials and repository access.');
    let call;
    try { call = command(JSON.parse(await readBounded(req,65536)),repos); }
    catch { return error(400,'Invalid or oversized connector request.'); }
    if (!call) return error(403,'Only approved GitHub repository reads are allowed.');
    const {rpc,protocol,session,notice} = call;
    if(rpc.method==='tools/call')try{await gate(readGate('github',(rpc.params.arguments.owner+'/'+rpc.params.arguments.repo).toLowerCase(),rpc.params.name));}catch{return error(403,'Enforcer blocked this read or its policy is unavailable. No GitHub request made.');}
    try {
      const headers = new Headers({
        authorization:'Bearer '+env.MCP_GITHUB_TOKEN, 'content-type':'application/json',
        accept:'application/json, text/event-stream', 'x-mcp-readonly':'true',
        'x-mcp-tools':[...tools.keys()].join(','),
      });
      if (session) headers.set('mcp-session-id',session);
      if (protocol) headers.set('mcp-protocol-version',protocol);
      const response = await send(github,{method:'POST',headers,body:JSON.stringify(rpc),
        redirect:'error',signal:AbortSignal.any([req.signal,AbortSignal.timeout(25000)])});
      if (!response.ok || notice) {
        await response.body?.cancel();
        if (response.ok) return reply(202,null);
        return error(502,'GitHub MCP rejected the request. Check token and repository permissions.');
      }
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      const result = decode(await readBounded(response,2097152),type,rpc.id);
      if (result?.jsonrpc !== '2.0' || result.id !== rpc.id || !isObject(result.result) || result.error)
        return error(502,'GitHub MCP could not complete the request.');
      const extra = {};
      if (rpc.method === 'initialize') {
        const sid = response.headers.get('mcp-session-id');
        if (sid) extra['mcp-session-id'] = sid;
        result.result.capabilities = {tools:{}};
      }
      if (rpc.method === 'tools/list') {
        const available = result.result.tools.filter(tool => tools.has(tool?.name)).map(tool => {
          const properties = tool.inputSchema?.properties;
          if (!properties) throw Error();
          const keys = ['owner','repo',...tools.get(tool.name)];
          return {...tool,inputSchema:{...tool.inputSchema,additionalProperties:false,
            properties:Object.fromEntries(Object.entries(properties).filter(([k]) => keys.includes(k)))}};
        });
        if (!available.length) throw Error();
        result.result = {tools:available};
      }
      return reply(200,{jsonrpc:'2.0',id:rpc.id,result:result.result},extra);
    } catch { return error(502,'GitHub MCP returned an unavailable, oversized or invalid response.'); }
  };
}
