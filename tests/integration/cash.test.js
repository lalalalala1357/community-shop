import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { createCommerce } from '../../functions/src/commerce.js';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8088') throw new Error('Only fixed demo Emulator is allowed.');
const projectId = 'demo-community-shop';
const app = initializeApp({ projectId }, 'cash-tests');
const db = getFirestore(app);
const at = new Date('2026-10-09T16:05:00Z');
const service = createCommerce(db, { now: () => at });
const admin = { uid: 'cash-owner', token: { admin: true } };
let env;
const input = () => ({ requestId: 'cash-order', accessToken: randomBytes(32).toString('base64url'), productId: 'cash-product', quantity: 2, customerName: 'Synthetic cash fixture', phone: '0900000001' });
const rejectCode = (promise, code) => assert.rejects(promise, error => error.code === code);
async function ready() {
  const request = input();
  const { orderId } = await service.createOrder(request);
  await service.updateOrder({ orderId, expectedVersion: 1, patch: { status: '可取貨' } }, admin);
  return { orderId, request };
}
const pay = (orderId, overrides = {}) => ({ orderId, expectedVersion: 2, operation: 'cashPickup', requestId: 'payment-action', cashTendered: 500, confirmCashReceived: true, ...overrides });
const refund = (orderId, overrides = {}) => ({ orderId, expectedVersion: 4, operation: 'cashRefund', requestId: 'refund-action', confirmCashReturned: true, ...overrides });
const get = async orderId => (await db.doc(`orders/${orderId}`).get()).data();
const events = async kind => (await db.collection('orderAudit').where('kind', '==', kind).get()).docs.map(row => row.data());
before(async () => { env = await initializeTestEnvironment({ projectId, firestore: { rules: readFileSync('firestore.rules', 'utf8') } }); });
beforeEach(async () => {
  await env.clearFirestore();
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true });
  await db.doc('products/cash-product').set({ name: 'Cash fixture', price: 100, soldCount: 0, stockLimit: 100, isActive: true });
});
after(async () => { await env.cleanup(); await db.terminate(); await deleteApp(app); });

