import { createServer, request as httpRequest } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
const cookieName='communityShopMobilePreview';
const same=(a,b)=>timingSafeEqual(createHash('sha256').update(String(a||'')).digest(),createHash('sha256').update(String(b||'')).digest());
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const gate=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>私人手機測試</title><style>body{font:18px system-ui;max-width:560px;margin:15vh auto;padding:24px;line-height:1.7}input,button{font:inherit;padding:12px;width:100%;box-sizing:border-box;margin:8px 0}button{background:#245a40;color:white;border:0;border-radius:8px}</style><h1>社區團購站｜私人測試</h1><p id="result">請使用聊天中提供的完整私人連結開啟。</p><form><label>私人存取碼<input name="key" autocomplete="off" required></label><button>開啟手機測試</button></form><script>const form=document.querySelector('form');async function unlock(key){const r=await fetch('/_preview/unlock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key})});if(r.ok)location.replace('/preview-help.html');else document.querySelector('#result').textContent='存取碼無效或連結已到期。';}form.onsubmit=e=>{e.preventDefault();unlock(form.elements.key.value)};const key=new URLSearchParams(location.hash.slice(1)).get('preview');if(key){history.replaceState(null,'','/');unlock(key);}</script></html>`;
export function createPreviewGateway(state,{now=()=>Date.now()}={}){
 if(state.projectId!=='demo-community-shop-mobile'||!state.secret||state.secret.length<40)throw Error('Isolated mobile demo state required');
 const attempts=new Map();
 const server=createServer(async(req,res)=>{
  const finish=(code,body='',type='text/plain; charset=utf-8')=>{res.writeHead(code,{'Content-Type':type});res.end(body)};
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
  try{
   if(now()>state.expiresAt){finish(410,'私人測試已到期，請重新啟動。');return;}
   const url=new URL(req.url,'http://preview.local'),path=decodeURIComponent(url.pathname);
   if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host){finish(403,'Origin denied');return;}
   if(path==='/_preview/unlock'&&req.method==='POST'){
    const ip=req.headers['cf-connecting-ip']||req.socket.remoteAddress,old=attempts.get(ip)||{at:now(),count:0};
    if(now()-old.at>600000){old.at=now();old.count=0;}if(old.count>=10){finish(429,'稍後再試');return;}
    let body='';for await(const chunk of req){body+=chunk;if(body.length>1024){finish(413);return;}}
    let key;try{key=JSON.parse(body).key;}catch{}
    if(!same(key,state.secret)){old.count++;if(attempts.size>1000)attempts.clear();attempts.set(ip,old);finish(403,'Access denied');return;}
    res.setHeader('Set-Cookie',`${cookieName}=${state.secret}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.max(0,Math.floor((state.expiresAt-now())/1000))}`);finish(204);return;
   }
   const cookie=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
   if(!same(cookie,state.secret)){if(path==='/'&&req.method==='GET')finish(200,gate,'text/html; charset=utf-8');else finish(403,'Private preview');return;}
   if(path==='/preview-help.html'){
    finish(200,`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>手機測試入口</title><style>body{font:18px system-ui;line-height:1.7;max-width:620px;margin:32px auto;padding:20px;background:#fff9f1;color:#352b25}a{display:block;background:#245a40;color:white;padding:14px;border-radius:10px;margin:16px 0;text-align:center;text-decoration:none}code{word-break:break-all;font-size:16px}section{background:white;border:1px solid #ead5bc;border-radius:16px;padding:20px}</style><h1>新版手機私人測試</h1><p>這是隔離測試版，不會產生正式訂單，也不會出貨。請使用測試姓名和手機 <code>0900000001</code>，不要填入真實個資。</p><a href="/index.html">看新版網站・試購物車</a><a href="/admin/admin-login.html">進入測試後台</a><section><h2>測試後台登入</h2><p>帳號：<code>${escape(state.adminEmail)}</code></p><p>密碼：<code>${escape(state.adminPassword)}</code></p><p>可測收現金、找零、分批取貨、退款和交班；全都是測試紀錄。</p></section><p>此連結只供你持有。電腦與測試程式需保持開啟；這不是正式營業網址。</p></html>`,'text/html; charset=utf-8');return;
   }
   let port,upstream;
   if(path.startsWith('/api/functions/')||state.functions.includes(path.slice(1))){
    const name=path.startsWith('/api/functions/')?path.slice('/api/functions/'.length):path.slice(1);if(!state.functions.includes(name)||!['POST','OPTIONS'].includes(req.method)){finish(404);return;}
    port=state.ports.functions;upstream=`/${state.projectId}/asia-east1/${name}${url.search}`;
   }else if(path.startsWith('/api/auth/')||/^\/(identitytoolkit|securetoken)\.googleapis\.com\/(v1|v2)\//.test(path)){
    const suffix=path.startsWith('/api/auth/')?path.slice('/api/auth'.length):path;if(!/^\/(identitytoolkit|securetoken)\.googleapis\.com\/(v1|v2)\//.test(suffix)){finish(404);return;}
    port=state.ports.auth;upstream=suffix+url.search;
   }else if(path.startsWith('/google.firestore.v1.Firestore/')||path.startsWith(`/v1/projects/${state.projectId}/databases/(default)/documents`)){
    const database=url.searchParams.get('database');if(database&&database!==`projects/${state.projectId}/databases/(default)`){finish(403);return;}
    port=state.ports.firestore;upstream=path+url.search;
   }
   if(port){
    let size=0;const headers={...req.headers,host:`127.0.0.1:${port}`};delete headers.cookie;delete headers['x-forwarded-host'];
    const proxy=httpRequest({host:'127.0.0.1',port,path:upstream,method:req.method,headers},reply=>{
     const safe={...reply.headers};delete safe['set-cookie'];delete safe['content-security-policy'];
     res.writeHead(reply.statusCode||502,safe);reply.pipe(res);
    });
    proxy.on('error',()=>{if(!res.headersSent)finish(502,'測試服務尚未就緒');else res.destroy();});
    req.on('data',chunk=>{size+=chunk.length;if(size>4*1024*1024){proxy.destroy();if(!res.headersSent)finish(413);}});
    res.on('close',()=>proxy.destroy());req.pipe(proxy);return;
   }
   if(!['GET','HEAD'].includes(req.method)){finish(405);return;}
   const admin=path.startsWith('/admin/'),base=resolve(state.release,admin?'admin':'customer'),relative=admin?path.slice('/admin/'.length):path.slice(1),file=resolve(base,relative||'index.html');
   const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
   if(!file.startsWith(base+sep)||relative.split('/').some(x=>x==='..'||x.startsWith('.'))||!types[extname(file)]){finish(404);return;}
   if(!(await stat(file)).isFile()){finish(404);return;}
   const body=await readFile(file);finish(200,req.method==='HEAD'?'':body,types[extname(file)]);
  }catch{if(!res.headersSent)finish(404,'Not found');else res.destroy();}
 });
 server.requestTimeout=120000;return server;
}
