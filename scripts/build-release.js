import { resolve, relative, sep } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, cpSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
if(!process.env.ADMIN_WORKSPACE) throw Error('ADMIN_WORKSPACE must point to the paired admin checkout.');
const customer=resolve('.'),admin=resolve(process.env.ADMIN_WORKSPACE),output=resolve(process.argv[2]||'test-results/release');
if(!existsSync(resolve(admin,'admin-workspace.html')))throw Error('Paired admin workspace is missing admin-workspace.html.');
for(const source of [customer,admin]) if(output===source||source.startsWith(output+sep)) throw Error('Build output cannot contain or replace a source checkout.');
if(existsSync(output)) throw Error('Use a new empty output path; existing releases are never overwritten.');
const contract=spawnSync(process.execPath,['scripts/check-contracts.js'],{stdio:'inherit'});if(contract.status)process.exit(contract.status);
mkdirSync(output,{recursive:true});
for(const [name,root]of [['customer',customer],['admin',admin]]){
 const target=resolve(output,name);mkdirSync(target);
 for(const file of readdirSync(root))if(file.endsWith('.html')||['js','css','assets'].includes(file))cpSync(resolve(root,file),resolve(target,file),{recursive:true});
}
for(const file of ['functions/src','functions/package.json','firestore.rules','firestore.indexes.json','firebase.json','package.json','package-lock.json'])cpSync(resolve(file),resolve(output,file),{recursive:true});
const files={};function walk(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const file=resolve(dir,entry.name);if(entry.isDirectory())walk(file);else files[relative(output,file)]=createHash('sha256').update(readFileSync(file)).digest('hex');}}walk(output);
writeFileSync(resolve(output,'release-manifest.json'),JSON.stringify({format:'community-shop-cash-release-v1',builtAt:new Date().toISOString(),cashOnly:true,images:'firestore',deploymentPerformed:false,files},null,2)+'\n');
console.log(`Prepared cash-only release: ${output} (${Object.keys(files).length} files). No upload or live configuration changes.`);
