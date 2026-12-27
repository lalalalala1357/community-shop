import test from 'node:test';
import assert from 'node:assert/strict';
import { cashChange, moneyCents, paymentLabel, paymentMethodLabel, cashStatistics, dayKey } from '../../functions/src/payment-core.js';

test('cash change uses cents and does not count tendered cash as revenue', () => {
  assert.deepEqual(cashChange(200, 500), { due: 200, received: 500, sufficient: true, change: 300, shortfall: 0 });
  assert.equal(cashChange(13.35, 20).change, 6.65);
  assert.equal(cashChange(200, 199).sufficient, false);
  assert.equal(cashChange(200, 199).shortfall, 1);
  assert.equal(cashChange(0, 0).sufficient, true);
});
test('cash rejects invalid amounts and excess precision', () => {
  for (const value of [-1, NaN, Infinity, '500', undefined, 1.001, 1e20]) assert.throws(() => moneyCents(value));
});
test('customer labels preserve the stored legacy enum and unknown payments', () => {
  assert.equal(paymentLabel({ paymentStatus: '未收款' }), '未付款');
  assert.equal(paymentLabel({ paymentStatus: '已收款' }), '已付款');
  assert.equal(paymentLabel({ paymentStatus: '需退款' }), '待退款');
  assert.equal(paymentLabel({}), '未記錄');
  assert.equal(paymentMethodLabel({ paymentMethod: '現金', paymentStatus: '未收款' }), '到店付現');
  assert.equal(paymentMethodLabel({}), '未記錄');
});
test('cash statistics use Taiwan payment/refund dates and retain gross receipts after refunds', () => {
  const at = '2026-10-09T16:05:00Z';
  const order = { orderId: 'order', createdAt: '2026-10-08T00:00:00Z', totalAmount: 200, status: '已取消', paymentStatus: '已退款', paidAmount: 200, paymentMethod: '現金', paymentAt: at, paymentAuditId: 'payment', refundAmount: 200, refundMethod: '現金', refundAt: at, refundAuditId: 'refund' };
  const events = [{ orderId: 'order', kind: 'payment', amount: 200, method: '現金', eventAt: at }, { orderId: 'order', kind: 'refund', amount: 200, method: '現金', eventAt: at }];
  assert.equal(dayKey(at), '20261010');
  const stats = cashStatistics([order], events, '20261010');
  assert.equal(stats.todayCollected, 200);
  assert.equal(stats.todayRefunded, 200);
  assert.equal(stats.todayNetCash, 0);
  assert.equal(stats.todayOrderAmount, 0);
  assert.equal(stats.dataGaps, 0);
});
test('unknown legacy payments are not silently counted as paid or unpaid', () => {
  const stats = cashStatistics([{ orderId: 'old', status: '可取貨', totalAmount: 200 }, { orderId: 'pending', status: '未取貨', totalAmount: 100, paymentStatus: '未收款' }, { orderId: 'cancel', status: '已取消', paymentStatus: '未收款', totalAmount: 300 }], [], '20261010');
  assert.equal(stats.unrecordedCount, 1);
  assert.equal(stats.unpaidAmount, 100);
  assert.equal(stats.todayCollected, 0);
});
