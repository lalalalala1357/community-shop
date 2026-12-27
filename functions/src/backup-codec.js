import { Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { fail } from './domain.js';
export const backupCollections = ['stores', 'products', 'productImages', 'productCategories', 'campaigns', 'suppliers', 'purchaseOrders', 'stockBalances', 'stockMovements', 'orders', 'publicOrders', 'orderAccess', 'orderRequests', 'orderCounters', 'orderAudit', 'orderChangeRequests', 'pendingOrderChanges', 'cashShifts', 'activeCashShifts', 'cashAdjustments', 'coupons', 'couponRedemptions', 'members', 'customerFavorites', 'privacyRequests', 'notificationJobs', 'announcements', 'wishes', 'publicWishes', 'wishVotes', 'wishTitles', 'wishlists', 'adminUsers', 'staffAudit', 'commerceRuntime', 'retailRequests', 'skuKeys'];
export function pack(value, depth = 0) {
  if (depth > 30) fail('invalid-argument', '資料層級過深');
  if (value?.toDate && Number.isInteger(value.seconds)) return ['timestamp', value.seconds, value.nanoseconds];
  if (value instanceof Date) return ['date', value.toISOString()];
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return ['bytes', Buffer.from(value).toString('base64')];
  if (value instanceof GeoPoint) return ['geo', value.latitude, value.longitude];
  if (value?.path && value?.firestore && typeof value.isEqual === 'function') return ['reference', value.path];
  if (typeof value === 'number' && !Number.isFinite(value)) return ['number', String(value)];
  if (Array.isArray(value)) return ['array', value.map(item => pack(item, depth + 1))];
  if (value && typeof value === 'object') return ['map', Object.entries(value).map(([key, item]) => [key, pack(item, depth + 1)])];
  return ['value', value];
}
export function unpack(value, db, depth = 0) {
  if (depth > 30 || !Array.isArray(value) || typeof value[0] !== 'string') fail('invalid-argument', '備份資料格式不正確');
  const [tag, a, b] = value;
  if (tag === 'value' && (a === null || ['string', 'number', 'boolean'].includes(typeof a))) return a;
  if (tag === 'timestamp' && Number.isInteger(a) && Number.isInteger(b)) return new Timestamp(a, b);
  if (tag === 'date' && typeof a === 'string' && Number.isFinite(Date.parse(a))) return new Date(a);
  if (tag === 'bytes' && typeof a === 'string' && /^[A-Za-z0-9+/=]*$/.test(a)) return Buffer.from(a, 'base64');
  if (tag === 'geo' && typeof a === 'number' && typeof b === 'number') return new GeoPoint(a, b);
  if (tag === 'reference' && typeof a === 'string' && a.split('/').length % 2 === 0) return db.doc(a);
  if (tag === 'number' && ['NaN', 'Infinity', '-Infinity'].includes(a)) return Number(a);
  if (tag === 'array' && Array.isArray(a)) return a.map(item => unpack(item, db, depth + 1));
  if (tag === 'map' && Array.isArray(a)) {
    const entries = a.map(entry => { if (!Array.isArray(entry) || typeof entry[0] !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(entry[0])) fail('invalid-argument', '備份欄位不正確'); return [entry[0], unpack(entry[1], db, depth + 1)]; });
    return Object.fromEntries(entries);
  }
  fail('invalid-argument', '備份資料型別不正確');
}
