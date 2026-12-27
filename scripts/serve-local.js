import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
const root=resolve(process.argv[2]||'.'),port=Number(process.argv[3]||4173);
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Port must be 1024-65535.');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1'),path=decodeURIComponent(url.pathname),file=resolve(root,`.${path==='/'?'/index.html':path}`),relative=file.slice(root.length+1);
 if(!file.startsWith(root+sep)||!types[extname(file)]||relative.split(sep).some(part=>part.startsWith('.')||['node_modules','functions','test-results','config','docs'].includes(part)))throw Error();
 if(!(await stat(file)).isFile())throw Error();res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('Content-Type',types[extname(file)]);res.end(await readFile(file));
}catch{res.writeHead(404).end('Not found');}}).listen(port,'127.0.0.1',()=>console.log(`Local files: http://127.0.0.1:${port}/ (use ?emulator=1 for the separately running demo backend)`));