test('new preorders default to unpaid cash without recording a receipt', async () => {
  const request = input();
  const { orderId } = await service.createOrder({ ...request, paymentStatus: '已收款', paidAmount: 999, paymentMethod: 'online' });
  const order = await get(orderId);
  assert.equal(order.paymentStatus, '未收款');
  assert.equal(order.paymentMethod, '現金');
  assert.equal(order.paidAmount, undefined);
  assert.equal(order.paymentAt, undefined);
  assert.equal((await events('payment')).length, 0);
  await rejectCode(service.updateOrder({ orderId, expectedVersion: 1, patch: { paymentMethod: 'online' } }, admin), 'failed-precondition');
});
test('cash pickup atomically records due amount, change, operator, fulfillment and safe summary', async () => {
  const { orderId, request } = await ready();
  const result = await service.updateOrder(pay(orderId, { totalAmount: 1, paidAmount: 1 }), admin);
  assert.equal(result.amount, 200);
  assert.equal(result.changeAmount, 300);
  const order = await get(orderId);
  assert.equal(order.status, '已取貨');
  assert.equal(order.paymentStatus, '已收款');
  assert.equal(order.paidAmount, 200);
  assert.equal(order.cashReceived, 500);
  assert.equal(order.changeAmount, 300);
  assert.equal(order.paymentMethod, '現金');
  assert.equal(order.paymentBy, admin.uid);
  assert.equal(order.pickupBy, admin.uid);
  assert.equal(order.paymentAt.toDate().toISOString(), at.toISOString());
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 2);
  const summary = (await db.doc(`publicOrders/${orderId}`).get()).data();
  const customer = await service.getOrder({ orderId, accessToken: request.accessToken });
  assert.equal(summary.paidAmount, 200);
  assert.equal(customer.paymentStatus, order.paymentStatus);
  assert.equal(customer.status, order.status);
  for (const key of ['phone', 'customerName', 'paymentBy', 'pickupBy', 'cashReceived', 'changeAmount']) assert.equal(customer[key], undefined);
  assert.equal((await events('payment'))[0].amount, 200);
});
test('insufficient or unconfirmed cash leaves all payment and pickup data unchanged', async () => {
  const { orderId } = await ready();
  for (const patch of [{ cashTendered: 199 }, { confirmCashReceived: false }, { cashTendered: -1 }, { cashTendered: '500' }]) {
    await assert.rejects(service.updateOrder(pay(orderId, patch), admin));
    const order = await get(orderId);
    assert.equal(order.version, 2);
    assert.equal(order.status, '可取貨');
    assert.equal(order.paymentStatus, '未收款');
    assert.equal(order.paidAmount, undefined);
    assert.equal((await db.doc(`publicOrders/${orderId}`).get()).data().status, '可取貨');
  }
  assert.equal((await events('payment')).length, 0);
});
test('cash receipt cannot complete an inconsistent stored amount', async () => {
  const { orderId } = await ready();
  await db.doc(`orders/${orderId}`).update({ totalAmount: 1 });
  await rejectCode(service.updateOrder(pay(orderId), admin), 'failed-precondition');
  assert.equal((await get(orderId)).paymentStatus, '未收款');
  assert.equal((await events('payment')).length, 0);
});
test('repeated confirmations reuse one receipt and preserve one inventory reservation', { timeout: 120000 }, async () => {
  const { orderId } = await ready();
  const rows = await Promise.all(Array.from({ length: 5 }, () => service.updateOrder(pay(orderId), admin)));
  assert.equal(rows.filter(row => !row.alreadyProcessed).length, 1);
  assert.equal((await events('payment')).length, 1);
  assert.equal((await get(orderId)).version, 3);
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 2);
  await rejectCode(service.updateOrder(pay(orderId, { cashTendered: 1000 }), admin), 'already-exists');
});
test('two administrators cannot record separate receipts for the same version', { timeout: 120000 }, async () => {
  const { orderId } = await ready();
  const rows = await Promise.allSettled([service.updateOrder(pay(orderId), admin), service.updateOrder(pay(orderId, { requestId: 'other-action' }), { uid: 'second', token: { admin: true } })]);
  assert.equal(rows.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(rows.find(row => row.status === 'rejected').reason.code, 'aborted');
  assert.equal((await events('payment')).length, 1);
});
test('stale versions, cancelled and completed orders cannot receive another payment', async () => {
  const { orderId } = await ready();
  await rejectCode(service.updateOrder(pay(orderId, { expectedVersion: 1 }), admin), 'aborted');
  await service.updateOrder({ orderId, expectedVersion: 2, patch: { status: '已取消' } }, admin);
  await rejectCode(service.updateOrder(pay(orderId, { expectedVersion: 3 }), admin), 'failed-precondition');
  await rejectCode(service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '可取貨', paymentStatus: '已收款', paymentMethod: '現金', paymentAt: at.toISOString() } }, admin), 'failed-precondition');
  assert.equal((await events('payment')).length, 0);
  await db.doc(`orders/${orderId}`).update({ status: '已取貨' });
  await rejectCode(service.updateOrder(pay(orderId, { expectedVersion: 3 }), admin), 'failed-precondition');
});
test('the independent fulfillment editor also rejects unpaid pickup', async () => {
  const { orderId } = await ready();
  await rejectCode(service.updateOrder({ orderId, expectedVersion: 2, patch: { status: '已取貨' } }, admin), 'failed-precondition');
  assert.equal((await get(orderId)).status, '可取貨');
  await service.updateOrder({ orderId, expectedVersion: 2, patch: { paymentStatus: '已收款', paymentMethod: '現金', paymentAt: at.toISOString() } }, admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取貨' } }, admin);
  assert.equal((await get(orderId)).status, '已取貨');
  assert.equal((await events('payment')).length, 1);
});
test('unpaid cancellation restores stock but creates no refund', async () => {
  const { orderId } = await ready();
  await service.updateOrder({ orderId, expectedVersion: 2, patch: { status: '已取消' } }, admin);
  const order = await get(orderId);
  assert.equal(order.paymentStatus, '未收款');
  assert.equal(order.refundAmount, undefined);
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 0);
  assert.equal((await events('refund')).length, 0);
});
test('paid cancellation always requires refund without erasing the original receipt', async () => {
  const { orderId } = await ready();
  await service.updateOrder(pay(orderId), admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取消', paymentStatus: '已收款' } }, admin);
  const order = await get(orderId);
  assert.equal(order.paymentStatus, '需退款');
  assert.equal(order.paidAmount, 200);
  assert.equal(order.paymentBy, admin.uid);
  assert.equal(order.refundAt, undefined);
  assert.equal((await events('refund')).length, 0);
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 2);
});
test('refund requires actual-cash confirmation and cannot be forged by the general editor', async () => {
  const { orderId } = await ready();
  await service.updateOrder(pay(orderId), admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取消' } }, admin);
  await rejectCode(service.updateOrder({ orderId, expectedVersion: 4, patch: { paymentStatus: '已退款' } }, admin), 'failed-precondition');
  await rejectCode(service.updateOrder(refund(orderId, { confirmCashReturned: false }), admin), 'failed-precondition');
  await rejectCode(service.updateOrder(refund(orderId, { refundAmount: 999 }), admin), 'invalid-argument');
  assert.equal((await events('refund')).length, 0);
  await service.updateOrder(refund(orderId), admin);
  await service.updateOrder(refund(orderId), admin);
  const order = await get(orderId);
  assert.equal(order.paymentStatus, '已退款');
  assert.equal(order.refundAmount, 200);
  assert.equal(order.refundBy, admin.uid);
  assert.equal(order.paidAmount, 200);
  assert.equal((await events('refund')).length, 1);
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 2);
});
test('unauthorized users cannot collect, refund or read the cash report', async () => {
  const { orderId } = await ready();
  for (const auth of [null, { uid: 'ordinary', token: {} }]) {
    await assert.rejects(service.updateOrder(pay(orderId), auth));
    await assert.rejects(service.updateOrder(refund(orderId), auth));
    await assert.rejects(service.cashReport(auth));
  }
  assert.equal((await events('payment')).length, 0);
});
test('cash report retains today receipts after cancellation and deducts refunds separately', async () => {
  const { orderId } = await ready();
  await db.doc(`orders/${orderId}`).update({ createdAt: new Date('2026-10-08T00:00:00Z') });
  await service.updateOrder(pay(orderId), admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取消' } }, admin);
  let stats = await service.cashReport(admin);
  assert.equal(stats.todayOrderAmount, 0);
  assert.equal(stats.todayCollected, 200);
  assert.equal(stats.pendingRefundAmount, 200);
  assert.equal(stats.todayRefunded, 0);
  await service.updateOrder(refund(orderId), admin);
  stats = await service.cashReport(admin);
  assert.equal(stats.todayCollected, 200);
  assert.equal(stats.todayRefunded, 200);
  assert.equal(stats.todayNetCash, 0);
  assert.equal(stats.pendingRefundAmount, 0);
  assert.equal(stats.dataGaps, 0);
});
test('legacy unrecorded orders stay unknown until an explicit verified cash operation', async () => {
  await db.doc('orders/legacy-cash').set({ price: 100, quantity: 2, totalAmount: 200, status: '可取貨', productId: 'cash-product' });
  const access = await service.issueOrderAccess({ orderId: 'legacy-cash' }, admin);
  assert.equal((await service.getOrder(access)).paymentStatus, '未記錄');
  assert.equal((await service.cashReport(admin)).unrecordedCount, 1);
  await service.updateOrder(pay('legacy-cash', { expectedVersion: 0 }), admin);
  assert.equal((await service.getOrder(access)).paymentStatus, '已收款');
});
test('receipt fields and paid quantities cannot be rewritten after payment', async () => {
  const { orderId } = await ready();
  await service.updateOrder(pay(orderId), admin);
  for (const patch of [{ paymentStatus: '未收款' }, { paidAmount: 1 }, { quantity: 3 }, { paymentAt: '2026-10-01T00:00:00Z' }, { paymentMethod: 'other' }]) await assert.rejects(service.updateOrder({ orderId, expectedVersion: 3, patch }, admin));
  assert.equal((await get(orderId)).paidAmount, 200);
  assert.equal((await events('payment')).length, 1);
});
test('concurrent administrators and repeated refund requests create only one actual refund', { timeout: 120000 }, async () => {
  const { orderId } = await ready();
  await service.updateOrder(pay(orderId), admin);
  await service.updateOrder({ orderId, expectedVersion: 3, patch: { status: '已取消' } }, admin);
  const rows = await Promise.allSettled([service.updateOrder(refund(orderId), admin), service.updateOrder(refund(orderId, { requestId: 'second-refund' }), { uid: 'second', token: { admin: true } })]);
  assert.equal(rows.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(rows.find(row => row.status === 'rejected').reason.code, 'aborted');
  assert.equal((await events('refund')).length, 1);
  assert.equal((await get(orderId)).paidAmount, 200);
});
test('legacy evidence blocks ambiguous duplicate cash collection and refunds', async () => {
  const { orderId } = await ready();
  await db.doc(`orders/${orderId}`).update({ paymentStatus: '未記錄', paymentAt: at });
  await rejectCode(service.updateOrder(pay(orderId), admin), 'failed-precondition');
  await db.doc(`orders/${orderId}`).update({ status: '已取消', paymentStatus: '需退款' });
  await rejectCode(service.updateOrder(refund(orderId, { expectedVersion: 2 }), admin), 'failed-precondition');
  await db.doc(`orders/${orderId}`).update({ paidAmount: 200, refundAt: at });
  await rejectCode(service.updateOrder(refund(orderId, { expectedVersion: 2 }), admin), 'failed-precondition');
  assert.equal((await events('payment')).length, 0); assert.equal((await events('refund')).length, 0);
});
test('a failed summary write rolls back receipt, fulfillment and audit together', async () => {
  const { orderId } = await ready();
  const failingDb = new Proxy(db, { get(target, key) {
    if (key === 'runTransaction') return callback => target.runTransaction(tx => callback(new Proxy(tx, { get(transaction, method) {
      if (method === 'set') return (ref, ...args) => { if (ref.path.startsWith('publicOrders/')) throw new Error('Synthetic summary failure'); return transaction.set(ref, ...args); };
      const value = transaction[method]; return typeof value === 'function' ? value.bind(transaction) : value;
    } })));
    const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } });
  const failure = createCommerce(failingDb, { now: () => at });
  await assert.rejects(failure.updateOrder(pay(orderId), admin), /Synthetic summary failure/);
  assert.equal((await get(orderId)).status, '可取貨'); assert.equal((await get(orderId)).paymentStatus, '未收款'); assert.equal((await get(orderId)).version, 2);
  assert.equal((await db.doc(`publicOrders/${orderId}`).get()).data().status, '可取貨');
  assert.equal((await events('payment')).length, 0);
});
