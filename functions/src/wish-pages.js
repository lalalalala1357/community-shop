import { FieldPath } from 'firebase-admin/firestore';
import { documentId, fail, publicWish } from './domain.js';
import { catalogPage } from './catalog-core.js';

export async function readWishPage(db, data = {}) {
  const storeId = documentId(data.storeId || 'main');
  const sort = ['popular', 'latest', 'accepted', 'opened'].includes(data.sort) ? data.sort : 'popular';
  const field = sort === 'latest' ? 'createdAt' : 'votes';
  const size = data.pageSize === undefined ? 10 : data.pageSize;
  if (!Number.isSafeInteger(size) || size < 1 || size > 20) fail('invalid-argument', '每頁筆數不正確');
  let cursor = null;
  if (data.cursor) {
    const id = documentId(typeof data.cursor === 'string' ? data.cursor : data.cursor.id);
    const phase = data.cursor.phase === 'legacy' ? 'legacy' : 'sorted';
    if (data.cursor.sort && data.cursor.sort !== sort) fail('invalid-argument', '排序已變更，請重新載入');
    const snapshot = await db.doc(`wishes/${id}`).get();
    if (!snapshot.exists) fail('aborted', '願望已更新，請重新載入清單');
    cursor = { phase, snapshot };
  }
  async function load(after, limit) {
    let rows = [];
    if (after?.phase !== 'legacy') {
      let q = db.collection('wishes').orderBy(field, 'desc').limit(limit);
      if (after?.snapshot) q = q.startAfter(after.snapshot);
      const snap = await q.get();
      rows = snap.docs.map(row => ({ cursor: { phase: 'sorted', snapshot: row }, item: publicWish(row.id, row.data()) }));
      if (rows.length === limit) return rows;
    }
    let q = db.collection('wishes').orderBy(FieldPath.documentId()).limit(limit - rows.length);
    if (after?.phase === 'legacy') q = q.startAfter(after.snapshot);
    const snap = await q.get();
    return rows.concat(snap.docs.map(row => ({ cursor: { phase: 'legacy', snapshot: row }, item: Object.hasOwn(row.data(), field) ? null : publicWish(row.id, row.data()) })));
  }
  const accepted = wish => wish.isAccepted === true || wish.accepted === true || /採納/.test(wish.status || '');
  const opened = wish => wish.isOpened === true || wish.opened === true || Boolean(wish.productId || wish.groupProductId) || /開團/.test(wish.status || '');
  const page = await catalogPage({ load, cursor, pageSize: size, scanLimit: 96,
    matches: wish => wish && (wish.storeId || 'main') === storeId && wish.isActive !== false && (sort !== 'accepted' || accepted(wish)) && (sort !== 'opened' || opened(wish)) });
  return { items: page.items, cursor: page.hasMore && page.cursor ? { id: page.cursor.snapshot.id, phase: page.cursor.phase, sort } : null };
}
