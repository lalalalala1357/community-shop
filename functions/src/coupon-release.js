import { FieldValue } from 'firebase-admin/firestore';
import { fail, hash, documentId } from './domain.js';
import { storeOf } from './authorization.js';
// Read first; apply only after all transaction reads have finished.
export async function prepareCouponRelease(tx, db, order) {
  if (!order.couponId || order.paymentStatus !== '未收款' || order.couponReleased === true) return () => {};
  const ref = db.doc(`coupons/${documentId(order.couponId)}`), coupon = (await tx.get(ref)).data();
  if (!coupon || coupon.restoreOnUnpaidCancel !== true) return () => {};
  if (storeOf(coupon) !== storeOf(order) || !Number.isSafeInteger(coupon.usedCount) || coupon.usedCount < 1) fail('failed-precondition', '優惠名額需要先核對');
  const redemption = order.memberUid ? db.doc(`couponRedemptions/${hash(`${order.couponId}:${order.memberUid}`)}`) : null;
  const used = redemption ? (await tx.get(redemption)).data() : null;
  if (used && used.orderId !== order.orderId) fail('failed-precondition', '優惠使用紀錄需要先核對');
  return () => { tx.update(ref, { usedCount: coupon.usedCount - 1, updatedAt: FieldValue.serverTimestamp() }); if (used) tx.delete(redemption); return true; };
}
