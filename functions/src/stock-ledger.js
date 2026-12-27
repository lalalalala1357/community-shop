import { FieldValue } from 'firebase-admin/firestore';
import { fail, hash } from './domain.js';

export const balanceId = (storeId, productId) => hash(`${storeId}:${productId}`);
export async function preparePhysicalStock(tx, db, storeId, lines, sign, operationId, actor) {
  const quantities = new Map();
  for (const line of lines) quantities.set(line.productId, (quantities.get(line.productId) || 0) + line.quantity);
  const entries = [...quantities].map(([productId, quantity]) => ({ productId, quantity, ref: db.doc(`stockBalances/${balanceId(storeId, productId)}`) }));
  const snapshots = entries.length ? await tx.getAll(...entries.map(entry => entry.ref)) : [];
  const changes = entries.flatMap((entry, index) => {
    const balance = snapshots[index].data();
    if (!balance?.tracking) return [];
    const onHand = Number(balance.onHand) + sign * entry.quantity;
    if (!Number.isSafeInteger(onHand) || onHand < 0) fail('failed-precondition', '實物庫存不足或需要盤點，無法完成交貨');
    return [{ ...entry, onHand, version: Number(balance.version || 0) + 1, unitCostMinor: Number.isSafeInteger(balance.unitCostMinor) ? balance.unitCostMinor : null }];
  });
  return () => {
    for (const change of changes) {
      tx.update(change.ref, { onHand: change.onHand, version: change.version, updatedAt: FieldValue.serverTimestamp() });
      tx.create(db.doc(`stockMovements/${hash(`${operationId}:${change.productId}`)}`), { storeId, productId: change.productId, quantity: sign * change.quantity, unitCostMinor: change.unitCostMinor, kind: sign > 0 ? 'customer-return' : 'pickup', operationId, actorUid: actor, createdAt: FieldValue.serverTimestamp() });
    }
  };
}
