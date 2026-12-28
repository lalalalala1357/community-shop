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
    finish(200,`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>社區團購站｜選擇試用角色</title><style>*{box-sizing:border-box}body{font:16px/1.7 system-ui;max-width:680px;margin:32px auto;padding:20px;background:#f6f7f4;color:#2b372e}h1{font-size:30px;line-height:1.4}h2{font-size:20px;margin:0}p{color:#667268}a{display:block;background:#245a40;color:white;padding:16px 20px;border-radius:12px;margin:16px 0;text-decoration:none}a span{display:block;font-size:14px;color:#d7e5d9}code{word-break:break-all;font-size:15px}details{background:white;border:1px solid #dce4dc;border-radius:12px;padding:18px;margin-top:24px}summary{cursor:pointer;font-weight:700}.notice{font-size:13px;border-top:1px solid #dce4dc;padding-top:16px}.credentials{font-size:14px}button{font:inherit;border:1px solid #cbd6cc;background:#f5f8f4;color:#345b3b;border-radius:7px;padding:6px 10px;margin:6px;cursor:pointer}</style><p>社區團購站・私人試用</p><h1>你想先試哪一邊？</h1><p>先用測試資料逛逛，所有預訂都只是練習。</p><a href="/index.html"><h2>我是客人，來買東西 →</h2><span>逛商品、加入購物車、查詢訂單</span></a><a href="/admin/admin-login.html"><h2>我是老闆，處理店務 →</h2><span>備貨、收現金、交貨與交班</span></a><details open><summary>老闆測試帳號與密碼</summary><div class="credentials"><p>帳號<br><code id="demoEmail">${escape(state.adminEmail)}</code><button data-copy="demoEmail">複製帳號</button></p><p>密碼<br><code id="demoPassword">${escape(state.adminPassword)}</code><button data-copy="demoPassword">複製密碼</button></p></div></details><p class="notice">測試手機請填 <code>0900000001</code>，請勿填真實個資或常用密碼。這裡不會收款或出貨；電腦需保持開啟。</p><script>document.querySelectorAll('[data-copy]').forEach(button=>button.onclick=async()=>{try{await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);button.textContent='已複製';}catch{button.textContent='請長按上方文字複製';}});</script></html>`,'text/html; charset=utf-8');return;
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
