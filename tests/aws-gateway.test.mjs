import test from 'node:test';
import assert from 'node:assert/strict';
import {createAWSHandler as originalAWS,awsDestination} from '../connector/aws-gateway.mjs';
import {createRouter} from '../connector/router.mjs';
import {catalog,inventory} from '../connector/aws-inventory.mjs';
const allowGate=async()=>{};
const createAWSHandler=(route,env,run)=>originalAWS(route,env,run,allowGate);

const host='https://typingmind-standalone-preview.vercel.app';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'review/reusable-aws-mcp',VERCEL_URL:'typingmind-standalone-preview.vercel.app',MCP_AUTH_TOKEN:'mock_preview_secret_1234567',MCP_AWS_ROLE_ARN:'arn:aws:iam::123456789012:role/mcp-preview-readonly'};
const auth='Bearer '+env.MCP_AUTH_TOKEN;
const call=(name='aws_s3_buckets',args={})=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
const post=(body=call(),{origin=host,authorization=auth,wrap=false,url=host+'/api/mcp/aws',destination=host+'/api/mcp/aws'}={})=>new Request(url,{method:'POST',headers:{authorization,origin,'content-type':'application/json'},body:JSON.stringify(wrap?{url:destination,options:{method:'POST',body:JSON.stringify(body),headers:{authorization:'attacker-token'}}}:body)});
test('preview authentication, exact branch and host, independent production gate',async()=>{
 const ping=e=>createAWSHandler('ping',e);
 for(const [overrides,options,expected] of [[{}, {},200],[{}, {authorization:'bad'},401],[{VERCEL_GIT_COMMIT_REF:'untrusted'}, {},403],[{VERCEL_ENV:'production'}, {},403],[{}, {origin:'https://evil.example'},403]]) {
  const req=new Request(host+'/ping',{headers:{authorization:auth,origin:host,...options}});
  assert.equal((await ping({...env,...overrides})(req)).status,expected);
 }
 assert.equal((await ping({...env,VERCEL_ENV:'production',MCP_AWS_PRODUCTION_ENABLED:'true'})(new Request('https://typingmind-standalone.vercel.app/ping',{headers:{authorization:auth}}))).status,200);
});
test('MCP initialization, discovery, notifications and direct and native transport',async()=>{
 const handler=createAWSHandler('direct',env,async()=>({items:[]}));
 const init=await (await handler(post({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}}))).json();
 assert.equal(init.result.protocolVersion,'2025-03-26');
 const tools=await (await handler(post({jsonrpc:'2.0',id:1,method:'tools/list'}))).json();
 assert.equal(tools.result.tools.length,15);
 assert.ok(tools.result.tools.every(x=>x.annotations.readOnlyHint&&x.inputSchema.additionalProperties===false));
 assert.equal((await handler(post({jsonrpc:'2.0',method:'notifications/initialized'}))).status,202);
 const native=createAWSHandler('connect',env,async(name,args)=>({name,args}));
 const r=await (await native(post(call(),{wrap:true}))).json();
 assert.deepEqual(JSON.parse(r.result.content[0].text),{name:'aws_s3_buckets',args:{}});
 assert.equal((await native(post(call(),{wrap:true,destination:'https://evil.example/'}))).status,403);
 assert.equal(awsDestination(post()),host+'/api/mcp/aws');
});
test('mutation, script, arbitrary API, credential and unknown parameters are rejected before AWS',async()=>{
 let count=0;
 const handler=createAWSHandler('direct',env,async()=>{count++;});
 for(const c of [call('DeleteBucket'),call('aws___run_script'),call('aws_s3_buckets',{operation:'DeleteBucket'}),call('aws_s3_buckets',{credentials:'x'}),call('aws_ec2_instances',{region:'https://evil.example'}),call('aws_resource_search',{viewArn:'arn:aws:iam::123456789012:role/x'}),call('aws_identity',{__proto__:null,constructor:'x'})]){
  assert.equal((await (await handler(post(c))).json()).error.code,-32602);
 }
 assert.equal(count,0);
 assert.equal((await createAWSHandler('direct',{...env,MCP_AWS_ROLE_ARN:''})(post())).status,503);
});
test('SDK dispatch is fixed to catalog operations and projections exclude secrets',async()=>{
 const expected=['GetCallerIdentityCommand','DescribeRegionsCommand','ListIndexesCommand','SearchCommand','ListBucketsCommand','DescribeInstancesCommand','DescribeVolumesCommand','DescribeVpcsCommand','ListHostedZonesCommand','ListFunctionsCommand','DescribeDBInstancesCommand','ListDistributionsCommand','ListAccountsCommand','ListUsersCommand','ListRolesCommand'];
 const seen=[];
 for(const t of catalog){
  await inventory(t.name,{},env,undefined,async(C,Command,params,region)=>{seen.push(Command.name);assert.equal(region,'us-east-1');return {};});
 }
 assert.deepEqual(seen,expected);
 const data=await inventory('aws_lambda_functions',{},env,undefined,async()=>({Functions:[{FunctionName:'fixture',Environment:{Variables:{SECRET:'secret-value'}},CodeSha256:'secret-value'}]}));
 assert.deepEqual(data,{items:[{FunctionName:'fixture'}],nextCursor:null});
 const iam=await inventory('aws_iam_roles',{},env,undefined,async()=>({Roles:[{RoleName:'fixture',AssumeRolePolicyDocument:'sensitive'}]}));
 assert.deepEqual(iam,{items:[{RoleName:'fixture'}],nextCursor:null});
 await assert.rejects(()=>inventory('delete_bucket',{},env,undefined,async()=>{throw Error('unexpected');}));
});
test('AWS failures do not expose provider errors or credentials, bounded responses',async()=>{
 let handler=createAWSHandler('direct',env,async()=>{throw Error('secret token');});
 assert.doesNotMatch(await (await handler(post())).text(),/secret token/);
 handler=createAWSHandler('direct',env,async()=>({data:'x'.repeat(1048576)}));
 assert.equal((await (await handler(post())).json()).result.isError,true);
});
test('router retains existing GitHub preview denial and routes AWS without upstream auth',async()=>{
 const handle=createRouter('connect',env);
 const discovery={jsonrpc:'2.0',id:1,method:'tools/list'};
 assert.equal((await (await handle(post(discovery,{wrap:true}))).json()).result.tools.length,15);
 assert.equal((await handle(post(discovery,{wrap:true,destination:'https://api.githubcopilot.com/mcp/'}))).status,403);
 assert.equal((await handle(post(discovery,{wrap:true,destination:'https://evil.example/'}))).status,403);
});
