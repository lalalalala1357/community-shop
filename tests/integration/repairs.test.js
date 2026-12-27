import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { createCommerce } from '../../functions/src/commerce.js';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8088') throw new Error('Only fixed local demo Emulator is allowed.');
const app = initializeApp({ projectId: 'demo-community-shop' }, 'repair-tests');
const db = getFirestore(app);
const admin = { uid: 'repair-owner', token: { admin: true } };
let env, at;
const service = createCommerce(db, { now: () => at, voterKey: 'demo-repair-key' });
const input = (index = 0, extra = {}) => ({ requestId: `repair-${index}`, accessToken: randomBytes(32).toString('base64url'), productId: 'repair-product', quantity: 2, customerName: 'Synthetic repair fixture', phone: '0912345678', ...extra });
const data = async path => (await db.doc(path).get()).data();
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code);
async function paidCancellation() {
  const { orderId } = await service.createOrder(input());
  await service.updateOrder({ orderId, expectedVersion: 1, patch: { status: '可取貨' } }, admin);
  await service.updateOrder({ orderId, expectedVersion: 2, operation: 'cashPickup', requestId: 'pay', cashTendered: 100, confirmCashReceived: true }, admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取消' } }, admin);
  return orderId;
}
const restock = orderId => ({ orderId, expectedVersion: 4, operation: 'restockReturn', requestId: 'return', reason: '完整退回並核對可販售', confirmReturnReceived: true, confirmResellable: true });
before(async () => { env = await initializeTestEnvironment({ projectId: 'demo-community-shop', firestore: { rules: readFileSync('firestore.rules', 'utf8') } }); });
beforeEach(async () => {
  at = new Date('2026-10-10T04:00:00Z');
  await env.clearFirestore();
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true });
  await db.doc('products/repair-product').set({ name: 'Repair fixture', price: 13.35, soldCount: 0, stockLimit: 100, isActive: true, createdAt: at });
});
after(async () => { await env.cleanup(); await db.terminate(); await deleteApp(app); });

