import { assertWritable } from './maintenance-lock.js';
import { storeOf } from './authorization.js';
import { preparePhysicalStock } from './stock-ledger.js';
import { FieldValue } from 'firebase-admin/firestore';
import { documentId, fail, hash, publicOrder, revision, text } from './domain.js';

// A cancellation after handover is a financial reversal, not evidence of returned goods.
export function stockCommitment(order) {
  return order.status !== '已取消' || order.stockDisposition === 'awaiting-return' ? Number(order.quantity || 0) : 0;
}
export function cancellationDisposition(old, next) {
  const delivered = old.status === '已取貨' || old.pickupAt || old.pickupBy || old.stockDisposition;
  if (delivered && next.status !== old.status && !['已取貨', '已取消'].includes(next.status)) fail('failed-precondition', '已交付訂單不可改回待交付狀態');
  if (delivered && Number(next.quantity) !== Number(old.quantity)) fail('failed-precondition', '已交付商品不可直接修改數量，請使用退貨流程');
  if (delivered && old.status === '已取消' && next.status !== '已取消') fail('failed-precondition', '已交付後取消的訂單不可重新開啟');
  if (old.stockDisposition === 'awaiting-return' &&
      (next.status !== '已取消' || Number(next.quantity) !== Number(old.quantity))) {
    fail('failed-precondition', '退貨待核對訂單不可重開或修改數量，請先確認實物回庫');
  }
  if (old.status !== '已取消' && next.status === '已取消' && (old.status === '已取貨' || old.pickupAt || old.pickupBy)) {
    next.stockDisposition = 'awaiting-return';
  }
}

export function createInventory(db, { authorize, now }) {
  return async function restock(data, auth) {
    await authorize(auth);
    const orderId = documentId(data?.orderId), requestId = documentId(data?.requestId);
    if (!Number.isSafeInteger(data.expectedVersion) || data.expectedVersion < 0) fail('invalid-argument', '請重新載入最新訂單');
    if (data.confirmReturnReceived !== true || data.confirmResellable !== true) fail('failed-precondition', '請確認商品已實際退回且可再次販售');
    const reason = text(data.reason, '回庫原因', 500, true);
    const eventRef = db.doc(`orderAudit/restock-${hash(`${orderId}:${requestId}`)}`);
    const fingerprint = hash(JSON.stringify({ orderId, reason }));
    return db.runTransaction(async tx => {
      const ref = db.doc(`orders/${orderId}`);
      await assertWritable(tx, db, now());
      const [snap, previous] = await tx.getAll(ref, eventRef);
      if (previous.exists) {
        const event = previous.data();
        if (event.fingerprint !== fingerprint || event.adminUid !== auth.uid) fail('already-exists', '此操作識別碼已使用');
        return { orderId, version: event.toVersion, alreadyProcessed: true };
      }
      if (!snap.exists) fail('not-found', '找不到訂單');
      const old = snap.data();
      await authorize(auth, 'inventory.restock', storeOf(old));
      if (revision(old) !== data.expectedVersion) fail('aborted', '訂單已被其他管理員修改，請重新載入');
      if (old.status !== '已取消' || old.stockDisposition !== 'awaiting-return') fail('failed-precondition', '此訂單沒有待確認的退貨回庫');
      const productRef = db.doc(`products/${documentId(old.productId)}`);
      const product = (await tx.get(productRef)).data();
      const count = Number(old.quantity), sold = Number(product?.soldCount) - count;
      if (!product || !Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(sold) || sold < 0) fail('failed-precondition', '商品數量需要先核對，不可自動回庫');
      const physical = await preparePhysicalStock(tx, db, storeOf(old), [{ productId: old.productId, quantity: count }], 1, eventRef.id, auth.uid);
      const version = revision(old) + 1;
      const patch = { stockDisposition: 'restocked', restockedAt: now(), restockedBy: auth.uid, version, updatedAt: FieldValue.serverTimestamp() };
      physical();
      tx.update(productRef, { soldCount: sold, updatedAt: FieldValue.serverTimestamp() });
      tx.update(ref, patch);
      tx.set(db.doc(`publicOrders/${orderId}`), publicOrder({ ...old, ...patch, orderId }));
      tx.create(eventRef, { kind: 'inventory-return', storeId: storeOf(old), orderId, adminUid: auth.uid, fromVersion: revision(old), toVersion: version, stockReservationDelta: -count, reason, fingerprint, createdAt: FieldValue.serverTimestamp() });
      return { orderId, version, alreadyProcessed: false };
    });
  };
}
