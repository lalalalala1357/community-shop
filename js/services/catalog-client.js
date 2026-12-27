import { collection, getDocs, query, orderBy, startAfter, limit } from '../firebase.js';
import { catalogPage } from './catalog-core.js';

export async function loadProductPage({ db, normalize, matches, field = 'createdAt', direction = 'desc', cursor = null, pageSize = 12, scanLimit = 96 }) {
  async function load(after, size) {
    let rows = [];
    if (after?.phase !== 'legacy') {
      const constraints = [orderBy(field, direction)];
      if (after?.snapshot) constraints.push(startAfter(after.snapshot));
      const snap = await getDocs(query(collection(db, 'products'), ...constraints, limit(size)));
      rows = snap.docs.map(row => ({ cursor: { phase: 'sorted', snapshot: row }, item: normalize(row.id, row.data()) }));
      if (rows.length === size) return rows;
    }
    // orderBy omits missing fields. Append old documents lacking that field,
    // with a separate cursor, so old undated products remain discoverable.
    const constraints = [orderBy('__name__')];
    if (after?.phase === 'legacy' && after.snapshot) constraints.push(startAfter(after.snapshot));
    const snap = await getDocs(query(collection(db, 'products'), ...constraints, limit(size - rows.length)));
    return rows.concat(snap.docs.map(row => ({ cursor: { phase: 'legacy', snapshot: row }, item: Object.hasOwn(row.data(), field) ? null : normalize(row.id, row.data()) })));
  }
  return catalogPage({ load, matches: item => item !== null && matches(item), cursor, pageSize, scanLimit });
}