test('refund never restocks delivered goods; confirmed physical return is atomic and idempotent', async () => {
  const orderId = await paidCancellation();
  assert.equal((await data('products/repair-product')).soldCount, 2);
  assert.equal((await data(`orders/${orderId}`)).stockDisposition, 'awaiting-return');
  await service.updateOrder({ orderId, expectedVersion: 4, operation: 'cashRefund', requestId: 'refund', confirmCashReturned: true }, admin);
  assert.equal((await data('products/repair-product')).soldCount, 2);
  const operation = { ...restock(orderId), expectedVersion: 5 };
  await service.updateOrder(operation, admin);
  assert.equal((await service.updateOrder(operation, admin)).alreadyProcessed, true);
  assert.equal((await data('products/repair-product')).soldCount, 0);
  assert.equal((await data(`orders/${orderId}`)).stockDisposition, 'restocked');
  assert.equal((await data(`orders/${orderId}`)).paymentStatus, '已退款');
  assert.equal((await db.collection('orderAudit').where('kind', '==', 'inventory-return').get()).size, 1);
  await rejects(service.updateOrder({ ...operation, requestId: 'another', expectedVersion: 6 }, admin), 'failed-precondition');
});
test('unconfirmed, unauthorized and competing physical returns cannot release stock twice', async () => {
  const orderId = await paidCancellation();
  await rejects(service.updateOrder({ ...restock(orderId), confirmResellable: false }, admin), 'failed-precondition');
  await rejects(service.updateOrder(restock(orderId), { uid: 'ordinary', token: {} }), 'permission-denied');
  await rejects(service.updateOrder({ orderId, expectedVersion: 4, patch: { quantity: 1 } }, admin), 'failed-precondition');
  await rejects(service.updateOrder({ orderId, expectedVersion: 4, patch: { status: '可取貨' } }, admin), 'failed-precondition');
  const results = await Promise.allSettled([
    service.updateOrder(restock(orderId), admin),
    service.updateOrder({ ...restock(orderId), requestId: 'other' }, { uid: 'second-owner', token: { admin: true } })
  ]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal((await data('products/repair-product')).soldCount, 0);
});
test('legacy handover evidence also prevents automatic stock release', async () => {
  const { orderId } = await service.createOrder(input());
  await db.doc(`orders/${orderId}`).update({ status: '已取貨', paymentStatus: '未記錄' });
  await rejects(service.updateOrder({ orderId, expectedVersion: 1, patch: { quantity: 1 } }, admin), 'failed-precondition');
  await service.updateOrder({ orderId, expectedVersion: 1, patch: { status: '已取消' } }, admin);
  assert.equal((await data('products/repair-product')).soldCount, 2);
});
test('Rules enforce image limits and preserve unchanged legacy galleries', async () => {
  const client = env.authenticatedContext(admin.uid, { admin: true }).firestore();
  const image = 'data:image/jpeg;base64,AAAA';
  await assertSucceeds(setDoc(doc(client, 'productImages/new'), { imageUrls: [image] }));
  await assertFails(setDoc(doc(client, 'productImages/too-many'), { imageUrls: Array(5).fill(image) }));
  await assertFails(setDoc(doc(client, 'productImages/too-big'), { imageUrls: ['data:image/jpeg;base64,' + 'A'.repeat(180000)] }));
  await assertFails(setDoc(doc(client, 'productImages/svg'), { imageUrls: ['data:image/svg+xml;base64,AAAA'] }));
  await db.doc('productImages/legacy').set({ imageUrls: Array(5).fill(image) });
  await assertSucceeds(updateDoc(doc(client, 'productImages/legacy'), { updatedAt: at }));
  await assertFails(deleteDoc(doc(client, 'products/repair-product')));
  await assertFails(deleteDoc(doc(client, 'productImages/legacy')));
});
test('new orders use a schema version, exact cents and reject archived products', async () => {
  const { orderId } = await service.createOrder(input());
  assert.equal((await data(`orders/${orderId}`)).schemaVersion, 2);
  assert.equal((await data(`orders/${orderId}`)).totalAmount, 26.7);
  await db.doc('products/repair-product').update({ archivedAt: at });
  await rejects(service.createOrder(input(1)), 'failed-precondition');
  await db.doc('products/repair-product').update({ archivedAt: null, price: 1.001 });
  await rejects(service.createOrder(input(2)), 'failed-precondition');
});
test('rate-limit documents are reused when their time window rolls over', async () => {
  await service.createOrder(input());
  const initial = await db.collection('commerceRateLimits').get();
  at = new Date(at.getTime() + 3600001);
  await service.createOrder(input(1));
  const after = await db.collection('commerceRateLimits').get();
  assert.equal(after.size, initial.size);
  after.docs.forEach(row => assert.equal(row.data().count, 1));
});
test('daily cash report queries selected dates and backlog while counting unknown legacy payments', async () => {
  const batch = db.batch();
  for (let i = 0; i < 80; i++) batch.set(db.doc(`orders/history-${i}`), { createdAt: new Date('2020-01-01'), status: '已取貨', totalAmount: 999, paymentStatus: '已收款', paidAmount: 999, paymentAt: new Date('2020-01-01'), paymentMethod: '現金' });
  batch.set(db.doc('orders/unknown'), { status: '已取貨', totalAmount: 50 });
  await batch.commit();
  const { orderId } = await service.createOrder(input());
  // The service clock is synthetic; serverTimestamp follows the Emulator wall clock.
  await db.doc(`orders/${orderId}`).update({ createdAt: at });
  const guarded = new Proxy(db, { get(target, key) {
    if (key === 'runTransaction') return (action, options) => target.runTransaction(tx => action(new Proxy(tx, { get(transaction, method) {
      if (method === 'get') return argument => { assert.notEqual(argument.constructor.name, 'CollectionReference', 'report must not read an entire collection'); return transaction.get(argument); };
      const value = transaction[method]; return typeof value === 'function' ? value.bind(transaction) : value;
    } })), options);
    const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } });
  const report = await createCommerce(guarded, { now: () => at }).cashReport(admin);
  assert.equal(report.todayOrderAmount, 26.7); assert.equal(report.unpaidAmount, 26.7);
  assert.equal(report.todayCollected, 0); assert.equal(report.unrecordedCount, 1);
  assert.equal(report.dataGaps, 0); assert.equal(report.integrityScope, 'today-and-outstanding');
  assert.ok(orderId);
});
test('wish pagination keeps global vote order, legacy rows, filters and private fields safe', async () => {
  const batch = db.batch();
  for (let i = 0; i < 25; i++) batch.set(db.doc(`wishes/wish-${String(i).padStart(2, '0')}`), { title: `Wish ${i}`, votes: i, isActive: true, isAccepted: i % 2 === 0, phone: '0912345678', createdAt: at });
  batch.set(db.doc('wishes/legacy-undated'), { title: 'Legacy', isActive: true });
  await batch.commit();
  let cursor = null; const items = [];
  do { const page = await service.listWishes({ cursor, pageSize: 7 }); items.push(...page.items); cursor = page.cursor; } while (cursor);
  assert.equal(new Set(items.map(row => row.id)).size, 26);
  assert.equal(items[0].votes, 24); assert.equal(items.at(-1).id, 'legacy-undated');
  items.forEach(row => assert.equal(row.phone, undefined));
  const accepted = await service.listWishes({ sort: 'accepted', pageSize: 7 });
  assert.equal(accepted.items.length, 7); accepted.items.forEach(row => assert.equal(row.isAccepted, true));
});
test('concurrent equivalent wishes create one title and one initial vote', async () => {
  const payload = { title: 'ＡＢＣ', customerName: 'Synthetic fixture', phone: '0912345678' };
  const rows = await Promise.allSettled([
    service.createWish({ ...payload, requestId: 'wish-a' }), service.createWish({ ...payload, title: 'abc', requestId: 'wish-b' })
  ]);
  assert.equal(rows.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal((await db.collection('wishes').get()).size, 1);
  assert.equal((await db.collection('wishVotes').get()).size, 1);
});
