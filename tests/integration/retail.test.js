import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import { initializeApp, getApps, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { createRetail } from '../../functions/src/retail-service.js';
import { createCommerce } from '../../functions/src/commerce.js';
import { hash } from '../../functions/src/domain.js';
import { balanceId } from '../../functions/src/stock-ledger.js';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8088') throw Error('Fixed demo only');
const app=initializeApp({projectId:'demo-community-shop'},'retail-tests'),db=getFirestore(app);
const at=new Date(), later=new Date(at.getTime()+86400000).toISOString(),pickup=new Date(at.getTime()+172800000).toISOString();
const retail=createRetail(db,{now:()=>at}), commerce=createCommerce(db,{now:()=>at,voterKey:'demo-retail-key'});
const owner={uid:'retail-owner',token:{admin:true}}, cashier={uid:'cashier',token:{}},purchaser={uid:'purchaser',token:{}},manager={uid:'manager',token:{}}, member={uid:'member',token:{email:'m@example.test',email_verified:true}};
let env;
const call=(action,data={},user=owner)=>retail.call(action,{storeId:'main',...data},user,{ip:'127.0.0.99'});
const mutation=(action,data={},user=owner)=>call(action,{requestId:randomUUID(),...data},user);
const get=async path=>(await db.doc(path).get()).data();
const code=(promise,expected)=>assert.rejects(promise,error=>error.code===expected);
async function cart(extra={},user=null) { const data={lines:[{productId:'a',quantity:3},{productId:'b',quantity:2}],...extra}; const quote=await call('cart.quote',data,user); const input={...data,expectedTotalMinor:quote.totalMinor,requestId:randomUUID(),accessToken:randomBytes(32).toString('base64url'),customerName:'合成測試',phone:'0900000002'};return {...await call('cart.create',input,user),input,quote}; }
async function operate(orderId,operation,extra={},user=owner) {const old=await get(`orders/${orderId}`);return mutation('cart.operate',{orderId,expectedVersion:old.version,operation,reason:'隔離測試核對',...extra},user);}
async function readyPaid(extra={}) { const result=await cart(extra);await operate(result.orderId,'ready');await operate(result.orderId,'pickup',{confirmCashReceived:true,confirmHandedOver:true,cashTendered:100});return result; }
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-community-shop',firestore:{rules:readFileSync('firestore.rules','utf8')}});});
beforeEach(async()=>{
 await env.clearFirestore();await db.doc('commerceRuntime/checkout').set({acceptingOrders:true});
 await db.doc('stores/main').set({name:'合成測試門市',privacyNotice:'僅供測試',acceptingOrders:true});
 for(const [id,price]of [['a',1.01],['b',2.03]])await db.doc(`products/${id}`).set({name:id,price,isActive:true,stockLimit:100,soldCount:0,deadline:later,pickupTime:pickup,pickupLocation:'合成測試點',storeId:'main',sku:id,version:1});
 for(const [uid,role]of [['cashier','cashier'],['purchaser','purchaser'],['manager','manager']])await db.doc(`adminUsers/${uid}`).set({enabled:true,role,storeIds:['main']});
});
after(async()=>{await env.cleanup();for(const item of getApps().filter(item=>item.name==='retail-tests'||item.name.startsWith('restore-'))){await getFirestore(item).terminate();await deleteApp(item);}});
test('cart creation reprices, commits all items and replays one receipt',async()=>{
 const x=await cart();assert.equal(x.quote.totalMinor,709); const order=await get(`orders/${x.orderId}`);assert.equal(order.totalAmount,7.09);assert.equal(order.paymentStatus,'未收款');assert.equal(order.items.length,2);
 assert.equal((await get('products/a')).soldCount,3);assert.deepEqual(await call('cart.create',x.input),{orderId:x.orderId});assert.equal((await db.collection('orders').get()).size,1);
 await code(call('cart.create',{...x.input,expectedTotalMinor:1}),'already-exists');
});
test('cart rejects mixed stores, mixed batches, stale price and noncash',async()=>{
 await db.doc('products/b').update({storeId:'other'});await code(cart(),'failed-precondition');await db.doc('products/b').update({storeId:'main',pickupTime:later});await code(cart(),'failed-precondition');
 await db.doc('products/b').update({pickupTime:pickup});await code(call('cart.quote',{lines:[{productId:'a',quantity:1,expectedPriceMinor:1}]}),'failed-precondition');
 await code(call('cart.create',{paymentMethod:'card'}),'invalid-argument');assert.equal((await db.collection('orders').get()).size,0);
});
test('concurrent whole-cart checkout never oversells either item',async()=>{
 await db.doc('products/a').update({stockLimit:3});await db.doc('products/b').update({stockLimit:2});
 const results=await Promise.allSettled(Array.from({length:5},()=>cart()));assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal((await get('products/a')).soldCount,3);assert.equal((await get('products/b')).soldCount,2);
});
test('partial pickup takes full cash once, adjusts physical inventory and replays safely',async()=>{
 const x=await cart();await operate(x.orderId,'ready');
 for(const productId of ['a','b'])await mutation('stock.adjust',{productId,operation:'count',quantity:10,expectedVersion:0,reason:'實物盤點',unitCostMinor:50});
 const first={requestId:randomUUID(),orderId:x.orderId,expectedVersion:2,operation:'pickup',lines:[{productId:'a',quantity:1}],confirmCashReceived:true,confirmHandedOver:true,cashTendered:10};
 await call('cart.operate',first,cashier);await call('cart.operate',first,cashier);assert.equal((await get(`orders/${x.orderId}`)).status,'部分取貨');assert.equal((await get(`stockBalances/${balanceId('main','a')}`)).onHand,9);
 await operate(x.orderId,'pickup',{confirmHandedOver:true},cashier);const order=await get(`orders/${x.orderId}`);assert.equal(order.status,'已取貨');assert.equal(order.paidAmount,7.09);assert.equal((await db.collection('orderAudit').where('kind','==','payment').get()).size,1);
});
test('insufficient physical stock rolls back cash and order state',async()=>{
 const x=await cart();await operate(x.orderId,'ready');await mutation('stock.adjust',{productId:'a',operation:'count',quantity:0,expectedVersion:0,reason:'實物盤點'});
 await code(operate(x.orderId,'pickup',{confirmCashReceived:true,confirmHandedOver:true,cashTendered:10}),'failed-precondition');assert.equal((await get(`orders/${x.orderId}`)).paymentStatus,'未收款');assert.equal((await db.collection('orderAudit').where('kind','==','payment').get()).size,0);
});
test('sequential discounted refunds conserve cash and delivered stock returns require explicit confirmation',async()=>{
 await mutation('entity.save',{entity:'coupons',value:{code:'SAVE',kind:'fixed',value:101,enabled:true,expiresAt:later}});
 const x=await readyPaid({couponCode:'SAVE'});let total=0;
 for(const productId of ['a','a','a','b','b'])total+=(await operate(x.orderId,'refund',{lines:[{productId,quantity:1}],confirmCashReturned:true})).amount;
 assert.equal(Math.round(total*100),608);const order=await get(`orders/${x.orderId}`);assert.equal(order.refundAmount,6.08);assert.equal(order.status,'已取消');assert.equal((await get('products/a')).soldCount,3);
 await code(operate(x.orderId,'restock',{}),'failed-precondition');await operate(x.orderId,'restock',{confirmReturnReceived:true,confirmResellable:true});assert.equal((await get('products/a')).soldCount,0);
 await code(operate(x.orderId,'restock',{confirmReturnReceived:true,confirmResellable:true}),'failed-precondition');
});
test('unfulfilled refund releases reservation without creating phantom physical returns',async()=>{
 const x=await cart();await operate(x.orderId,'ready');await operate(x.orderId,'pickup',{lines:[{productId:'a',quantity:1}],confirmCashReceived:true,confirmHandedOver:true,cashTendered:10});
 await operate(x.orderId,'refund',{lines:[{productId:'a',quantity:2}],confirmCashReturned:true});assert.equal((await get('products/a')).soldCount,1);
 await code(operate(x.orderId,'restock',{lines:[{productId:'a',quantity:1}],confirmReturnReceived:true,confirmResellable:true}),'failed-precondition');
 await operate(x.orderId,'pickup',{confirmHandedOver:true});assert.equal((await get(`orders/${x.orderId}`)).paymentStatus,'部分退款');
});
test('zero-price lines remain refundable until all quantities have been processed',async()=>{
 await db.doc('products/a').update({price:0});await db.doc('products/b').update({price:0});const x=await readyPaid();
 await operate(x.orderId,'refund',{lines:[{productId:'a',quantity:1}],confirmCashReturned:true});assert.equal((await get(`orders/${x.orderId}`)).paymentStatus,'部分退款');await operate(x.orderId,'refund',{confirmCashReturned:true});assert.equal((await get(`orders/${x.orderId}`)).paymentStatus,'已退款');
});
test('coupon last-slot concurrency, verified membership and unpaid cancellation restore quota',async()=>{
 const c=await mutation('entity.save',{entity:'coupons',value:{code:'MEMBER',kind:'fixed',value:100,memberOnly:true,usageLimit:1,enabled:true,expiresAt:later,restoreOnUnpaidCancel:true}});
 await code(cart({couponCode:'MEMBER'},{uid:'unverified',token:{}}),'failed-precondition');const x=await cart({couponCode:'MEMBER'},member);await code(cart({couponCode:'MEMBER'},member),'resource-exhausted');await operate(x.orderId,'cancel');assert.equal((await get(`coupons/${c.id}`)).usedCount,0);await cart({couponCode:'MEMBER'},member);
});
test('cashier cannot refund or browse other stores, purchasing staff do not receive customer PII',async()=>{
 const x=await readyPaid();await code(operate(x.orderId,'refund',{confirmCashReturned:true},cashier),'permission-denied');await code(call('entity.list',{entity:'orders',storeId:'other'},cashier),'permission-denied');
 const rows=await call('entity.list',{entity:'orders'},purchaser);for(const key of ['phone','customerName','note','lineId','adminNote','memberUid'])assert.equal(rows.items[0][key],undefined);
 const detail=await call('entity.get',{entity:'orders',id:x.orderId},purchaser);assert.equal(detail.phone,undefined);
 await db.doc('adminUsers/disabled').set({enabled:false});await code(call('session',{}, {uid:'disabled',token:{admin:true}}),'permission-denied');
});
test('rules deny raw order/member/backup data to guests and scoped staff',async()=>{
 await cart();for(const user of [env.unauthenticatedContext(),env.authenticatedContext('cashier')]){
  const client=user.firestore();for(const collection of ['orders','members','orderAccess','cashShifts','retailRequests'])await assertFails(getDoc(doc(client,collection,'secret')));
  await assertFails(setDoc(doc(client,'products','new'),{name:'forged',price:1}));
 }
});
test('customer requests require proof, pending guard and atomically approve one change',async()=>{
 const x=await cart();await code(mutation('request.create',{orderId:x.orderId,accessToken:'x'.repeat(43),type:'cancel',reason:'測試'},null),'permission-denied');
 const request=await mutation('request.create',{orderId:x.orderId,accessToken:x.input.accessToken,type:'change',patch:{note:'新的備註'},reason:'需要修改'},null);
 await code(mutation('request.create',{orderId:x.orderId,accessToken:x.input.accessToken,type:'cancel',reason:'重複'},null),'already-exists');
 await mutation('request.decide',{id:request.id,expectedVersion:1,expectedOrderVersion:1,decision:'approved'});const order=await get(`orders/${x.orderId}`);assert.equal(order.note,'新的備註');assert.equal(order.items[0].cancelledQuantity,0);assert.equal((await get('products/a')).soldCount,3);
});
test('account linking accepts only nonce proof and never phone equality',async()=>{
 const x=await cart();await code(call('account.linkOrder',{orderId:x.orderId,phone:'0900000002'},member),'invalid-argument');await call('account.linkOrder',{orderId:x.orderId,accessToken:x.input.accessToken},member);
 assert.equal((await call('account.orders',{},member)).items.length,1);await code(call('account.order',{orderId:x.orderId},{uid:'stranger',token:{}}),'permission-denied');await code(call('account.linkOrder',{orderId:x.orderId,accessToken:x.input.accessToken},{uid:'stranger',token:{}}),'permission-denied');
});
test('cash shifts require real counted differences, bind collections and block stale close',async()=>{
 await db.doc('stores/main').update({requireCashShift:true});const x=await cart();await operate(x.orderId,'ready');await code(operate(x.orderId,'pickup',{confirmCashReceived:true,confirmHandedOver:true,cashTendered:10},cashier),'failed-precondition');
 const openId=randomUUID();const shift=await call('shift.operate',{operation:'open',requestId:openId,openingMinor:10000},cashier);
 assert.equal((await call('operation.status',{command:'shift.operate',requestId:openId},cashier)).completed,true);
 await operate(x.orderId,'pickup',{confirmCashReceived:true,confirmHandedOver:true,cashTendered:10},cashier);assert.equal((await get(`cashShifts/${shift.id}`)).collectedMinor,709);
 await code(mutation('shift.operate',{operation:'close',id:shift.id,expectedVersion:1,countedMinor:10709},cashier),'aborted');await code(mutation('shift.operate',{operation:'close',id:shift.id,expectedVersion:2,countedMinor:10000},cashier),'invalid-argument');
 const close=await mutation('shift.operate',{operation:'close',id:shift.id,expectedVersion:2,countedMinor:10709},cashier);assert.equal(close.differenceMinor,0);
});
test('procurement receipt is idempotent and unknown historical costs remain unknown',async()=>{
 await mutation('stock.adjust',{productId:'a',operation:'count',quantity:2,expectedVersion:0,reason:'原有庫存未有成本'});
 const supplier=await mutation('entity.save',{entity:'suppliers',value:{name:'合成供應商'}});
 const purchase=await mutation('purchase.save',{supplierId:supplier.id,lines:[{productId:'a',quantity:3,unitCostMinor:50}]});
 const data={id:purchase.id,expectedVersion:1,confirmReceived:true,trackInventory:true,requestId:randomUUID()};await call('purchase.receive',data);await call('purchase.receive',data);
 const stock=await get(`stockBalances/${balanceId('main','a')}`);assert.equal(stock.onHand,5);assert.equal(stock.unitCostMinor,null);assert.equal((await db.collection('stockMovements').where('kind','==','purchase-receipt').get()).size,1);assert.equal((await db.collection('orderAudit').where('kind','==','payment').get()).size,0);
 await db.doc(`suppliers/${supplier.id}`).update({enabled:false});await code(mutation('purchase.save',{supplierId:supplier.id,lines:[{productId:'a',quantity:1,unitCostMinor:50}]}),'invalid-argument');
});
test('transfers enforce both store scopes and preserve target weighted cost',async()=>{
 await db.doc('products/c').set({name:'c',storeId:'other',sku:'a'});await db.doc(`stockBalances/${balanceId('other','c')}`).set({onHand:5,unitCostMinor:100,tracking:true,version:1});
 await mutation('stock.adjust',{productId:'a',operation:'count',quantity:5,expectedVersion:0,reason:'盤點',unitCostMinor:50});
 const data={productId:'a',targetStoreId:'other',targetProductId:'c',quantity:5,reason:'實物調貨',confirmTransferred:true};await code(mutation('stock.transfer',data,manager),'permission-denied');await mutation('stock.transfer',data);assert.equal((await get(`stockBalances/${balanceId('other','c')}`)).unitCostMinor,75);
});
test('notifications remain manual and ready reminders require a ready order',async()=>{
 const x=await cart();await code(mutation('notification.create',{orderId:x.orderId,template:'ready'}),'failed-precondition');await operate(x.orderId,'ready');const job=await mutation('notification.create',{orderId:x.orderId,template:'ready'});assert.equal((await get(`notificationJobs/${job.id}`)).status,'pending');await code(mutation('notification.mark',{id:job.id,expectedVersion:1,status:'sent'}),'invalid-argument');await mutation('notification.mark',{id:job.id,expectedVersion:1,status:'sent',confirmSent:true});
});
test('period report uses actual cash and store filter, malformed old amounts surface gaps',async()=>{
 await readyPaid();await db.doc('orders/bad-legacy').set({totalAmount:'bad',createdAt:at,productName:'bad'});await db.doc('orderAudit/other').set({storeId:'other',kind:'payment',method:'現金',amount:100,eventAt:at});
 const report=await call('reports.period',{start:new Date(at.getTime()-10000).toISOString(),end:new Date(at.getTime()+10000).toISOString()});assert.equal(report.collectedMinor,709);assert.equal(report.grossProfitMinor,null);assert.ok(report.dataGaps>0);
});
test('maintenance backup freezes writers, exports typed records and restores another empty demo',async()=>{
 await cart();await db.doc('suppliers/typed').set({name:'型別測試',createdAt:new Timestamp(1700000000,123456789),location:new GeoPoint(25,121),reference:db.doc('products/a'),bytes:Buffer.from([0,255])});
 await mutation('settings.masterCheckout',{acceptingOrders:false});const backupId=randomUUID();const start=await call('backup.begin',{requestId:backupId});
 await code(mutation('stock.adjust',{productId:'a',operation:'count',quantity:1,expectedVersion:0,reason:'不該成功'}),'unavailable');
 const ownerClient=env.authenticatedContext('retail-owner',{admin:true}).firestore();await assertFails(setDoc(doc(ownerClient,'announcements','frozen'),{content:'blocked'}));
 const items=[];for(const collection of start.collections){let cursor=null;do{const page=await call('backup.page',{collection,cursor,backupId});items.push(...page.items);cursor=page.cursor;}while(cursor);}
 await call('backup.end',{backupId});const targetProjectId=`demo-restore-${randomUUID().slice(0,8)}`,jobId=randomUUID();await call('backup.restore.start',{targetProjectId,jobId});
 for(let i=0;i<items.length;i+=3){const data={targetProjectId,jobId,requestId:randomUUID(),items:items.slice(i,i+3)};await call('backup.restore.chunk',data);await call('backup.restore.chunk',data);}
 const result=await call('backup.restore.finish',{targetProjectId,jobId,expectedCount:items.length});assert.equal(result.restored,items.length);
 const target=getFirestore(getApps().find(a=>a.name===`restore-${targetProjectId}`)),typed=(await target.doc('suppliers/typed').get()).data();assert.equal(typed.createdAt.nanoseconds,(await get('suppliers/typed')).createdAt.nanoseconds);assert.equal(typed.reference.firestore.projectId,targetProjectId);assert.equal((await target.doc('commerceRuntime/checkout').get()).data().acceptingOrders,false);
 await code(call('backup.restore.start',{targetProjectId:'production-shop',jobId:randomUUID()}),'failed-precondition');
});
test('expired maintenance leases release writes and rate pruning touches no financial records',async()=>{
 await db.doc('maintenanceLocks/global').set({active:true,leaseUntil:new Date(at.getTime()-1)});await cart();await db.doc('commerceRateLimits/expired').set({expiresAt:new Date(at.getTime()-1000)});const dry=await call('maintenance.pruneRates');assert.ok(dry.candidates>=1);await call('maintenance.pruneRates',{apply:true});assert.equal(await get('commerceRateLimits/expired'),undefined);assert.equal((await db.collection('orders').get()).size,1);
});
test('scoped owners cannot alter global owners and paid single orders allow cashier handover only',async()=>{
 await db.doc('adminUsers/scoped-owner').set({enabled:true,role:'owner',storeIds:['main']});await db.doc('adminUsers/global-owner').set({enabled:true,storeIds:['*'],version:1});
 await code(mutation('staff.save',{uid:'global-owner',expectedVersion:1,role:'cashier',storeIds:['main'],enabled:true,name:'不能更動'}, {uid:'scoped-owner',token:{}}),'permission-denied');
 const {orderId}=await commerce.createOrder({requestId:randomUUID(),accessToken:randomBytes(32).toString('base64url'),productId:'a',quantity:1,customerName:'測試',phone:'0900000001'});
 await commerce.updateOrder({orderId,expectedVersion:1,patch:{status:'可取貨',paymentStatus:'已收款',paymentMethod:'現金',paymentAt:at.toISOString()}},owner);
 await mutation('order.operate',{orderId,expectedVersion:2,operation:'deliverPaid',confirmCashReceived:true},cashier);assert.equal((await get(`orders/${orderId}`)).status,'已取貨');
 await code(commerce.updateOrder({orderId,expectedVersion:3,patch:{status:'部分取貨'}},owner),'failed-precondition');
});
test('store settings require real facts before opening and backend associates authenticated single orders',async()=>{
 await code(mutation('settings.checkout',{acceptingOrders:true,confirmOpen:true}),'failed-precondition');
 await mutation('settings.save',{expectedVersion:0,value:{name:'合成店家',contactUrl:'https://example.test',openingHours:'測試時段',pickupLocation:'合成地點',pickupPolicy:'測試取貨說明',changeAndCancellationPolicy:'測試取消說明',privacyNotice:'測試個資說明',published:true}});
 await mutation('settings.checkout',{acceptingOrders:true,confirmOpen:true});assert.equal((await call('public.profile')).configured,true);
 const {orderId}=await commerce.createOrder({requestId:randomUUID(),accessToken:randomBytes(32).toString('base64url'),productId:'a',quantity:1,customerName:'測試',phone:'0900000001'},{auth:member});assert.equal((await get(`orders/${orderId}`)).memberUid,member.uid);
});
test('partial procurement receipt records actual quantities, rejects overreceipt and finishes without double stock',async()=>{
 const supplier=await mutation('entity.save',{entity:'suppliers',value:{name:'合成供應商'}}),purchase=await mutation('purchase.save',{supplierId:supplier.id,lines:[{productId:'a',quantity:5,unitCostMinor:50},{productId:'b',quantity:2,unitCostMinor:100}]});
 const first={id:purchase.id,expectedVersion:1,confirmReceived:true,trackInventory:true,lines:[{productId:'a',quantity:2}],requestId:randomUUID()};await call('purchase.receive',first);await call('purchase.receive',first);assert.equal((await get(`purchaseOrders/${purchase.id}`)).status,'partial');assert.equal((await get(`stockBalances/${balanceId('main','a')}`)).onHand,2);
 await code(mutation('purchase.receive',{id:purchase.id,expectedVersion:2,confirmReceived:true,lines:[{productId:'a',quantity:4}]}),'failed-precondition');
 await code(mutation('purchase.save',{id:purchase.id,expectedVersion:2,supplierId:supplier.id,lines:[{productId:'a',quantity:1,unitCostMinor:1}]}),'failed-precondition');
 await mutation('purchase.receive',{id:purchase.id,expectedVersion:2,confirmReceived:true,trackInventory:true});assert.equal((await get(`purchaseOrders/${purchase.id}`)).status,'received');assert.equal((await get(`stockBalances/${balanceId('main','a')}`)).onHand,5);
});
test('wish titles, manager responses and public summaries stay inside the selected store',async()=>{
 const input={title:'合成同名願望',customerName:'測試',phone:'0900000002'};
 await commerce.createWish({...input,requestId:'wish-main',storeId:'main'});await commerce.createWish({...input,requestId:'wish-other',storeId:'other'});
 assert.deepEqual((await commerce.listWishes({storeId:'main'})).items.map(row=>row.id),['wish-main']);assert.deepEqual((await commerce.listWishes({storeId:'other'})).items.map(row=>row.id),['wish-other']);
 await mutation('entity.save',{entity:'wishes',id:'wish-main',expectedVersion:0,value:{adminReply:'已回覆',isAccepted:true,isActive:true,productId:'a'}},manager);const summary=await get('publicWishes/wish-main');assert.equal(summary.adminReply,'已回覆');assert.equal(summary.phone,undefined);assert.equal(summary.storeId,'main');
 await code(mutation('entity.save',{entity:'wishes',id:'wish-other',expectedVersion:0,value:{adminReply:'不該成功'}},manager),'permission-denied');
 await mutation('entity.archive',{entity:'wishes',id:'wish-main',expectedVersion:1},manager);assert.equal((await commerce.listWishes({storeId:'main'})).items.length,0);
 const announcement=await mutation('entity.save',{entity:'announcements',value:{content:'合成公告',isActive:true}},manager);assert.equal((await get(`announcements/${announcement.id}`)).storeId,'main');
});
test('concurrent final coupon quota is consumed once across verified members',async()=>{
 const coupon=await mutation('entity.save',{entity:'coupons',value:{code:'LAST',kind:'fixed',value:1,memberOnly:true,usageLimit:1,enabled:true,expiresAt:later}});
 const results=await Promise.allSettled([cart({couponCode:'LAST'},member),cart({couponCode:'LAST'},{uid:'other-member',token:{email_verified:true}})]);assert.equal(results.filter(row=>row.status==='fulfilled').length,1);assert.equal((await get(`coupons/${coupon.id}`)).usedCount,1);
});
test('new schema records reject legacy direct edits while the versioned backend remains usable',async()=>{
 const product=await mutation('entity.save',{entity:'products',value:{name:'新版商品',sku:'NEW-SCHEMA',priceMinor:100,category:'測試',deadline:later,pickupTime:pickup,pickupLocation:'合成測試點',isActive:true,imageUrls:[]}});
 const client=env.authenticatedContext('retail-owner',{admin:true}).firestore();
 await assertFails(setDoc(doc(client,'products',product.id),{price:99},{merge:true}));await assertFails(setDoc(doc(client,'productImages',product.id),{imageUrls:[]},{merge:true}));
 const old=await get(`products/${product.id}`);await mutation('entity.save',{entity:'products',id:product.id,expectedVersion:old.version,value:{...old,priceMinor:200}});assert.equal((await get(`products/${product.id}`)).price,2);
});
test('legacy handover evidence stays reserved when a customer cancellation is approved',async()=>{
 const accessToken=randomBytes(32).toString('base64url'),{orderId}=await commerce.createOrder({requestId:randomUUID(),accessToken,productId:'a',quantity:2,customerName:'測試',phone:'0900000001'});
 // Simulates imported legacy evidence; current editors already prevent reverting handover status.
 await db.doc(`orders/${orderId}`).update({status:'可取貨',pickupAt:at,paymentStatus:'已收款',paidAmount:2.02,paymentAt:at,paymentMethod:'現金'});
 const request=await mutation('request.create',{orderId,accessToken,type:'cancel',reason:'需要退貨核對'},null);await mutation('request.decide',{id:request.id,expectedVersion:1,expectedOrderVersion:1,decision:'approved'});
 assert.equal((await get('products/a')).soldCount,2);assert.equal((await get(`orders/${orderId}`)).stockDisposition,'awaiting-return');assert.equal((await get(`orders/${orderId}`)).paymentStatus,'需退款');
});
test('legacy orders without verified payment state cannot be silently converted',async()=>{
 const id='legacy-unrecorded';await db.doc(`orders/${id}`).set({orderId:id,productId:'a',price:1.01,quantity:1,totalAmount:1.01,status:'可取貨',version:1});await code(mutation('cart.convert',{orderId:id,expectedVersion:1}),'failed-precondition');assert.equal((await get(`orders/${id}`)).orderKind,undefined);
});
test('an assigned store role overrides legacy admin claims in APIs and raw database rules',async()=>{
 const claimed={uid:'claimed-staff',token:{admin:true}};await db.doc('adminUsers/claimed-staff').set({enabled:true,role:'cashier',storeIds:['main']});assert.equal((await call('session',{},claimed)).role,'cashier');await code(call('reports.period',{},claimed),'permission-denied');await code(call('entity.list',{entity:'orders',storeId:'other'},claimed),'permission-denied');
 const client=env.authenticatedContext('claimed-staff',{admin:true}).firestore();await assertFails(getDoc(doc(client,'orders','private')));await assertFails(setDoc(doc(client,'products','forged'),{price:1,soldCount:0,stockLimit:0}));
});
