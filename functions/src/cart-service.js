import { prepareCouponRelease } from './coupon-release.js';
import { assertWritable } from './maintenance-lock.js';
import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { fail, hash, sameHash, documentId, credential, checkoutInput, validateProduct, taiwanDay, publicOrder, text } from './domain.js';
import { moneyCents } from './payment-core.js';
import { cartInput, couponDiscount, distributeDiscount, minor, refundableMinor, cartTotal } from './retail-core.js';
import { storeOf } from './authorization.js';
import { queueCheckout } from './checkout-queue.js';
import { preparePhysicalStock } from './stock-ledger.js';
import { prepareCashShift } from './cash-shifts.js';

const stamp = () => FieldValue.serverTimestamp();
export function createCartService(db, { authorize, now }) {
  async function pricing(data, auth, tx) {
    const lines = cartInput(data), get = ref => tx ? tx.get(ref) : ref.get();
    const products = await Promise.all(lines.map(line => get(db.doc(`products/${line.productId}`))));
    let storeId, campaignId, pickupTime, pickupLocation;
    const items = lines.map((line, index) => {
      const product = products[index].data();
      const amount = validateProduct(product, line.quantity, now());
      const price = moneyCents(Number(product.price));
      if (line.expectedPriceMinor !== undefined && line.expectedPriceMinor !== price) fail('failed-precondition', '商品價格已變更，請重新確認購物車');
      const store = storeOf(product), campaign = product.campaignId || '';
      const pickup = product.pickupTime?.toDate ? product.pickupTime.toDate().toISOString() : product.pickupTime || '';
      if (storeId !== undefined && (storeId !== store || campaignId !== campaign || pickupTime !== pickup || pickupLocation !== (product.pickupLocation || ''))) fail('failed-precondition', '請將不同門市或取貨批次的商品分開預訂');
      storeId = store; campaignId = campaign; pickupTime = pickup; pickupLocation = product.pickupLocation || '';
      return { productId: line.productId, name: product.name || '', category: product.category || '其他', variantLabel: product.variantLabel || '', sku: product.sku || line.productId,
        quantity: line.quantity, unitPriceMinor: price, subtotalMinor: moneyCents(amount), deliveredQuantity: 0, refundedQuantity: 0, cancelledQuantity: 0, restockedQuantity: 0 };
    });
    if (data.storeId && documentId(data.storeId) !== storeId) fail('failed-precondition', '商品不屬於目前門市，請切換門市後再預訂');
    if (campaignId) {
      const campaign = (await get(db.doc(`campaigns/${documentId(campaignId)}`))).data();
      if (!campaign || storeOf(campaign) !== storeId || campaign.enabled === false || new Date(campaign.deadline) <= now() || campaign.startsAt && new Date(campaign.startsAt) > now()) fail('failed-precondition', '這一批已停止接受預訂');
    }
    const subtotalMinor = items.reduce((sum, item) => sum + item.subtotalMinor, 0); minor(subtotalMinor);
    const code = text(data.couponCode || '', '優惠碼', 40).toUpperCase();
    if (code && !/^[A-Z0-9-]{1,40}$/.test(code)) fail('invalid-argument', '優惠碼格式不正確');
    const couponRef = code ? db.doc(`coupons/${hash(`${storeId}:${code}`)}`) : null;
    const coupon = couponRef ? (await get(couponRef)).data() : null;
    if (coupon && storeOf(coupon) !== storeId) fail('permission-denied', '優惠碼不適用這個門市');
    const discountMinor = code ? couponDiscount(coupon, subtotalMinor, now(), auth) : 0;
    const priced = distributeDiscount(items, discountMinor);
    return { items: priced, products, storeId, campaignId, pickupTime, pickupLocation, subtotalMinor, discountMinor, totalMinor: subtotalMinor - discountMinor, couponRef, coupon, couponCode: code };
  }
  async function quote(data, auth) {
    const price = await pricing(data, auth);
    return { items: price.items, storeId: price.storeId, campaignId: price.campaignId, pickupTime: price.pickupTime, pickupLocation: price.pickupLocation,
      subtotalMinor: price.subtotalMinor, discountMinor: price.discountMinor, totalMinor: price.totalMinor, paymentMethod: '現金' };
  }
  async function create(data, auth, context = {}) {
    const lines = cartInput(data);
    const input = checkoutInput({ ...data, productId: lines[0].productId, quantity: 1 });
    const fingerprint = hash(JSON.stringify({ kind: 'cart', input, lines, couponCode: data.couponCode || '', expectedTotalMinor: data.expectedTotalMinor }));
    const requestRef = db.doc(`orderRequests/${input.requestId}`);
    const completed = await requestRef.get();
    if (completed.exists) {
      if (!sameHash(completed.data().fingerprint, fingerprint)) fail('already-exists', '此預訂識別碼已使用，請重新確認');
      return { orderId: completed.data().orderId };
    }
    minor(data.expectedTotalMinor, '確認金額');
    return queueCheckout(db, taiwanDay(now()), () => db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const old = await tx.get(requestRef);
      if (old.exists) {
        if (!sameHash(old.data().fingerprint, fingerprint)) fail('already-exists', '此預訂識別碼已使用');
        return { orderId: old.data().orderId };
      }
      if ((await tx.get(db.doc('commerceRuntime/checkout'))).data()?.acceptingOrders !== true) fail('unavailable', '目前暫停接受新訂單');
      const counterRef = db.doc(`orderCounters/${taiwanDay(now())}`), prefix = `O${taiwanDay(now())}`;
      const counter = await tx.get(counterRef);
      let previous = Number(counter.data()?.sequence || 0);
      if (!counter.exists) {
        const legacy = await tx.get(db.collection('orders').where(FieldPath.documentId(), '>=', prefix).where(FieldPath.documentId(), '<', `${prefix}\uf8ff`).orderBy(FieldPath.documentId()).limit(10000));
        previous = legacy.docs.reduce((max, row) => new RegExp(`^${prefix}\\d{4}$`).test(row.id) ? Math.max(max, Number(row.id.slice(-4))) : max, 0);
      }
      if (!Number.isSafeInteger(previous) || previous >= 9999) fail('resource-exhausted', '今日訂單編號已滿');
      const price = await pricing(data, auth, tx);
      if (price.totalMinor !== data.expectedTotalMinor) fail('failed-precondition', '金額或優惠已變更，請重新確認');
      const settings = (await tx.get(db.doc(`stores/${price.storeId}`))).data();
      if (settings?.acceptingOrders === false || price.storeId !== 'main' && !settings) fail('unavailable', '此門市目前暫停接受新訂單');
      const orderId = `${prefix}${String(previous + 1).padStart(4, '0')}`, orderRef = db.doc(`orders/${orderId}`);
      if ((await tx.get(orderRef)).exists) fail('failed-precondition', '訂單編號需要核對');
      const rateSpecs = [['checkout-ip', context.ip || 'unknown', 60000, 60], ['checkout-phone', input.phone, 3600000, 30]];
      const rates = [];
      for (const [scope, key, windowMs, cap] of rateSpecs) {
        const ref = db.doc(`commerceRateLimits/${hash(`${scope}:${key}`)}`), snap = await tx.get(ref), windowStart = Math.floor(now().getTime() / windowMs);
        const count = snap.data()?.windowStart === windowStart ? snap.data().count : 0;
        if (count >= cap) fail('resource-exhausted', '預訂太頻繁，請稍後再試');
        rates.push({ ref, count, windowMs, windowStart });
      }
      let redemptionRef;
      if (price.couponRef && auth?.uid) {
        redemptionRef = db.doc(`couponRedemptions/${hash(`${price.couponRef.id}:${auth.uid}`)}`);
        if ((await tx.get(redemptionRef)).exists) fail('failed-precondition', '此帳號已使用過這個優惠碼');
      }
      const order = { orderKind: 'cart', schemaVersion: 3, orderId, storeId: price.storeId, campaignId: price.campaignId, items: price.items, itemProductIds: price.items.map(item => item.productId),
        productId: '', productName: `購物車預訂（${price.items.length} 項商品）`, productCategory: '多商品', quantity: 1, price: price.totalMinor / 100, totalAmount: price.totalMinor / 100,
        subtotalMinor: price.subtotalMinor, discountMinor: price.discountMinor, couponCode: price.couponCode, couponId: price.couponRef?.id || '',
        customerName: input.customerName, phone: input.phone, customerId: input.phone, lineId: input.lineId, note: input.note,
        ...(auth?.uid ? { memberUid: auth.uid } : {}), status: '已下單', paymentMethod: '現金', paymentStatus: '未收款', pickupTime: price.pickupTime, pickupLocation: price.pickupLocation, version: 1, createdAt: stamp(), updatedAt: stamp() };
      tx.create(orderRef, order); tx.set(db.doc(`publicOrders/${orderId}`), publicOrder(order));
      tx.create(db.doc(`orderAccess/${orderId}`), { tokenHash: hash(input.accessToken), createdAt: stamp() });
      tx.create(requestRef, { orderId, fingerprint, tokenHash: hash(input.accessToken), createdAt: stamp() });
      tx.set(counterRef, { sequence: previous + 1, updatedAt: stamp() });
      price.products.forEach((snap, index) => tx.update(snap.ref, { soldCount: Number(snap.data().soldCount || 0) + price.items[index].quantity, updatedAt: stamp() }));
      if (price.couponRef) tx.update(price.couponRef, { usedCount: Number(price.coupon.usedCount || 0) + 1 });
      if (redemptionRef) tx.create(redemptionRef, { storeId: price.storeId, uid: auth.uid, orderId, couponId: price.couponRef.id, createdAt: stamp() });
      rates.forEach(rate => tx.set(rate.ref, { count: rate.count + 1, windowStart: rate.windowStart, expiresAt: new Date(now().getTime() + rate.windowMs * 2) }));
      return { orderId };
    }, { maxAttempts: 100 }));
  }
  async function operate(data, auth) {
    const orderId = documentId(data.orderId), requestId = documentId(data.requestId);
    const operation = data.operation;
    if (!['ready', 'cancel', 'pickup', 'refund', 'restock'].includes(operation)) fail('invalid-argument', '訂單操作不正確');
    const ref = db.doc(`orders/${orderId}`), eventRef = db.doc(`orderAudit/retail-${hash(`${orderId}:${requestId}`)}`);
    const initial = (await ref.get()).data();
    if (!initial || initial.orderKind !== 'cart') fail('failed-precondition', '請選擇購物車訂單');
    const storeId = storeOf(initial);
    if (data.storeId && data.storeId !== storeId) fail('permission-denied', '訂單不屬於目前門市');
    const cap = ({ ready: 'orders.edit', cancel: 'orders.edit', pickup: 'cash.collect', refund: 'cash.refund', restock: 'inventory.restock' })[operation];
    await authorize(auth, cap, storeId);
    const fingerprint = hash(JSON.stringify({ ...data, requestId: undefined }));
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const [snap, previous] = await tx.getAll(ref, eventRef);
      if (previous.exists) {
        if (previous.data().fingerprint !== fingerprint || previous.data().adminUid !== auth.uid) fail('already-exists', '此操作識別碼已使用');
        return { orderId, version: previous.data().toVersion, alreadyProcessed: true };
      }
      const old = snap.data();
      if (old.version !== data.expectedVersion) fail('aborted', '訂單已更新，請重新載入');
      const items = old.items.map(item => ({ ...item })), patch = {}, stockDeltas = new Map();
      const itemDeltas = data.lines === undefined ? items.map(item => ({ productId: item.productId, quantity: operation === 'restock' ? Math.min(item.deliveredQuantity, item.refundedQuantity - item.cancelledQuantity) - item.restockedQuantity : item.quantity - (operation === 'refund' ? item.refundedQuantity : item.deliveredQuantity + item.cancelledQuantity) })).filter(line => line.quantity > 0) : cartInput({ lines: data.lines });
      if (['pickup', 'refund', 'restock'].includes(operation) && !itemDeltas.length) fail('failed-precondition', '沒有可處理的商品數量');
      let kind = 'order-update', amountMinor = 0, cashShift, physical = () => {}, releaseCoupon = () => {};
      if (operation === 'ready') {
        if (old.status !== '已下單') fail('failed-precondition', '此訂單不能標記可取貨');
        patch.status = '可取貨';
      } else if (operation === 'cancel') {
        if (old.paymentStatus !== '未收款' || items.some(item => item.deliveredQuantity)) fail('failed-precondition', '已收款或已交付訂單請使用逐項退款流程');
        if (old.status === '已取消') fail('failed-precondition', '訂單已取消');
        for (const item of items) { stockDeltas.set(item.productId, -(item.quantity - item.cancelledQuantity)); item.cancelledQuantity = item.quantity; }
        patch.status = '已取消';
        releaseCoupon = await prepareCouponRelease(tx, db, old);
      } else if (operation === 'pickup') {
        if (!['可取貨', '部分取貨'].includes(old.status)) fail('failed-precondition', '請先將訂單標記為可取貨');
        if (data.confirmHandedOver !== true) fail('failed-precondition', '請確認本次商品已實際交付');
        if (data.confirmCashReceived !== true && old.paymentStatus === '未收款') fail('failed-precondition', '請確認已實際收到全額現金');
        for (const delta of itemDeltas) {
          const item = items.find(row => row.productId === delta.productId);
          if (!item || delta.quantity > item.quantity - item.deliveredQuantity - item.cancelledQuantity) fail('failed-precondition', '取貨數量超過待交付數量');
          item.deliveredQuantity += delta.quantity;
        }
        if (old.paymentStatus === '未收款') {
          const amount = cartTotal(old), received = moneyCents(data.cashTendered);
          amountMinor = moneyCents(amount);
          if (received < amountMinor) fail('failed-precondition', '現金不足，請收取全額後再交貨');
          Object.assign(patch, { paymentStatus: '已收款', paidAmount: amount, paymentAt: now(), paymentBy: auth.uid, paymentAuditId: eventRef.id, cashReceived: received / 100, changeAmount: (received - amountMinor) / 100 });
          kind = 'payment'; cashShift = await prepareCashShift(tx, db, storeId, auth.uid, amountMinor, kind);
        } else if (!['已收款', '部分退款'].includes(old.paymentStatus)) fail('failed-precondition', '付款狀態需要先核對');
        physical = await preparePhysicalStock(tx, db, storeId, itemDeltas, -1, eventRef.id, auth.uid);
        patch.status = items.every(item => item.deliveredQuantity + item.cancelledQuantity === item.quantity) ? '已取貨' : '部分取貨';
        Object.assign(patch, { pickupAt: now(), pickupBy: auth.uid });
      } else if (operation === 'refund') {
        if (!['已收款', '部分退款'].includes(old.paymentStatus) || data.confirmCashReturned !== true) fail('failed-precondition', '請核對已收款紀錄，並確認現金已實際退還');
        for (const delta of itemDeltas) {
          const item = items.find(row => row.productId === delta.productId);
          if (!item) fail('invalid-argument', '找不到退款品項');
          const before = item.refundedQuantity, unfulfilled = Math.max(0, item.quantity - item.deliveredQuantity - item.cancelledQuantity);
          amountMinor += refundableMinor(item, before, delta.quantity);
          item.refundedQuantity += delta.quantity;
          const cancelled = Math.min(delta.quantity, unfulfilled);
          item.cancelledQuantity += cancelled;
          if (cancelled) stockDeltas.set(item.productId, -cancelled);
        }
        const refundedMinor = moneyCents(old.refundAmount || 0) + amountMinor;
        if (refundedMinor > moneyCents(old.paidAmount)) fail('failed-precondition', '退款超過原實收金額');
        Object.assign(patch, { paymentStatus: items.every(item => item.refundedQuantity === item.quantity) ? '已退款' : '部分退款', refundAmount: refundedMinor / 100, refundAt: now(), refundBy: auth.uid, refundMethod: '現金', refundAuditId: eventRef.id });
        if (items.every(item => item.refundedQuantity === item.quantity)) patch.status = '已取消';
        kind = 'refund'; cashShift = await prepareCashShift(tx, db, storeId, auth.uid, amountMinor, kind);
      } else {
        if (data.confirmReturnReceived !== true || data.confirmResellable !== true) fail('failed-precondition', '請確認實物已完整退回且可再次販售');
        for (const delta of itemDeltas) {
          const item = items.find(row => row.productId === delta.productId);
          const returnedEligible = item ? Math.min(item.deliveredQuantity, item.refundedQuantity - item.cancelledQuantity) : 0;
          if (!item || delta.quantity > returnedEligible - item.restockedQuantity) fail('failed-precondition', '回庫數量超過已退款且已交付的可退數量');
          item.restockedQuantity += delta.quantity; stockDeltas.set(item.productId, -delta.quantity);
        }
        physical = await preparePhysicalStock(tx, db, storeId, itemDeltas, 1, eventRef.id, auth.uid); kind = 'inventory-return';
      }
      const changes = [];
      for (const [productId, delta] of stockDeltas) {
        const productRef = db.doc(`products/${productId}`), product = (await tx.get(productRef)).data();
        const sold = Number(product?.soldCount) + delta;
        if (!product || !Number.isSafeInteger(sold) || sold < 0) fail('failed-precondition', '商品數量需要先核對');
        changes.push({ ref: productRef, sold });
      }
      const version = old.version + 1;
      Object.assign(patch, { items, version, updatedAt: stamp() });
      physical(); cashShift?.apply(); if (releaseCoupon()) patch.couponReleased = true;
      changes.forEach(change => tx.update(change.ref, { soldCount: change.sold, updatedAt: stamp() }));
      tx.update(ref, patch); tx.set(db.doc(`publicOrders/${orderId}`), publicOrder({ ...old, ...patch }));
      tx.create(eventRef, { kind, operation: `cart-${operation}`, storeId, orderId, adminUid: auth.uid, fromVersion: old.version, toVersion: version, fromStatus: old.status, toStatus: patch.status || old.status, amount: amountMinor / 100, method: '現金', eventAt: now(), shiftId: cashShift?.shiftId || '', fingerprint, reason: text(data.reason || '', '原因', 500, ['cancel', 'refund', 'restock'].includes(operation)), lines: itemDeltas, createdAt: stamp() });
      return { orderId, version, amount: amountMinor / 100, changeAmount: patch.changeAmount || 0, alreadyProcessed: false };
    });
  }
  return { quote, create, operate };
}
