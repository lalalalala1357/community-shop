import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
export function verifyRelease(path) {
 const root=resolve(path),manifest=JSON.parse(readFileSync(resolve(root,'release-manifest.json'),'utf8'));
 if(manifest.format!=='community-shop-cash-release-v1'||manifest.cashOnly!==true||manifest.images!=='firestore'||manifest.deploymentPerformed!==false)throw Error('Unsupported release manifest.');
 const found=new Set();function walk(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const file=resolve(dir,entry.name);if(entry.isSymbolicLink())throw Error('Release symlinks are not supported.');if(entry.isDirectory())walk(file);else if(file!==resolve(root,'release-manifest.json'))found.add(relative(root,file));}}walk(root);
 for(const [name,sha]of Object.entries(manifest.files)){
  const file=resolve(root,name);if(!file.startsWith(root+sep)||!found.delete(name))throw Error(`Invalid or missing release file: ${name}`);
  if(createHash('sha256').update(readFileSync(file)).digest('hex')!==sha)throw Error(`Release file changed: ${name}`);
 }
 if(found.size)throw Error('Release contains files outside the manifest.');return {files:Object.keys(manifest.files).length,cashOnly:true};
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url))){if(!process.argv[2])throw Error('Provide the release folder.');console.log(verifyRelease(process.argv[2]));}
