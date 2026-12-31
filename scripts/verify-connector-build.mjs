// Validate the actual serverless entry points and installed dependency graph.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const readJson=async file=>JSON.parse(await readFile(file,'utf8'));
const expected=new Map([
 ['/ping','/api/ping'],
 ['/mcp-connect','/api/mcp-connect'],
 ['/api/mcp/aws','/api/aws-mcp'],
 ['/api/mcp/aws-operations','/api/aws-operations'],
 ['/api/mcp/aws-iam','/api/aws-iam'],
]);
const vercel=await readJson('vercel.json');
assert.equal(vercel.framework,null,'vendor distribution must stay static');
assert.equal(vercel.outputDirectory,'src');
assert.ok(vercel.regions.includes('iad1'),'US runtime is required');
assert.equal(vercel.rewrites.length,expected.size);
for(const rule of vercel.rewrites)assert.equal(expected.get(rule.source),rule.destination,'unexpected rewrite');
assert.equal(new Set(vercel.rewrites.map(rule=>rule.source)).size,expected.size);
const expectedHandlers=[...new Set([...expected.values(),'/api/aws-approval'])].map(path=>path.slice(5)+'.mjs').sort();
const handlers=(await readdir('api')).filter(name=>name.endsWith('.mjs')).sort();
assert.deepEqual(handlers,expectedHandlers,'API routes must be explicitly validated');
let checked=0;
for(const dir of ['api','connector']){
 for(const name of await readdir(dir)){
  if(name.endsWith('.mjs')){
   const file=dir+'/'+name;
   const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
   assert.equal(result.status,0,result.stderr||file+' failed syntax validation');
   checked++;
  }else if(name.endsWith('.json'))await readJson(dir+'/'+name);
 }
}
for(const entry of handlers){
 // Import only. Never invoke a provider or live handler as part of build.
 const module=await import(pathToFileURL(resolve('api',entry)).href);
 assert.equal(typeof module.default?.fetch,'function',entry+' must export a fetch handler');
}
const pkg=await readJson('package.json'), lock=await readJson('package-lock.json');
for(const [name,version] of Object.entries(pkg.dependencies||{})){
 assert.equal(lock.packages[''].dependencies[name],version,'lockfile manifest mismatch: '+name);
 assert.equal(lock.packages['node_modules/'+name]?.version,version,'API dependency must be pinned: '+name);
 const installed=await readJson('node_modules/'+name+'/package.json');
 assert.equal(installed.version,version,'installed API dependency mismatch: '+name);
}
console.log('Connector build validation passed:',handlers.length,'serverless entry points,',checked,'syntax-checked modules; pinned dependencies and rewrites verified.');
