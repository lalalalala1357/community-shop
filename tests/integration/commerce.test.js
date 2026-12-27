import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, collection } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { createCommerce } from '../../functions/src/commerce.js';

const projectId = 'demo-community-shop';
if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Tests require the loopback Firestore Emulator; production is forbidden.');
const app = initializeApp({ projectId }, 'commerce-tests');
const db = getFirestore(app);
const at = new Date('2026-10-09T16:01:00Z');
const service = createCommerce(db, { now: () => at, voterKey: 'isolated-test-key' });
const admin = { uid: 'owner', token: { admin: true } };
let env;
const product = { name: '測試商品', price: 13, soldCount: 0, stockLimit: 100, stockUnlimited: false, isActive: true, deadline: '2026-10-11T00:00:00Z', pickupTime: '2026-10-12T00:00:00Z', pickupLocation: '測試取貨點' };
const request = (index = 0, overrides = {}) => ({ requestId: `request-${index}`, accessToken: randomBytes(32).toString('base64url'), productId: 'product', quantity: 1, customerName: '隔離測試', phone: `09123${String(index).padStart(5, '0')}`, note: '隔離資料', ...overrides });
const rejectsCode = (promise, code) => assert.rejects(promise, error => error.code === code);

before(async () => { env = await initializeTestEnvironment({ projectId, firestore: { rules: readFileSync('firestore.rules', 'utf8') } }); });
beforeEach(async () => { await env.clearFirestore(); await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true }); await db.doc('products/product').set(product); });
after(async () => { await env.cleanup(); await db.terminate(); await deleteApp(app); });

