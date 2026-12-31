// TypingMind supplies prebuilt static assets. Verify the actual distributable
// entrypoint, local Next.js scripts/styles/fonts and PWA manifest icons.
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
const root=resolve('src');
const index=await readFile(resolve(root,'index.html'),'utf8');
assert.match(index,/<html\b/i);
assert.match(index,/<\/html>/i);
const manifest=JSON.parse(await readFile(resolve(root,'manifest.json'),'utf8'));
assert.ok(typeof manifest.name==='string'&&manifest.name.length>0);
assert.ok(Array.isArray(manifest.icons)&&manifest.icons.length>0);
const refs=[...index.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)].map(match=>match[1]);
assert.ok(refs.includes('/manifest.json'),'HTML must load the manifest');
const assets=new Set(refs.filter(ref=>ref.startsWith('/_next/static/')));
assert.ok([...assets].some(ref=>ref.endsWith('.js')),'missing bundled JS references');
assert.ok([...assets].some(ref=>ref.endsWith('.css')),'missing bundled CSS references');
for(const icon of manifest.icons){
 assert.ok(typeof icon.src==='string'&&icon.src.startsWith('/')&&!icon.src.startsWith('//'),'manifest icon must be local');
 assets.add(icon.src);
}
for(const ref of assets){
 const path=resolve(root,'.'+decodeURIComponent(ref.split(/[?#]/)[0]));
 assert.ok(path.startsWith(root+sep),'asset escapes output directory');
 const info=await stat(path);
 assert.ok(info.isFile()&&info.size>0,'missing or empty static asset: '+ref);
}
console.log('Static packaging validation passed: prebuilt index, manifest and',assets.size,'referenced local assets.');
