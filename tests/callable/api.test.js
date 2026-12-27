import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { cashAcceptance } from '../../scripts/staging-acceptance-core.js';

if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')) throw new Error('Callable tests require isolated emulators.');
const app = initializeApp({ projectId: 'demo-community-shop' }, 'callable-tests');
const db = getFirestore(app);
const endpoint = 'http://127.0.0.1:5008/demo-community-shop/asia-east1';
let checkoutOrderId, checkoutAccessToken, adminToken;
async function call(name, data, token) {
  const response = await fetch(`${endpoint}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ data }) });
  return { status: response.status, body: await response.json() };
}
before(async () => {
  const clean = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-community-shop/databases/(default)/documents`, { method: 'DELETE' });
  assert.equal(clean.ok, true);
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true });
  await db.doc('products/callable-product').set({ name: 'Callable 測試商品', price: 21, soldCount: 0, stockLimit: 10, isActive: true, deadline: new Date(Date.now() + 86400000).toISOString() });
});
after(async () => { await db.terminate(); await deleteApp(app); });

test('real callable transport checks anonymous checkout and secret lookup', async () => {
  const accessToken = randomBytes(32).toString('base64url');
  const data = { requestId: 'callable-request', accessToken, productId: 'callable-product', quantity: 2, customerName: 'API 隔離測試', phone: '0912345678', totalAmount: 0 };
  const result = await call('createOrder', data);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const { orderId } = result.body.result;
  checkoutOrderId = orderId; checkoutAccessToken = accessToken;
  const retry = await call('createOrder', data);
  assert.equal(retry.body.result.orderId, orderId);
  const order = await call('getOrder', { orderId, accessToken });
  assert.equal(order.body.result.totalAmount, 42);
  assert.equal(order.body.result.paymentStatus, '未收款');
  assert.equal(order.body.result.paymentMethod, '現金');
  assert.equal(order.body.result.phone, undefined);
  const wrong = await call('getOrder', { orderId, accessToken: randomBytes(32).toString('base64url') });
  assert.equal(wrong.status, 403);
  const fakePhone = await call('ordersByVerifiedPhone', { phone: data.phone, verified: true });
  assert.equal(fakePhone.status, 400);
});
test('real Authentication tokens distinguish ordinary and authorized admins', async () => {
  const response = await fetch('http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'demo-admin@example.test', password: 'demo-test-only-password', returnSecureToken: true }) });
  const account = await response.json();
  assert.ok(account.idToken);
  assert.equal((await call('adminAuthorize', {}, account.idToken)).status, 403);
  await db.doc(`adminUsers/${account.localId}`).set({ enabled: true });
  adminToken = account.idToken;
  assert.equal((await call('adminAuthorize', {}, account.idToken)).body.result.authorized, true);
  const order = (await db.collection('orders').limit(1).get()).docs[0];
  const update = await call('adminUpdateOrder', { orderId: order.id, expectedVersion: order.data().version, patch: { status: '可取貨' } }, account.idToken);
  assert.equal(update.status, 200, JSON.stringify(update.body));
  assert.equal((await db.doc(`publicOrders/${order.id}`).get()).data().status, '可取貨');
});
test('callable wish response never contains contact or voter data', async () => {
  await db.doc('wishes/callable-wish').set({ title: '測試願望', votes: 5, phone: '0912345678', voters: ['0912345678'], customerName: '私密', isActive: true });
  const result = await call('listPublicWishes', {});
  assert.equal(result.status, 200);
  const wish = result.body.result.items.find(item => item.id === 'callable-wish');
  assert.equal(wish.phone, undefined);
  assert.equal(wish.customerName, undefined);
  assert.equal(wish.voters, undefined);
});
test('Callable maintenance status is safe and new checkout fails closed', async () => {
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: false, internalNote: 'private' });
  assert.deepEqual((await call('commerceStatus', {})).body.result, { acceptingOrders: false });
  const before = (await db.collection('orders').get()).size;
  const result = await call('createOrder', { requestId: 'closed-request', accessToken: randomBytes(32).toString('base64url'), productId: 'callable-product', quantity: 1, customerName: 'Synthetic', phone: '0912345678' });
  assert.equal(result.status, 503);
  assert.equal((await db.collection('orders').get()).size, before);
});
test('cash callable requires authorization, sufficient tender and actual-cash confirmation', async () => {
  const data = { orderId: checkoutOrderId, expectedVersion: 2, operation: 'cashPickup', requestId: 'cash-http', cashTendered: 100, confirmCashReceived: true };
  assert.equal((await call('adminUpdateOrder', data)).status, 401);
  assert.equal((await call('adminCashReport', {})).status, 401);
  assert.equal((await call('adminUpdateOrder', { ...data, cashTendered: 40 }, adminToken)).status, 400);
  assert.equal((await call('adminUpdateOrder', { ...data, confirmCashReceived: false }, adminToken)).status, 400);
  assert.equal((await db.doc(`orders/${checkoutOrderId}`).get()).data().version, 2);
});
test('cash callable atomically fulfills and replays without exposing operator or cash tender', async () => {
  const data = { orderId: checkoutOrderId, expectedVersion: 2, operation: 'cashPickup', requestId: 'cash-http', cashTendered: 100, confirmCashReceived: true };
  const result = await call('adminUpdateOrder', data, adminToken);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.result.changeAmount, 58);
  assert.equal((await call('adminUpdateOrder', data, adminToken)).body.result.alreadyProcessed, true);
  const order = (await call('getOrder', { orderId: checkoutOrderId, accessToken: checkoutAccessToken })).body.result;
  assert.equal(order.status, '已取貨'); assert.equal(order.paymentStatus, '已收款'); assert.equal(order.paidAmount, 42);
  for (const field of ['paymentBy', 'cashReceived', 'changeAmount', 'paymentAuditId']) assert.equal(order[field], undefined);
});
test('cash cancellation and refund cannot be forged through the general callable editor', async () => {
  assert.equal((await call('adminUpdateOrder', { orderId: checkoutOrderId, expectedVersion: 3, patch: { status: '已取消' } }, adminToken)).status, 200);
  assert.equal((await db.doc(`orders/${checkoutOrderId}`).get()).data().paymentStatus, '需退款');
  assert.equal((await call('adminUpdateOrder', { orderId: checkoutOrderId, expectedVersion: 4, patch: { paymentStatus: '已退款' } }, adminToken)).status, 400);
  const data = { orderId: checkoutOrderId, expectedVersion: 4, operation: 'cashRefund', requestId: 'refund-http', confirmCashReturned: true, reason: '合成退款核對' };
  assert.equal((await call('adminUpdateOrder', data, adminToken)).status, 200);
  assert.equal((await call('adminUpdateOrder', data, adminToken)).body.result.alreadyProcessed, true);
  const order = (await call('getOrder', { orderId: checkoutOrderId, accessToken: checkoutAccessToken })).body.result;
  assert.equal(order.paymentStatus, '已退款'); assert.equal(order.refundAmount, 42); assert.equal(order.paidAmount, 42);
  assert.equal((await db.collection('orderAudit').where('orderId','==',checkoutOrderId).where('kind','==','refund').get()).docs[0].data().reason, '合成退款核對');
});
test('cash report callable separates real cash receipts and completed refunds', async () => {
  const result = await call('adminCashReport', {}, adminToken);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.result.todayCollected, 42); assert.equal(result.body.result.todayRefunded, 42); assert.equal(result.body.result.todayNetCash, 0);
  assert.equal((await db.doc('products/callable-product').get()).data().soldCount, 2, 'refund must not release handed-over goods');
});
test('physical return callable requires confirmation and releases stock exactly once', async () => {
  const data = { orderId: checkoutOrderId, expectedVersion: 5, operation: 'restockReturn', requestId: 'restock-http', reason: '人工核對已完整退回且可販售', confirmReturnReceived: true, confirmResellable: true };
  assert.equal((await call('adminUpdateOrder', data)).status, 401);
  assert.equal((await call('adminUpdateOrder', { ...data, confirmResellable: false }, adminToken)).status, 400);
  const result = await call('adminUpdateOrder', data, adminToken);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal((await call('adminUpdateOrder', data, adminToken)).body.result.alreadyProcessed, true);
  assert.equal((await db.doc('products/callable-product').get()).data().soldCount, 0);
  const order = (await call('getOrder', { orderId: checkoutOrderId, accessToken: checkoutAccessToken })).body.result;
  assert.equal(order.paymentStatus, '已退款'); assert.equal(order.refundAmount, 42);
  assert.equal(order.restockedBy, undefined);
});
test('the prepared cloud cash acceptance runner works against isolated real callable transport', async () => {
  const signup = async email => {
    const response = await fetch('http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'rc3-isolated-demo-password', returnSecureToken: true }) });
    const account = await response.json(); assert.ok(account.idToken); return account;
  };
  const second = await signup('rc3-second@example.test');
  const ordinary = await signup('rc3-ordinary@example.test');
  await db.doc(`adminUsers/${second.localId}`).set({ enabled: true });
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true });
  await db.doc('products/rc3-cash').set({ name: 'RC3 synthetic cash fixture', price: 13, isActive: true, stockLimit: 5, soldCount: 0 });
  const accessToken = randomBytes(32).toString('base64url');
  const result = await call('createOrder', { requestId: 'rc3-preorder', productId: 'rc3-cash', accessToken, customerName: 'RC3 synthetic', phone: '0900000003', quantity: 1 });
  assert.equal(result.status, 200);
  const proof = await cashAcceptance({ call, db, orderId: result.body.result.orderId, accessToken, adminToken, secondAdminToken: second.idToken, ordinaryToken: ordinary.idToken, runId: 'rc3-transport' });
  assert.equal(proof.status, 'PASS'); assert.equal(proof.concurrentAdmins, true); assert.equal(proof.grossCashAndRefundSeparate, true);
});
test('retail callable validates a cash cart and replays payment with real owner authentication', async () => {
  await db.doc('products/retail-http').set({name:'合成購物車商品',price:3.35,isActive:true,soldCount:0,stockLimit:10,storeId:'main',pickupTime:new Date(Date.now()+86400000).toISOString(),pickupLocation:'合成取貨點'});
  const retail = async (action,data,token=adminToken) => call('retail',{action,data:{storeId:'main',...data}},token);
  assert.equal((await retail('session',{},undefined)).status,200);
  const quote=await retail('cart.quote',{lines:[{productId:'retail-http',quantity:3}]},null);assert.equal(quote.status,200,JSON.stringify(quote.body));assert.equal(quote.body.result.totalMinor,1005);
  assert.equal((await retail('cart.create',{paymentMethod:'online'},null)).status,400);
  const accessToken=randomBytes(32).toString('base64url'),create={requestId:'retail-http-create',accessToken,lines:[{productId:'retail-http',quantity:3}],expectedTotalMinor:1005,customerName:'合成客人',phone:'0900000008'};
  const result=await retail('cart.create',create,null);assert.equal(result.status,200,JSON.stringify(result.body));const orderId=result.body.result.orderId;
  assert.equal((await retail('cart.operate',{orderId,operation:'ready',expectedVersion:1,requestId:'retail-http-ready'},null)).status,401);
  assert.equal((await retail('cart.operate',{orderId,operation:'ready',expectedVersion:1,requestId:'retail-http-ready'})).status,200);
  const pickup={orderId,operation:'pickup',expectedVersion:2,requestId:'retail-http-pickup',confirmCashReceived:true,confirmHandedOver:true,cashTendered:20};const paid=await retail('cart.operate',pickup);assert.equal(paid.status,200,JSON.stringify(paid.body));assert.equal(paid.body.result.changeAmount,9.95);assert.equal((await retail('cart.operate',pickup)).body.result.alreadyProcessed,true);
  const summary=await call('getOrder',{orderId,accessToken});assert.equal(summary.body.result.items[0].deliveredQuantity,3);assert.equal(summary.body.result.phone,undefined);
});
test('real legacy admin claims cannot override an explicitly assigned cashier role',async()=>{
 const { getAuth }=await import('firebase-admin/auth');const user=await getAuth(app).createUser({email:'claimed-cashier@example.test',password:'synthetic-claim-password'});await getAuth(app).setCustomUserClaims(user.uid,{admin:true});await db.doc(`adminUsers/${user.uid}`).set({enabled:true,role:'cashier',storeIds:['main']});
 const response=await fetch('http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password:'synthetic-claim-password',returnSecureToken:true})});const login=await response.json();assert.ok(login.idToken);const session=await call('retail',{action:'session',data:{storeId:'main'}},login.idToken);assert.equal(session.status,200,JSON.stringify(session.body));assert.equal(session.body.result.role,'cashier');assert.equal((await call('retail',{action:'reports.period',data:{storeId:'main'}},login.idToken)).status,403);
});
