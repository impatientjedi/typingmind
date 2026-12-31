import test from 'node:test';
import assert from 'node:assert/strict';
import {makeEnforcer,awsGate,bdGate,readGate,bdReadKinds,EnforcerError,validConnectorToken} from '../connector/enforcer.mjs';
const env={VERCEL_ENV:'production',CONNECTOR_ENFORCER_TOKEN:'Aa1!'+'x'.repeat(21)};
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
 const p={method:'DELETE',site:'https://scooperfinder.com',operation:'deleteUser',url:'https://scooperfinder.com/api/v2/user/delete'};
 assert.throws(()=>bdGate(p,'execute','id','digest'));
 assert.deepEqual(bdGate(p,'execute','id','digest',{confirmed:true,categories:['contact']}).categories,['live','delete','contact']);
 assert.deepEqual(bdReadKinds({url:'https://scooperfinder.com/api/v2/user/get',operation:'listUsers'}),['export']);
});

test('widget metadata/code is not a member export',()=>{
 assert.deepEqual(bdReadKinds({url:'https://scooperfinder.com/api/v2/data_widgets/get',operation:'listWidgets'}),[]);
});

test('diagnostics distinguish configuration, auth, scope, policy, receipt and transport without leaking response data',async()=>{
 const cases=[
  [{},async()=>assert.fail(),'ENFORCER_CONFIG'],
  [env,async()=>Response.json({reason:'authentication_failed'},{status:401}),'ENFORCER_AUTH'],
  ...[['unregistered_resource',403,'ENFORCER_SCOPE'],['never',403,'ENFORCER_NEVER'],['restrict',403,'ENFORCER_RESTRICT'],['ask',403,'ENFORCER_ASK_READ'],['policy_unavailable',503,'ENFORCER_UNAVAILABLE'],['duplicate_proposal',409,'ENFORCER_APPROVAL'],['already_claimed',409,'ENFORCER_APPROVAL'],['proposal_changed_or_expired',403,'ENFORCER_APPROVAL'],['policy_changed',403,'ENFORCER_POLICY_CHANGED'],['synthetic-secret',403,'ENFORCER_DENIED']].map(([reason,status,code])=>[env,async()=>Response.json({allowed:false,reason,detail:'synthetic-secret'},{status}),code]),
  [env,async()=>{throw Error('synthetic-secret')},'ENFORCER_UNAVAILABLE'],
  [env,async()=>Response.json({allowed:true}),'ENFORCER_PROTOCOL'],
  [env,async()=>Response.json({allowed:true,decision:'ask'}),'ENFORCER_ASK_READ']
 ];
 for(const [config,send,code] of cases)await assert.rejects(()=>makeEnforcer(config,send)(request),e=>e instanceof EnforcerError&&e.code===code&&!e.message.includes('synthetic-secret'));
});
test('ordinary site metadata reads have no guarded category, customer reads do',()=>{
 for(const [operation,path] of [['verifyToken','token/verify'],['getSiteInfo','site_info/get'],['listWidgets','data_widgets/get']])assert.deepEqual(bdReadKinds({operation,url:'https://scooperfinder.com/api/v2/'+path}),[]);
 assert.deepEqual(bdReadKinds({operation:'getUser',url:'https://scooperfinder.com/api/v2/user/get'}),['export']);
 assert.deepEqual(bdGate({method:'PUT',site:'https://scooperfinder.com',operation:'updateWidget',url:'https://scooperfinder.com/api/v2/data_widgets/update'},'propose','id','digest').categories,['live']);
});

test('dedicated credential supports mixed-case, digit and symbol tokens longer than 24 characters',async()=>{
 for(const token of ['Aa1!'+'x'.repeat(21),'Aa1!@#%^&*()[]{}-_=+;:,.?/'+'x'.repeat(70)]){
  assert.equal(validConnectorToken(token),true);
  await makeEnforcer({...env,CONNECTOR_ENFORCER_TOKEN:token},async(url,opts)=>{
   assert.equal(new Headers(opts.headers).get('authorization'),'Bearer '+token);
   return Response.json({allowed:true,decision:'allow'});
  })(request);
 }
 for(const token of [undefined,'','Aa1!'+'x'.repeat(20),'aa1!'+'x'.repeat(21),'AA1!'+'X'.repeat(21),'Aa!!'+'x'.repeat(21),'Aa11'+'x'.repeat(21),'a'.repeat(64),env.CONNECTOR_ENFORCER_TOKEN+' ',env.CONNECTOR_ENFORCER_TOKEN+'\n',env.CONNECTOR_ENFORCER_TOKEN+'é']){
  assert.equal(validConnectorToken(token),false);
  await assert.rejects(()=>makeEnforcer({...env,CONNECTOR_ENFORCER_TOKEN:token},()=>assert.fail('invalid credential must never be sent'))(request),{code:'ENFORCER_CONFIG'});
 }
 for(const key of ['MCP_AUTH_TOKEN','MCP_APPROVAL_OWNER_TOKEN','MCP_GITHUB_TOKEN']){
  await assert.rejects(()=>makeEnforcer({...env,[key]:env.CONNECTOR_ENFORCER_TOKEN},()=>assert.fail('reused token must never be sent'))(request),{code:'ENFORCER_CONFIG'});
 }
});
