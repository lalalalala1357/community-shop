import { FieldValue } from 'firebase-admin/firestore';
import { fail, hash } from './domain.js';

export const shiftKey = (storeId, uid) => hash(`${storeId}:${uid}`);
export async function prepareCashShift(tx, db, storeId, uid, amountMinor, kind) {
  const [settings, active] = await tx.getAll(db.doc(`stores/${storeId}`), db.doc(`activeCashShifts/${shiftKey(storeId, uid)}`));
  const id = active.data()?.shiftId;
  const ref = id ? db.doc(`cashShifts/${id}`) : null;
  const shift = ref ? (await tx.get(ref)).data() : null;
  if (settings.data()?.requireCashShift && (!shift || shift.status !== 'open')) fail('failed-precondition', '請先開啟自己的收銀班次再處理現金');
  if (id && (!shift || shift.status !== 'open' || shift.storeId !== storeId || shift.uid !== uid)) fail('failed-precondition', '收銀班次已變動，請重新開啟班次');
  return { shiftId: shift ? id : '', apply() {
    if (!shift) return;
    const field = kind === 'payment' ? 'collectedMinor' : 'refundedMinor';
    tx.update(ref, { version: Number(shift.version || 0) + 1, [field]: Number(shift[field] || 0) + amountMinor, updatedAt: FieldValue.serverTimestamp() });
  } };
}
