import { readFileSync,writeFileSync,existsSync } from 'node:fs';
import { resolve,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..'),folder=resolve(root,'test-results/mobile-preview-20261227'),state=JSON.parse(readFileSync(resolve(folder,'private-state.json'),'utf8'));
const url=process.env.MOBILE_PREVIEW_LOCAL_ONLY==='1'?'http://127.0.0.1:4187':readFileSync(resolve(folder,'tunnel.log'),'utf8').match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];if(!url)throw Error('HTTPS tunnel not ready');
const require=createRequire(resolve(root,'package.json')),{chromium}=require('playwright');
const browser=await chromium.launch({headless:true,...(existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});
const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-TW',timezoneId:'Asia/Taipei'});const errors=[],networkFailures=[];
await context.route(/https:\/\/(?:firestore|identitytoolkit|securetoken)\.googleapis\.com\//,route=>{errors.push('Production Firebase request blocked');return route.abort();});
await context.route(/https:\/\/[^/]+\.(?:cloudfunctions\.net|run\.app)\//,route=>{errors.push('Production Functions request blocked');return route.abort();});
const page=await context.newPage();page.setDefaultTimeout(45000);page.on('pageerror',error=>errors.push(error.message));page.on('response',response=>{if(response.status()>=400)networkFailures.push(`${response.status()} ${new URL(response.url()).pathname}`);});page.on('console',message=>{if(message.type()==='error')networkFailures.push(message.text().slice(0,200));});
try{
 assert.equal((await context.request.get(url+'/js/firebase.js')).status(),403);
 await page.goto(url+'/#preview='+state.secret);await page.waitForURL(/preview-help\.html/);assert.equal((await context.cookies()).some(c=>c.httpOnly&&c.secure&&c.name==='communityShopMobilePreview'),true);
 await page.goto(url+'/index.html');await page.locator('#latestProductList .product-card:not(.product-card-skeleton)').first().waitFor();
 await page.goto(url+'/product.html?id=demo-apple');await page.locator('#addProductToCart').click();await page.goto(url+'/product.html?id=demo-cookie');await page.locator('#addProductToCart').click();
 await page.goto(url+'/cart.html');await page.locator('#cartCheckout [name="customerName"]').fill('手機連線測試');await page.locator('#cartCheckout [name="phone"]').fill('0900000001');await page.locator('#cartCheckout [name="agree"]').check();await page.locator('#cartSubmit').click();await page.locator('#cartSubmit').filter({hasText:'確認送出預訂'}).waitFor();await page.locator('#cartSubmit').click();await page.waitForURL(/order-success\.html/);await page.locator('#orderExtras').waitFor();const orderId=new URL(page.url()).searchParams.get('id');assert.ok(orderId);
 await page.screenshot({path:resolve(folder,'mobile-order-success.png'),fullPage:true,animations:'disabled'});
 await page.goto(url+'/admin/admin-login.html');await page.locator('[name="email"]').fill(state.adminEmail);await page.locator('[name="password"]').fill(state.adminPassword);await page.locator('#loginForm button[type="submit"]').click();await page.waitForURL(/admin-workspace\.html/);await page.locator('#workspaceSearch').fill(orderId);await page.locator('#workspaceSearchForm button').click();
 const card=()=>page.locator('.retail-record').filter({hasText:orderId});await card().locator('[data-action="order"]').click();assert.equal(await page.locator('#retail-operation').inputValue(),'ready');await page.locator('#retailDialogForm button[type="submit"]').click();await page.locator('#retailDialog').waitFor({state:'detached'});
 await card().locator('[data-action="order"]').click();assert.equal(await page.locator('#retail-operation').inputValue(),'pickup');await page.locator('#retail-cashTendered').fill('500');await page.locator('#retail-confirmCash').check();await page.locator('#retailDialogForm button[type="submit"]').click();await page.locator('#retailDialog').waitFor({state:'detached'});await card().filter({hasText:/已取貨[\s\S]*已收款/}).waitFor();
 for(const width of [360,390,820,1365]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`workspace width ${width}`);}
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:resolve(folder,'mobile-workspace.png'),fullPage:true,animations:'disabled'});assert.deepEqual(errors,[]);
 writeFileSync(resolve(folder,'verification.json'),JSON.stringify({checkedAt:new Date().toISOString(),httpsUrl:url,privateGate:true,guestCheckout:true,adminLogin:true,cashPickup:true,responsiveWidths:[360,390,820,1365],productionFirebaseRequests:0,consoleErrors:networkFailures},null,2));console.log(JSON.stringify({verified:true,url,guestCheckout:true,adminCashPickup:true,productionFirebaseRequests:0}));
}catch(error){await page.screenshot({path:resolve(folder,'preview-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({failed:error.message,consoleErrors:networkFailures,page:page.url().split('#')[0]}));throw error;}
finally{await context.close();await browser.close();}
