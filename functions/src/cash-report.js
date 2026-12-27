import { storeOf } from './authorization.js';
export function taiwanWindow(day) {
  const start = new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00+08:00`);
  return [start, new Date(start.getTime() + 86400000)];
}

// Preserve Timestamp and legacy ISO-string dates without scanning historical orders.
export async function readCashReport(tx, db, day, statistics, storeId = 'main') {
  const orders = db.collection('orders'), audit = db.collection('orderAudit');
  const [start, end] = taiwanWindow(day);
  const windowQueries = (collection, field) => [
    collection.where(field, '>=', start).where(field, '<', end),
    collection.where(field, '>=', start.toISOString()).where(field, '<', end.toISOString())
  ];
  const queries = [
    ...windowQueries(orders, 'createdAt'), ...windowQueries(orders, 'paymentAt'), ...windowQueries(orders, 'refundAt'),
    orders.where('paymentStatus', '==', '未收款').where('status', 'in', ['已下單', '可取貨', '未取貨']),
    orders.where('paymentStatus', '==', '需退款'),
    ...windowQueries(audit, 'eventAt')
  ];
  const rows = await Promise.all(queries.map(query => tx.get(query)));
  const selected = new Map(), events = new Map();
  rows.slice(0, 8).forEach(snap => snap.docs.forEach(row => selected.set(row.id, { ...row.data(), orderId: row.id })));
  rows.slice(8).forEach(snap => snap.docs.forEach(row => events.set(row.id, row.data())));
  const references = [...new Set([...selected.values()].flatMap(order => [order.paymentAuditId, order.refundAuditId]).filter(id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)))];
  for (let offset = 0; offset < references.length; offset += 100) {
    const snapshots = await tx.getAll(...references.slice(offset, offset + 100).map(id => audit.doc(id)));
    snapshots.forEach(row => { if (row.exists) events.set(row.id, row.data()); });
  }
  const known = ['未收款', '已收款', '部分退款', '需退款', '已退款'];
  const [total, recorded, otherTotal, otherRecorded] = await Promise.all([
    tx.get(orders.count()), tx.get(orders.where('paymentStatus', 'in', known).count()),
    tx.get(orders.where('storeId', storeId === 'main' ? '!=' : '==', storeId).count()),
    tx.get(orders.where('storeId', storeId === 'main' ? '!=' : '==', storeId).where('paymentStatus', 'in', known).count())
  ]);
  return { day, ...statistics([...selected.values()].filter(row => storeOf(row) === storeId), [...events.values()].filter(row => storeOf(row) === storeId), day),
    unrecordedCount: storeId === 'main' ? (total.data().count - otherTotal.data().count) - (recorded.data().count - otherRecorded.data().count) : otherTotal.data().count - otherRecorded.data().count,
    integrityScope: 'today-and-outstanding' };
}
