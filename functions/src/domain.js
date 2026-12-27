import { moneyCents } from './payment-core.js';
import { createHash, timingSafeEqual } from 'node:crypto';

export class CommerceError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export const fail = (code, message) => { throw new CommerceError(code, message); };
export const hash = value => createHash('sha256').update(String(value)).digest('hex');
export const phoneDigits = value => String(value || '').replace(/\D/g, '');
export const isUnlimited = product => product.stockUnlimited === true || Number(product.stockLimit || 0) <= 0;
export const asDate = value => value?.toDate ? value.toDate() : new Date(value);
export function taiwanDay(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).replaceAll('-', '');
}
export function text(value, label, max, required = false) {
  if (typeof value !== 'string') value = '';
  const result = value.trim();
  if ((required && !result) || result.length > max) fail('invalid-argument', `${label}格式不正確`);
  return result;
}
export function documentId(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value)) fail('invalid-argument', '識別碼格式不正確');
  return value;
}
export function credential(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) fail('invalid-argument', '請提供有效查詢碼');
  return value;
}
export function sameHash(actual, expected) {
  if (!/^[a-f0-9]{64}$/.test(actual || '') || !/^[a-f0-9]{64}$/.test(expected || '')) return false;
  return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}
export function quantity(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 999) fail('invalid-argument', '數量需為 1 至 999 的整數');
  return value;
}
export function checkoutInput(data = {}) {
  const phone = phoneDigits(data.phone);
  if (!/^09\d{8}$/.test(phone)) fail('invalid-argument', '請輸入有效的台灣手機號碼');
  if (data.expectedPrice !== undefined && (!Number.isFinite(data.expectedPrice) || data.expectedPrice < 0)) fail('invalid-argument', '確認價格不正確');
  return {
    requestId: documentId(data.requestId), accessToken: credential(data.accessToken),
    productId: documentId(data.productId), quantity: quantity(data.quantity),
    customerName: text(data.customerName, '姓名', 80, true), phone,
    lineId: text(data.lineId, 'LINE ID', 100), note: text(data.note, '備註', 1000), expectedPrice: data.expectedPrice ?? null
  };
}
export function validateProduct(product, count, now) {
  if (!product || product.isActive === false || product.archivedAt) fail('failed-precondition', '商品目前未上架');
  for (const [field, future, message] of [
    ['saleStart', true, '尚未開始販售'], ['saleEnd', false, '販售期間已結束'], ['deadline', false, '已超過截單時間']
  ]) {
    if (!product[field]) continue;
    const at = asDate(product[field]).getTime();
    if (!Number.isFinite(at)) fail('failed-precondition', '商品日期設定不正確');
    if (future ? at > now.getTime() : at <= now.getTime()) fail('failed-precondition', message);
  }
  const price = Number(product.price);
  let unitCents;
  try { unitCents = moneyCents(price); } catch { fail('failed-precondition', '商品價格需為非負數，最多兩位小數'); }
  const sold = Number(product.soldCount || 0);
  if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(sold) || sold < 0 || !Number.isSafeInteger(sold + count) || !Number.isSafeInteger(unitCents * count)) fail('failed-precondition', '商品價格或庫存設定不正確');
  if (!isUnlimited(product) && (!Number.isSafeInteger(Number(product.stockLimit)) || sold + count > Number(product.stockLimit))) fail('failed-precondition', '剩餘數量不足');
  return unitCents * count / 100;
}
export function publicOrder(order) {
  const result = {};
  for (const field of ['orderKind', 'storeId', 'campaignId', 'items', 'subtotalMinor', 'discountMinor', 'orderId', 'productId', 'productName', 'productCategory', 'price', 'quantity', 'totalAmount', 'status', 'pickupTime', 'pickupLocation', 'createdAt', 'updatedAt', 'cancelRequested', 'cancelApproved', 'cancelRejected', 'paymentStatus', 'paymentMethod', 'paidAmount', 'paymentAt', 'refundMethod', 'refundAmount', 'refundAt']) {
    if (order[field] !== undefined) result[field] = order[field];
  }
  return result;
}
export function publicWish(id, wish) {
  const result = { id };
  for (const field of ['storeId', 'title', 'description', 'imageUrl', 'votes', 'isActive', 'createdAt', 'updatedAt', 'adminReply', 'reply', 'adminResponse', 'isAccepted', 'accepted', 'isOpened', 'opened', 'productId', 'groupProductId', 'status']) {
    if (wish[field] !== undefined) result[field] = wish[field];
  }
  return result;
}
export function revision(order) {
  return Number.isSafeInteger(order.version) ? order.version : 0;
}
export const orderStatuses = ['已下單', '可取貨', '部分取貨', '已取貨', '未取貨', '已取消'];
export const paymentStatuses = ['未記錄', '未收款', '已收款', '部分退款', '需退款', '已退款'];
