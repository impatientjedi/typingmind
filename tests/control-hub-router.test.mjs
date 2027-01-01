import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouter} from '../connector/router.mjs';
import {hubDestination} from '../connector/control-hub.mjs';

test('private /mcp-connect routes only the exact Hub URL and keeps the original request limit',{timeout:5000},async()=>{
  const env={VERCEL_ENV:'production',MCP_AUTH_TOKEN:'private-fixture-'.repeat(3),CONTROL_HUB_MCP_TOKEN:'upstream-fixture-'.repeat(3)};
  let sent=0;
  const route=createRouter('connect',env,async (url,init)=>{
    sent++;
    assert.equal(url,hubDestination);
    const rpc=JSON.parse(init.body);
    assert.equal(rpc.params.name,'get_repository_access');
    return Response.json({jsonrpc:'2.0',id:rpc.id,result:{content:[{type:'text',text:'{}'}]}});
  });
  const call=url=>route(new Request('https://typingmind-standalone.vercel.app/mcp-connect',{
    method:'POST',headers:{authorization:'Bearer '+env.MCP_AUTH_TOKEN,'content-type':'application/json'},
    body:JSON.stringify({url,options:{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:5,method:'tools/call',
      params:{name:'get_repository_access',arguments:{repo:'impatientjedi/niche-scout'}}})}})
  }));
  assert.equal((await call(hubDestination)).status,200);
  assert.ok((await call(hubDestination+'?url=other')).status>=400);
  assert.equal((await call('x'.repeat(65537))).status,400);
  assert.ok((await call('https://control-hub-two.vercel.app/api/mcp/chunnel')).status>=400);
  assert.equal(sent,1);
});
