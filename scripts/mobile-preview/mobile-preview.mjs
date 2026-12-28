import { existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,openSync,cpSync } from 'node:fs';
import { resolve,dirname,delimiter } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { spawn,spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { createPreviewGateway } from './gateway.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..'),folder=resolve(root,'test-results/mobile-preview-20261227'),stateFile=resolve(folder,'private-state.json');
const command=process.argv[2]||'status',projectId='demo-community-shop-mobile';
const readState=()=>JSON.parse(readFileSync(stateFile,'utf8'));
function save(state){writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n',{mode:0o600});}
function detach(binary,args,log,cwd=root,env=process.env){const fd=openSync(resolve(folder,log),'a',0o600);const child=spawn(binary,args,{cwd,env,detached:true,stdio:['ignore',fd,fd]});child.unref();return child.pid;}
async function prepare(){
 if(existsSync(stateFile))return readState();
 const admin=process.env.ADMIN_WORKSPACE;if(!admin)throw Error('ADMIN_WORKSPACE required');
 mkdirSync(folder,{recursive:true,mode:0o700});const release=resolve(folder,'release');
 const build=spawnSync(process.execPath,[resolve(root,'scripts/build-release.js'),release],{cwd:root,env:process.env,stdio:'inherit'});if(build.status)throw Error('Release preparation failed');
 const ports={gateway:4187,firestore:8187,auth:9197,functions:5107};
 const config={functions:[{source:'release/functions',codebase:'commerce',runtime:'nodejs22'}],firestore:{rules:'release/firestore.rules',indexes:'release/firestore.indexes.json'},emulators:{firestore:{host:'127.0.0.1',port:ports.firestore,websocketPort:9157},auth:{host:'127.0.0.1',port:ports.auth},functions:{host:'127.0.0.1',port:ports.functions},hub:{host:'127.0.0.1',port:4407},logging:{host:'127.0.0.1',port:4507},eventarc:{host:'127.0.0.1',port:9397},tasks:{host:'127.0.0.1',port:9597},ui:{enabled:false},singleProjectMode:true}};
 writeFileSync(resolve(folder,'firebase.preview.json'),JSON.stringify(config,null,2));
 const functions=[...readFileSync(resolve(release,'functions/src/index.js'),'utf8').matchAll(/export const (\w+)\s*=/g)].map(m=>m[1]).filter(name=>name!=='projectWish');
 const state={projectId,root,folder,release,ports,functions,secret:randomBytes(32).toString('base64url'),adminEmail:'mobile-owner@example.test',adminPassword:randomBytes(16).toString('base64url'),expiresAt:Date.now()+24*3600000,pids:{}};
 for(const name of ['customer','admin']){
  const base=resolve(release,name),js=resolve(base,'js');
  writeFileSync(resolve(js,'commerce-config.js'),`// Isolated private demo only; never use this file for production.\nexport const commerceConfig=Object.freeze({enabled:false,region:'asia-east1',appCheckSiteKey:'',phoneVerificationEnabled:false,publicSiteBaseUrl:location.origin+'/'});\nexport const useEmulators=true;\n`);
  writeFileSync(resolve(js,'firebase-config.js'),`export const firebaseConfig={projectId:'${projectId}',apiKey:'demo-key',authDomain:'${projectId}.firebaseapp.com',appId:'demo-mobile-preview'};\n`);
  let firebase=readFileSync(resolve(js,'firebase.js'),'utf8').replace('  getFirestore,','  getFirestore,\n  initializeFirestore,').replaceAll('demo-community-shop',projectId);
  firebase=firebase.replace('export const db = getFirestore(app);',`export const db = initializeFirestore(app,{host:location.host,ssl:location.protocol==='https:',experimentalForceLongPolling:true});`);
  firebase=firebase.replace("  connectFirestoreEmulator(db, \"127.0.0.1\", 8088);",'');
  firebase=firebase.replace('"http://127.0.0.1:9098"','location.origin');writeFileSync(resolve(js,'firebase.js'),firebase);
  const api=resolve(js,'services/commerce-api.js');let source=readFileSync(api,'utf8').replace('const functions = getFunctions(app, commerceConfig.region);',"const functions = getFunctions(app, location.origin);");source=source.replace("if (useEmulators) connectFunctionsEmulator(functions, '127.0.0.1', 5008);\nelse if",'if');writeFileSync(api,source);
  writeFileSync(resolve(js,'mobile-preview-banner.js'),`const bar=document.createElement('div');bar.className='private-preview-banner';bar.innerHTML='<strong>私人手機測試｜非正式訂單，請勿填真實個資</strong><a href="/index.html">前台</a><a href="/admin/admin-login.html">後台</a><a href="/preview-help.html">測試帳號</a>';document.body.prepend(bar);`);
  for(const file of readdirSync(base).filter(file=>file.endsWith('.html'))){let html=readFileSync(resolve(base,file),'utf8');html=html.replace('</head>',`<meta name="robots" content="noindex,nofollow"><style>.private-preview-banner{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;padding:10px;background:#245a40;color:white;font:14px/1.5 system-ui;position:sticky;top:0;z-index:100000}.private-preview-banner a{color:white;text-decoration:underline;padding:2px 5px}.topbar,.header{position:static!important}</style></head>`).replace('</body>','<script type="module" src="js/mobile-preview-banner.js"></script></body>');writeFileSync(resolve(base,file),html);}
 }
 save(state);return state;
}
function refreshInterface(state, admin) {
 if(!admin || !existsSync(resolve(admin,'admin-workspace.html'))) throw Error('ADMIN_WORKSPACE must point to the paired admin checkout.');
 const runtimeFiles=new Set(['firebase.js','firebase-config.js','commerce-config.js','commerce-api.js']);
 for(const [name,source] of [['customer',root],['admin',admin]]) {
  const base=resolve(state.release,name);
  for(const dir of ['js','css','assets']) if(existsSync(resolve(source,dir))) cpSync(resolve(source,dir),resolve(base,dir),{recursive:true,filter:path=>!runtimeFiles.has(path.split('/').at(-1))});
  writeFileSync(resolve(base,'js/mobile-preview-banner.js'),`const bar=document.createElement('div');bar.className='private-preview-banner';bar.innerHTML='<span>私人試用・請勿填真實資料</span><a href="/preview-help.html">切換角色／帳密</a>';document.body.prepend(bar);`);
  for(const file of readdirSync(source).filter(file=>file.endsWith('.html'))) {
   let html=readFileSync(resolve(source,file),'utf8');
   html=html.replace('</head>','<meta name="robots" content="noindex,nofollow"><style>.private-preview-banner{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;padding:8px 12px;background:#e8eee9;color:#355543;font:12px/1.5 system-ui}.private-preview-banner a{color:#355543;text-decoration:underline;padding:4px}.topbar,.header{position:static!important}</style></head>').replace('</body>','<script type="module" src="js/mobile-preview-banner.js"></script></body>');
   writeFileSync(resolve(base,file),html);
  }
 }
 writeFileSync(resolve(folder,'ui-refresh.json'),JSON.stringify({updatedAt:new Date().toISOString(),projectId:state.projectId,interfaceOnly:true,credentialsChanged:false,productionDataChanged:false},null,2));
}
async function seed(state){
 process.env.FIRESTORE_EMULATOR_HOST=`127.0.0.1:${state.ports.firestore}`;process.env.FIREBASE_AUTH_EMULATOR_HOST=`127.0.0.1:${state.ports.auth}`;
 const require=createRequire(resolve(root,'package.json'));const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore'),{getAuth}=require('firebase-admin/auth');const app=initializeApp({projectId},'mobile-preview-seed'),db=getFirestore(app);
 if((await db.doc('commerceRuntime/mobilePreviewSeed').get()).exists){await db.terminate();await deleteApp(app);return;}
 let user;try{user=await getAuth(app).getUserByEmail(state.adminEmail);}catch{user=await getAuth(app).createUser({email:state.adminEmail,password:state.adminPassword,emailVerified:true});}
 const deadline=new Date(Date.now()+7*86400000).toISOString(),pickup=new Date(Date.now()+10*86400000).toISOString();
 const batch=db.batch();batch.set(db.doc(`adminUsers/${user.uid}`),{enabled:true,role:'owner',storeIds:['*'],name:'手機測試店主',email:state.adminEmail,version:1});
 batch.set(db.doc('commerceRuntime/checkout'),{acceptingOrders:true});
 batch.set(db.doc('stores/main'),{storeId:'main',name:'社區團購站｜手機測試',contactUrl:'https://example.com',contactLabel:'示範聯絡方式（非客服）',openingHours:'私人測試期間',pickupLocation:'示範取貨點（不出貨）',pickupPolicy:'這是私人手機測試，所有商品均為示範，不會出貨。',paymentPolicy:'僅模擬到店現金收退款，不會收取任何款項。',changeAndCancellationPolicy:'測試取消與退款流程，不影響正式訂單。',privacyNotice:'請使用測試姓名與0900000001，不要填寫真實個資或常用密碼。',faqs:[{question:'這是正式網站嗎？',answer:'這是隔離的私人手機測試，正式資料完全分開。'}],published:true,acceptingOrders:true,version:1,policyVersion:1});
 for(const [id,name,price,category]of [['demo-apple','【示範】蘋果分享組',120,'水果'],['demo-cookie','【示範】手作餅乾',80,'點心'],['demo-tea','【示範】冷泡茶組',150,'飲品']]){
  batch.set(db.doc(`products/${id}`),{name,price,category,spec:'手機測試商品',description:'此為示範商品，僅供測試購物車與到店付現流程，不會出貨。',sku:id,storeId:'main',isActive:true,stockLimit:100,soldCount:0,deadline,pickupTime:pickup,pickupLocation:'示範取貨點（不出貨）',createdAt:new Date(),version:1,imageStorageVersion:2});batch.set(db.doc(`productCategories/${id}`),{storeId:'main',name:category});
 }
 batch.set(db.doc('announcements/demo'),{content:'私人手機測試：請使用測試資料，所有訂單均不會正式成立。',isActive:true,storeId:'main'});batch.set(db.doc('commerceRuntime/mobilePreviewSeed'),{seededAt:new Date()});await batch.commit();
 const {createCommerce}=await import(pathToFileURL(resolve(state.release,'functions/src/commerce.js')));const commerce=createCommerce(db);const order=await commerce.createOrder({productId:'demo-apple',quantity:2,customerName:'示範客人',phone:'0900000001',requestId:'mobile-preview-seed-order',accessToken:randomBytes(32).toString('base64url')});await commerce.updateOrder({orderId:order.orderId,expectedVersion:1,patch:{status:'可取貨'}},{uid:user.uid,token:{}});
 await db.terminate();await deleteApp(app);
}
if(command==='prepare'){await prepare();console.log('Private mobile bundle prepared.');}
else if(command==='refresh-ui'){refreshInterface(readState(),process.env.ADMIN_WORKSPACE);console.log('Private preview interface refreshed. Existing isolated data and credentials preserved.');}
else if(command==='serve'){const state=readState();createPreviewGateway(state).listen(state.ports.gateway,'127.0.0.1',()=>console.log('Private mobile gateway ready.'));}
else if(command==='seed'){await seed(readState());console.log('Isolated synthetic mobile fixtures ready.');}
else if(command==='start'){
 const state=await prepare(),java=resolve(root,'.local-tools/java21');
 if(!state.pids.emulators){state.pids.emulators=detach(process.execPath,[resolve(root,'node_modules/firebase-tools/lib/bin/firebase.js'),'emulators:start','--project',projectId,'--only','firestore,auth,functions','--config',resolve(folder,'firebase.preview.json')],'emulators.log',folder,{...process.env,CI:'1',JAVA_HOME:java,PATH:resolve(java,'bin')+delimiter+process.env.PATH});save(state);}
 console.log('Isolated mobile emulators starting. Run seed and serve after Functions are ready.');
}else if(command==='launch-gateway'){
 const state=readState();if(!state.pids.gateway){state.pids.gateway=detach(process.execPath,[fileURLToPath(import.meta.url),'serve'],'gateway.log');save(state);}console.log('Private gateway starting.');
}else if(command==='launch-tunnel'){
 const state=readState();if(!state.pids.tunnel){state.pids.tunnel=detach('/opt/homebrew/bin/cloudflared',['tunnel','--url',`http://127.0.0.1:${state.ports.gateway}`,'--no-autoupdate','--protocol','http2'],'tunnel.log',folder);save(state);}console.log('HTTPS private preview tunnel starting.');
}else if(command==='status'){
 const state=readState(),log=existsSync(resolve(folder,'tunnel.log'))?readFileSync(resolve(folder,'tunnel.log'),'utf8'):'',url=log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];const alive=Object.values(state.pids).length===3&&Object.values(state.pids).every(pid=>{try{process.kill(pid,0);return true;}catch{return false;}}),ready=!!url&&alive&&state.expiresAt>Date.now();console.log(JSON.stringify({projectId,ready,expiresAt:new Date(state.expiresAt).toISOString(),pids:state.pids,url:url||null,...(ready&&process.argv.includes('--show-private-link')?{privateLink:url+'/#preview='+state.secret}:{})}));
}else if(command==='stop'){
 const state=readState();for(const pid of Object.values(state.pids)){try{process.kill(-pid,'SIGTERM');}catch{}}state.pids={};state.expiresAt=Date.now();save(state);console.log('Private mobile preview stopped.');
}else throw Error('Unknown mobile preview command');
