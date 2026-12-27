import { fail } from './domain.js';

const queues = new WeakMap();
// This is contention reduction within one process, not a distributed lock.
// Firestore transactions remain the only source of correctness across instances.
export async function queueCheckout(db, day, action) {
  let days = queues.get(db);
  if (!days) { days = new Map(); queues.set(db, days); }
  let queue = days.get(day);
  if (!queue) { queue = { tail: Promise.resolve(), pending: 0 }; days.set(day, queue); }
  if (queue.pending >= 100) fail('unavailable', '預訂人數較多，請保留原請求並稍後確認結果');
  queue.pending++;
  const previous = queue.tail;
  let release;
  queue.tail = new Promise(done => { release = done; });
  await previous;
  try { return await action(); }
  finally {
    queue.pending--;
    release();
    if (!queue.pending) days.delete(day);
  }
}
