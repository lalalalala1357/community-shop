import { assertWritable } from './maintenance-lock.js';
import { storeOf } from './authorization.js';
import { preparePhysicalStock } from './stock-ledger.js';
import { prepareCashShift } from './cash-shifts.js';
import { cartTotal } from './retail-core.js';
import { readCashReport } from './cash-report.js';
import { FieldValue } from 'firebase-admin/firestore';
import { fail, hash, documentId, revision, publicOrder, asDate, text } from './domain.js';
import { moneyCents, cashChange, cashStatistics, dayKey } from './payment-core.js';

export function orderAmount(order) {
  if (order.orderKind === 'cart') return cartTotal(order);
  const price = Number(order.price), count = Number(order.quantity);
  if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(count) || count < 1 || count > 999) fail('failed-precondition', '訂單金額或數量需要先核對');
  const calculated = Math.round(price * count * 100) / 100;
  try {
    if (moneyCents(calculated) !== moneyCents(order.totalAmount)) fail('failed-precondition', '訂單金額不一致，請先重新核對訂單');
  } catch (error) { if (error.code) throw error; fail('failed-precondition', '訂單金額不正確'); }
  return calculated;
}

// Shared by the existing manual editor, so it cannot bypass the cash workflow.
export function paymentChanges(old, next, patch, auth, at) {
  const before = old.paymentStatus || '未記錄';
  const after = next.paymentStatus || '未記錄';
  const hasReceipt = ['已收款', '需退款', '已退款'].includes(before) || Boolean(old.paymentAuditId);
  if (before === '未收款' && old.paymentMethod === '現金' && next.paymentMethod !== '現金') fail('failed-precondition', '到店付現訂單應保留現金付款方式');
  if (hasReceipt) {
    if (Number(next.quantity) !== Number(old.quantity)) fail('failed-precondition', '已收款訂單不可直接改變數量，請先依店家核准的退款流程處理');
    if ('paymentMethod' in patch && patch.paymentMethod !== (old.paymentMethod || '')) fail('failed-precondition', '原始付款方式不可覆寫');
    const missingTime = !patch.paymentAt && (!old.paymentAt || !Number.isFinite(asDate(old.paymentAt).getTime()));
    if ('paymentAt' in patch && !missingTime && asDate(patch.paymentAt).getTime() !== asDate(old.paymentAt).getTime()) fail('failed-precondition', '原始付款時間不可覆寫');
    delete patch.paymentAt; delete patch.paymentMethod;
    if (after !== before && !(before === '已收款' && after === '需退款' && next.status === '已取消')) fail('failed-precondition', '付款紀錄不可清除或直接宣告已退款');
    if (old.status === '已取消' && next.status !== '已取消') fail('failed-precondition', '已收款的取消訂單不可直接重新開啟');
    if (old.status === '已取貨' && !['已取貨', '已取消'].includes(next.status)) fail('failed-precondition', '已完成取貨的付款訂單不可直接重開');
  }
  if (next.status === '已取消' && before === '已收款') {
    patch.paymentStatus = next.paymentStatus = '需退款';
  }
  if (before !== '已退款' && after === '已退款') fail('failed-precondition', '請使用已實際退還現金的退款確認流程');
  if (!hasReceipt && after === '需退款') fail('failed-precondition', '未記錄收款的訂單不可標記待退款');
  let event = null;
  if (!hasReceipt && next.paymentStatus === '已收款') {
    if (old.status === '已取消' || next.status === '已取消') fail('failed-precondition', '已取消訂單不可直接收款');
    if (!next.paymentMethod || !next.paymentAt || !Number.isFinite(asDate(next.paymentAt).getTime())) fail('invalid-argument', '收款需記錄實際付款方式與時間');
    if (before === '未收款' && old.paymentMethod === '現金' && next.paymentMethod !== '現金') fail('failed-precondition', '到店付現訂單應記錄現金收款');
    if (asDate(next.paymentAt).getTime() > at.getTime() + 300000) fail('invalid-argument', '付款時間不可在未來');
    const amount = orderAmount(next);
    Object.assign(patch, { paidAmount: amount, paymentBy: auth.uid });
    Object.assign(next, { paidAmount: amount, paymentBy: auth.uid });
    event = { kind: 'payment', amount, method: next.paymentMethod, eventAt: next.paymentAt };
  }
  if (next.status === '已取貨' && old.status !== '已取貨') {
    if (next.paymentStatus !== '已收款') fail('failed-precondition', '未確認全額收款，不可完成取貨');
    Object.assign(patch, { pickupAt: at, pickupBy: auth.uid });
    Object.assign(next, { pickupAt: at, pickupBy: auth.uid });
  }
  return event;
}