test('Rules reject anonymous and ordinary-user management and private reads', async () => {
  await db.doc('wishes/private').set({ title: '願望', phone: '0912345678', voters: ['0912345678'], isActive: true });
  await db.doc('orders/old').set({ orderId: 'old', phone: '0912345678' });
  await db.doc('publicOrders/old').set({ orderId: 'old', totalAmount: 13 });
  await db.doc('publicWishes/private').set({ title: '願望', votes: 1, isActive: true });
  for (const context of [env.unauthenticatedContext(), env.authenticatedContext('ordinary')]) {
    const client = context.firestore();
    for (const path of ['orders/old', 'publicOrders/old', 'wishes/private']) await assertFails(getDoc(doc(client, path)));
    await assertFails(getDocs(collection(client, 'orders')));
    await assertFails(updateDoc(doc(client, 'products/product'), { price: 0 }));
    await assertFails(setDoc(doc(client, 'orders/new'), { totalAmount: 0 }));
    await assertFails(setDoc(doc(client, 'adminUsers/ordinary'), { enabled: true }));
    await assertFails(setDoc(doc(client, 'wishlists/new'), { phone: '0912345678' }));
    await assertSucceeds(getDoc(doc(client, 'publicWishes/private')));
    await assertSucceeds(getDoc(doc(client, 'products/product')));
  }
});
test('Rules authorize claims and controlled UIDs without allowing raw order or stock writes', async () => {
  await db.doc('adminUsers/allowed').set({ enabled: true });
  for (const context of [env.authenticatedContext('owner', { admin: true }), env.authenticatedContext('allowed')]) {
    const client = context.firestore();
    await assertSucceeds(updateDoc(doc(client, 'products/product'), { price: 14 }));
    await assertFails(updateDoc(doc(client, 'products/product'), { soldCount: 10 }));
    await assertFails(setDoc(doc(client, 'orders/new'), { totalAmount: 1 }));
  }
});
test('service authorizes only privileged administrators', async () => {
  await rejectsCode(service.getAdmin(null), 'unauthenticated');
  await rejectsCode(service.getAdmin({ uid: 'ordinary', token: {} }), 'permission-denied');
  await service.getAdmin(admin);
  await db.doc('adminUsers/allowed').set({ enabled: true });
  await service.getAdmin({ uid: 'allowed', token: {} });
});
test('anonymous checkout ignores client price and atomically stores stock and summary', async () => {
  const input = request(1, { price: 0, totalAmount: 0, quantity: 2 });
  const result = await service.createOrder(input, { ip: 'test' });
  assert.equal(result.orderId, 'O202610100001');
  const order = (await db.doc(`orders/${result.orderId}`).get()).data();
  assert.equal(order.totalAmount, 26);
  assert.equal(order.price, 13);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 2);
  assert.equal((await db.doc(`publicOrders/${result.orderId}`).get()).data().totalAmount, 26);
  assert.equal((await service.getOrder({ ...result, accessToken: input.accessToken })).note, '隔離資料');
  await rejectsCode(service.getOrder({ ...result, accessToken: randomBytes(32).toString('base64url') }), 'permission-denied');
});
test('server rejects unavailable, expired, upcoming and insufficient-stock products', async () => {
  for (const patch of [{ isActive: false }, { deadline: at.toISOString() }, { saleStart: '2026-10-12' }, { saleEnd: '2026-10-09' }, { stockLimit: 1 }]) {
    await db.doc('products/product').set({ ...product, ...patch });
    await rejectsCode(service.createOrder(request(1, { quantity: 2 })), 'failed-precondition');
  }
  assert.equal((await db.collection('orders').get()).size, 0);
});
test('price changes require reconfirmation and ambiguous requests can be recovered securely', async () => {
  const input = request(1, { expectedPrice: 12 });
  await rejectsCode(service.createOrder(input), 'failed-precondition');
  input.expectedPrice = 13;
  const order = await service.createOrder(input);
  assert.deepEqual(await service.resolveOrderRequest({ requestId: input.requestId, accessToken: input.accessToken }), order);
  await rejectsCode(service.resolveOrderRequest({ requestId: input.requestId, accessToken: randomBytes(32).toString('base64url') }), 'permission-denied');
});
test('50 concurrent checkouts have unique IDs, exact stock and matching summaries', { timeout: 240000 }, async () => {
  const rows = await Promise.all(Array.from({ length: 50 }, (_, index) => service.createOrder(request(index), { ip: `concurrency-${index}` })));
  assert.equal(new Set(rows.map(row => row.orderId)).size, 50);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 50);
  assert.equal((await db.doc('orderCounters/20261010').get()).data().sequence, 50);
  assert.equal((await db.collection('orders').get()).size, 50);
  const summaries = await db.collection('publicOrders').get();
  assert.equal(summaries.size, 50);
  summaries.forEach(row => { assert.equal(row.data().totalAmount, 13); assert.equal(row.data().phone, undefined); });
});
test('simultaneous and timeout retries create one order and one reservation', { timeout: 120000 }, async () => {
  const input = request(1, { quantity: 3 });
  const results = await Promise.all(Array.from({ length: 10 }, () => service.createOrder(input)));
  assert.equal(new Set(results.map(row => row.orderId)).size, 1);
  assert.deepEqual(await service.createOrder(input), results[0]);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 3);
  assert.equal((await db.collection('orders').get()).size, 1);
  await rejectsCode(service.createOrder({ ...input, quantity: 4 }), 'already-exists');
});
test('stock contention never oversells', { timeout: 120000 }, async () => {
  await db.doc('products/product').update({ stockLimit: 3 });
  const rows = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => service.createOrder(request(index), { ip: `stock-${index}` })));
  assert.equal(rows.filter(row => row.status === 'fulfilled').length, 3);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 3);
  assert.equal((await db.collection('orders').get()).size, 3);
});
test('legacy IDs are preserved and sequence capacity is bounded', async () => {
  await db.doc('orders/O202610100041').set({ orderId: 'O202610100041', phone: '0912345678' });
  assert.equal((await service.createOrder(request(1))).orderId, 'O202610100042');
  await db.doc('orderCounters/20261010').update({ sequence: 9999 });
  await rejectsCode(service.createOrder(request(2)), 'resource-exhausted');
});
test('quantity edits, cancellations and repeated cancellation keep stock consistent', async () => {
  const { orderId } = await service.createOrder(request(1, { quantity: 3 }));
  await service.updateOrder({ orderId, expectedVersion: 1, patch: { quantity: 5 } }, admin);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 5);
  await service.updateOrder({ orderId, expectedVersion: 2, patch: { status: '已取消' } }, admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取消' } }, admin);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 0);
  assert.equal((await db.doc(`publicOrders/${orderId}`).get()).data().status, '已取消');
  await rejectsCode(service.updateOrder({ orderId, expectedVersion: 1, patch: { quantity: 8 } }, admin), 'aborted');
});
test('competing administrators cannot overwrite each other', async () => {
  const { orderId } = await service.createOrder(request(1));
  const rows = await Promise.allSettled(['可取貨', '已取消'].map(status => service.updateOrder({ orderId, expectedVersion: 1, patch: { status } }, admin)));
  assert.equal(rows.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(rows.find(row => row.status === 'rejected').reason.code, 'aborted');
});
test('legacy orders use revision zero, secure tokens and verified phone claims', async () => {
  await db.doc('orders/legacy').set({ orderId: 'stale-payload-id', productId: 'product', price: 13, quantity: 1, totalAmount: 13, phone: '0912345678', status: '已取消' });
  await rejectsCode(service.ordersByVerifiedPhone({ phone: '0912345678', verified: true }, null), 'failed-precondition');
  const verified = await service.ordersByVerifiedPhone({}, { token: { phone_number: '+886912345678', firebase: { sign_in_provider: 'phone' } } });
  assert.equal(verified[0].orderId, 'legacy');
  const access = await service.issueOrderAccess({ orderId: 'legacy' }, admin);
  assert.equal((await service.getOrder(access)).paymentStatus, '未記錄');
  assert.equal((await service.getOrder(access)).orderId, 'legacy');
  await service.updateOrder({ orderId: 'legacy', expectedVersion: 0, patch: { adminNote: '確認舊單' } }, admin);
  assert.equal((await db.doc('orders/legacy').get()).data().version, 1);
});
test('wish API preserves votes without exposing contact data and normalizes legacy voters', async () => {
  await db.doc('wishes/old-wish').set({ title: '舊願望', votes: 5, voters: ['0912-345-678'], phone: '0912345678', customerName: '私密', isActive: true });
  const list = await service.listWishes();
  assert.equal(list.items[0].votes, 5);
  for (const field of ['voters', 'phone', 'customerName']) assert.equal(list.items[0][field], undefined);
  assert.equal((await service.voteWish({ wishId: 'old-wish', phone: '0912345678' })).alreadyVoted, true);
  const results = await Promise.all(Array.from({ length: 5 }, () => service.voteWish({ wishId: 'old-wish', phone: '0987654321' })));
  assert.equal(results.filter(row => !row.alreadyVoted).length, 1);
  assert.equal((await db.doc('wishes/old-wish').get()).data().votes, 6);
  const projection = (await db.doc('publicWishes/old-wish').get()).data();
  assert.equal(projection.voters, undefined);
  assert.equal(projection.phone, undefined);
});
test('new wish and legacy wishlist preserve contact privately and retry safely', async () => {
  const data = { requestId: 'wish-request', title: '測試願望', customerName: '測試', phone: '0912345678', description: '說明' };
  await service.createWish(data);
  await service.createWish(data);
  assert.equal((await db.doc('wishes/wish-request').get()).data().votes, 1);
  assert.equal((await db.doc('publicWishes/wish-request').get()).data().customerName, undefined);
  assert.equal((await service.voteWish({ wishId: 'wish-request', phone: data.phone })).alreadyVoted, true);
  await service.createWishlist({ ...data, itemName: '簡易願望' });
  assert.equal((await db.doc('wishlists/wish-request').get()).data().status, '新願望');
});
test('payment status is independent of fulfillment and summaries can be repaired', async () => {
  const { orderId } = await service.createOrder(request(1));
  await service.updateOrder({ orderId, expectedVersion: 1, patch: { paymentStatus: '已收款', paymentMethod: '現金', paymentAt: at.toISOString() } }, admin);
  assert.equal((await db.doc(`orders/${orderId}`).get()).data().status, '已下單');
  assert.equal((await db.doc(`orders/${orderId}`).get()).data().paidAmount, 13);
  await rejectsCode(service.updateOrder({ orderId, expectedVersion: 2, patch: { quantity: 2 } }, admin), 'failed-precondition');
  await db.doc(`publicOrders/${orderId}`).delete();
  await service.reconcileOrder(orderId, admin);
  assert.equal((await db.doc(`publicOrders/${orderId}`).get()).data().paymentStatus, '已收款');
});
test('admin edits cannot oversell or make reservations negative', async () => {
  const { orderId } = await service.createOrder(request(1));
  await db.doc('products/product').update({ stockLimit: 1 });
  await rejectsCode(service.updateOrder({ orderId, expectedVersion: 1, patch: { quantity: 2 } }, admin), 'failed-precondition');
  await db.doc('products/product').update({ soldCount: 0 });
  await rejectsCode(service.updateOrder({ orderId, expectedVersion: 1, patch: { status: '已取消' } }, admin), 'failed-precondition');
  assert.equal((await db.doc(`orders/${orderId}`).get()).data().status, '已下單');
});
test('abuse limits reject new requests but permit idempotent retries', async () => {
  const original = request(0, { phone: '0912345678' });
  const first = await service.createOrder(original);
  for (let i = 1; i < 30; i++) await service.createOrder(request(i, { phone: original.phone }));
  await rejectsCode(service.createOrder(request(31, { phone: original.phone })), 'resource-exhausted');
  assert.deepEqual(await service.createOrder(original), first);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 30);
});
test('maintenance defaults closed, rejects new orders atomically and preserves completed recovery', async () => {
  const input = request(1);
  const result = await service.createOrder(input);
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: false });
  assert.deepEqual(await service.commerceStatus(), { acceptingOrders: false });
  await rejectsCode(service.createOrder(request(2)), 'unavailable');
  assert.deepEqual(await service.createOrder(input), result);
  assert.deepEqual(await service.resolveOrderRequest({ requestId: input.requestId, accessToken: input.accessToken }), result);
  await service.updateOrder({ ...result, expectedVersion: 1, patch: { status: '可取貨' } }, admin);
  assert.equal((await db.collection('orders').get()).size, 1);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 1);
  assert.equal((await db.doc('orderRequests/request-2').get()).exists, false);
  for (const setting of [null, { acceptingOrders: 'true' }, {}]) {
    if (setting === null) await db.doc('commerceRuntime/checkout').delete();
    else await db.doc('commerceRuntime/checkout').set(setting);
    await rejectsCode(service.createOrder(request(3)), 'unavailable');
  }
});
test('maintenance is rechecked transactionally, not only in the preflight read', async () => {
  const wrapped = new Proxy(db, { get(target, key) {
    if (key === 'runTransaction') return async (action, options) => {
      await target.doc('commerceRuntime/checkout').set({ acceptingOrders: false });
      return target.runTransaction(action, options);
    };
    const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } });
  await db.doc('orderCounters/20261010').set({ sequence: 0 });
  await rejectsCode(createCommerce(wrapped, { now: () => at }).createOrder(request(1)), 'unavailable');
  assert.equal((await db.collection('orders').get()).size, 0);
  assert.equal((await db.collection('publicOrders').get()).size, 0);
  assert.equal((await db.collection('orderAccess').get()).size, 0);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 0);
  assert.equal((await db.doc('orderCounters/20261010').get()).data().sequence, 0);
});
test('Rules protect all transactional collections, maintenance and payment fields in every client role', async () => {
  await db.doc('orders/private').set({ totalAmount: 13, paymentStatus: '未記錄' });
  const paths = ['adminUsers/owner', 'commerceRuntime/checkout', 'orderAccess/x', 'orderRequests/x', 'orderCounters/x', 'commerceRateLimits/x', 'wishVotes/x'];
  for (const context of [env.unauthenticatedContext(), env.authenticatedContext('ordinary'), env.authenticatedContext('owner', { admin: true })]) {
    const client = context.firestore();
    for (const path of paths) {
      await assertFails(getDoc(doc(client, path)));
      await assertFails(setDoc(doc(client, path), { acceptingOrders: true, enabled: true }));
    }
    await assertFails(updateDoc(doc(client, 'orders/private'), { totalAmount: 0, paymentStatus: '已收款' }));
    await assertFails(setDoc(doc(client, 'publicOrders/new'), { totalAmount: 0 }));
    await assertFails(updateDoc(doc(client, 'products/product'), { soldCount: 4 }));
  }
});
test('authorized CRUD stays available during maintenance and rejects invalid product inventory', async () => {
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: false });
  const client = env.authenticatedContext('owner', { admin: true }).firestore();
  await assertSucceeds(updateDoc(doc(client, 'products/product'), { name: '維護修改', isActive: false }));
  await assertSucceeds(setDoc(doc(client, 'announcements/new'), { content: '維護公告', isActive: true }));
  await assertSucceeds(setDoc(doc(client, 'wishes/new'), { title: '管理願望', isActive: true }));
  await assertFails(updateDoc(doc(client, 'products/product'), { price: '13' }));
  await assertFails(updateDoc(doc(client, 'products/product'), { stockLimit: -1 }));
  await db.doc('products/product').update({ soldCount: 5 });
  await assertFails(updateDoc(doc(client, 'products/product'), { stockLimit: 4 }));
  await assertSucceeds(updateDoc(doc(client, 'products/product'), { price: 14 }));
});
test('independent unqueued services still rely on transactions for uniqueness and inventory', { timeout: 120000 }, async () => {
  const independent = Array.from({ length: 5 }, () => createCommerce(db, { now: () => at, checkoutQueue: false }));
  const rows = await Promise.all(independent.map((instance, i) => instance.createOrder(request(i), { ip: `separate-${i}` })));
  assert.equal(new Set(rows.map(row => row.orderId)).size, 5);
  assert.equal((await db.doc('products/product').get()).data().soldCount, 5);
  assert.equal((await db.collection('orders').get()).size, 5);
});
test('trusted access rotation revokes the previous credential without exposing contact data', async () => {
  const input = request(1);
  const result = await service.createOrder(input);
  await rejectsCode(service.issueOrderAccess(result, { uid: 'ordinary', token: {} }), 'permission-denied');
  const renewed = await service.issueOrderAccess(result, admin);
  await rejectsCode(service.getOrder({ ...result, accessToken: input.accessToken }), 'permission-denied');
  const order = await service.getOrder(renewed);
  assert.equal(order.orderId, result.orderId);
  for (const key of ['phone', 'customerName', 'adminNote']) assert.equal(order[key], undefined);
  assert.equal((await db.collection('orders').get()).size, 1);
});
