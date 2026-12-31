import test from 'node:test';
import assert from 'node:assert/strict';
import {makeEnforcer,awsGate,bdGate,readGate,bdReadKinds} from '../connector/enforcer.mjs';
const env={VERCEL_ENV:'production',CONNECTOR_ENFORCER_TOKEN:'a'.repeat(64)};
const request=readGate('github','impatientjedi/test','list_branches');
test('no skill or provider input required; server authenticates exact fixed endpoint',async()=>{
 let calls=0;
 await makeEnforcer(env,async(url,opts)=>{calls++;assert.equal(url,'https://control-hub-two.vercel.app/api/mcp/connector-enforcer');assert.equal(opts.redirect,'error');assert.equal(opts.headers.authorization,'Bearer '+env.CONNECTOR_ENFORCER_TOKEN);assert.deepEqual(JSON.parse(opts.body),request);return Response.json({allowed:true,decision:'allow'});})(request);
 assert.equal(calls,1);
});
test('fails closed on missing config, denial, outage, malformed reply or Ask read',async()=>{
 await assert.rejects(()=>makeEnforcer({},()=>assert.fail())(request));
 for(const send of [async()=>Response.json({allowed:false},{status:403}),async()=>{throw Error()},async()=>Response.json({allowed:true}),async()=>Response.json({allowed:true,decision:'ask'})])await assert.rejects(()=>makeEnforcer(env,send)(request));
});
test('AWS effects, BD owner classification and conservative customer read',()=>{
 assert.deepEqual(awsGate({operation:'CreateUser',account:'123456789012'},'propose','id','digest').categories,['live','access']);
 const p={method:'DELETE',site:'https://scooperfinder.com',operation:'deleteUser'};
 assert.throws(()=>bdGate(p,'execute','id','digest'));
 assert.deepEqual(bdGate(p,'execute','id','digest',{confirmed:true,categories:['contact']}).categories,['live','delete','contact']);
 assert.deepEqual(bdReadKinds({url:'https://scooperfinder.com/api/v2/user/get',operation:'listUsers'}),['export']);
});

test('widget metadata/code is not a member export',()=>{
 assert.deepEqual(bdReadKinds({url:'https://scooperfinder.com/api/v2/data_widgets/get',operation:'listWidgets'}),[]);
});
