import { fail } from './domain.js';
export async function assertWritable(tx, db, at = new Date()) {
  const lock = (await tx.get(db.doc('maintenanceLocks/global'))).data();
  const until = lock?.leaseUntil?.toDate ? lock.leaseUntil.toDate() : new Date(lock?.leaseUntil || 0);
  if (lock?.active === true && until > at) fail('unavailable', '目前正在備份，資料異動暫停；請保留原操作並稍後重試');
}