export function createCashPayments(db, { authorize, now }) {
  async function operate(data, auth) {
    await authorize(auth);
    const orderId = documentId(data?.orderId), requestId = documentId(data?.requestId);
    if (!Number.isSafeInteger(data.expectedVersion) || data.expectedVersion < 0) fail('invalid-argument', '請重新載入最新訂單');
    if (!['cashPickup', 'cashRefund'].includes(data.operation) || data.patch !== undefined || data.refundAmount !== undefined) fail('invalid-argument', '收款或退款操作格式不正確');
    const refund = data.operation === 'cashRefund';
    if (refund ? data.confirmCashReturned !== true : data.confirmCashReceived !== true) fail('failed-precondition', '請先確認現金已實際收取或退還');
    if (!refund) { try { moneyCents(data.cashTendered); } catch { fail('invalid-argument', '請輸入實際收到的現金'); } }
    const fingerprint = hash(JSON.stringify({ orderId, operation: data.operation, cashTendered: refund ? null : data.cashTendered }));
    const eventRef = db.doc(`orderAudit/cash-${hash(`${orderId}:${requestId}`)}`);
    const ref = db.doc(`orders/${orderId}`);
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const [snapshot, previous] = await tx.getAll(ref, eventRef);
      if (previous.exists) {
        const event = previous.data();
        if (event.fingerprint !== fingerprint || event.adminUid !== auth.uid) fail('already-exists', '此操作識別碼已使用，請重新核對訂單');
        return { orderId, version: event.toVersion, alreadyProcessed: true, amount: event.amount, changeAmount: event.changeAmount || 0 };
      }
      if (!snapshot.exists) fail('not-found', '找不到訂單');
      const old = snapshot.data();
      await authorize(auth, refund ? 'cash.refund' : 'cash.collect', storeOf(old));
      if (old.orderKind === 'cart') fail('failed-precondition', '多商品收退款請使用營運工作台');
      if (revision(old) !== data.expectedVersion) fail('aborted', '訂單已由其他店員修改，請重新載入後核對');
      const at = now();
      let patch, amount, change = 0;
      if (refund) {
        if (old.status !== '已取消' || old.paymentStatus !== '需退款') fail('failed-precondition', '此訂單不是待退款的已取消訂單');
        if (old.refundAuditId || old.refundAt || old.refundAmount > 0) fail('failed-precondition', '此訂單已有退款紀錄，請先核對，勿重複退還現金');
        try { moneyCents(old.paidAmount); } catch { fail('failed-precondition', '原收款金額未記錄，請先核對原始紀錄'); }
        amount = old.paidAmount;
        patch = { paymentStatus: '已退款', refundMethod: '現金', refundAmount: amount, refundAt: at, refundBy: auth.uid, refundAuditId: eventRef.id };
      } else {
        if (old.status !== '可取貨') fail('failed-precondition', '只有可取貨訂單才能收款並交貨，已取消或已取貨訂單不可重複收款');
        if (!['未收款', '未記錄'].includes(old.paymentStatus || '未記錄') || old.paymentAuditId || old.paymentAt || old.paidAmount > 0) fail('failed-precondition', '此訂單已有收款紀錄，請勿重複收款');
        amount = orderAmount(old);
        const cash = cashChange(amount, data.cashTendered);
        if (!cash.sufficient) fail('failed-precondition', '現金不足，不能確認全額收款');
        change = cash.change;
        patch = { paymentStatus: '已收款', paymentMethod: '現金', paidAmount: amount, paymentAt: at, paymentBy: auth.uid, cashReceived: cash.received, changeAmount: change, paymentAuditId: eventRef.id, status: '已取貨', pickupAt: at, pickupBy: auth.uid };
      }
      const physical = !refund ? await preparePhysicalStock(tx, db, storeOf(old), [{ productId: old.productId, quantity: old.quantity }], -1, eventRef.id, auth.uid) : () => {};
      const cashShift = await prepareCashShift(tx, db, storeOf(old), auth.uid, moneyCents(amount), refund ? 'refund' : 'payment');
      const version = revision(old) + 1;
      Object.assign(patch, { version, updatedAt: FieldValue.serverTimestamp() });
      physical(); cashShift.apply();
      tx.update(ref, patch);
      tx.set(db.doc(`publicOrders/${orderId}`), publicOrder({ ...old, ...patch, orderId }));
      tx.create(eventRef, { storeId: storeOf(old), shiftId: cashShift.shiftId, orderId, adminUid: auth.uid, fromVersion: revision(old), toVersion: version, fromStatus: old.status, toStatus: patch.status || old.status, fromPaymentStatus: old.paymentStatus || '未記錄', toPaymentStatus: patch.paymentStatus, stockReservationDelta: 0, changedFields: Object.keys(patch), kind: refund ? 'refund' : 'payment', operation: data.operation, amount, method: '現金', eventAt: at, ...(refund ? {} : { cashReceived: data.cashTendered, changeAmount: change }), fingerprint, reason: text(data.reason || '', '收退款原因', 1000), createdAt: FieldValue.serverTimestamp() });
      return { orderId, version, alreadyProcessed: false, amount, changeAmount: change };
    });
  }
  async function report(auth, storeId = 'main') {
    await authorize(auth, 'reports.read', storeId);
    const today = dayKey(now());
    return db.runTransaction(async tx => {
      return readCashReport(tx, db, today, cashStatistics, storeId);
    }, { readOnly: true });
  }
  return { operate, report };
}
