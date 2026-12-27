import { fail, documentId, text } from './domain.js';
import { moneyCents } from './payment-core.js';

export function minor(value, label = '金額', allowNegative = false) {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0) || Math.abs(value) > 100000000000) fail('invalid-argument', `${label}格式不正確`);
  return value;
}
export function count(value, label = '數量', allowNegative = false) {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 1) || value === 0 || Math.abs(value) > 1000000) fail('invalid-argument', `${label}需為有效整數`);
  return value;
}
export function dateISO(value, label, required = false) {
  if (!value && !required) return '';
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('invalid-argument', `${label}格式不正確`);
  return new Date(value).toISOString();
}
export function cashOnly(value) {
  if (value !== undefined && value !== '現金') fail('invalid-argument', '本店僅接受現金付款');
  return '現金';
}
export function cartInput(data) {
  if (!Array.isArray(data?.lines) || data.lines.length < 1 || data.lines.length > 10) fail('invalid-argument', '購物車需有 1 至 10 種商品');
  const seen = new Set();
  return data.lines.map(line => {
    const productId = documentId(line.productId);
    if (seen.has(productId)) fail('invalid-argument', '相同商品請合併數量');
    seen.add(productId);
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 999) fail('invalid-argument', '每項數量需為 1 至 999');
    return { productId, quantity: line.quantity, ...(line.expectedPriceMinor === undefined ? {} : { expectedPriceMinor: minor(line.expectedPriceMinor) }) };
  }).sort((a, b) => a.productId.localeCompare(b.productId));
}
export function distributeDiscount(lines, discountMinor) {
  const total = lines.reduce((sum, line) => sum + line.subtotalMinor, 0);
  minor(total); minor(discountMinor);
  if (discountMinor > total) fail('invalid-argument', '折扣不可超過商品總額');
  if (!total) return lines.map(line => ({ ...line, discountMinor: 0, totalMinor: 0 }));
  const shares = lines.map((line, index) => {
    const product = BigInt(line.subtotalMinor) * BigInt(discountMinor);
    return { index, allocated: Number(product / BigInt(total)), remainder: product % BigInt(total) };
  });
  let remaining = discountMinor - shares.reduce((sum, row) => sum + row.allocated, 0);
  for (const row of [...shares].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1)) {
    if (remaining-- > 0) row.allocated++;
  }
  return lines.map((line, index) => ({ ...line, discountMinor: shares[index].allocated, totalMinor: line.subtotalMinor - shares[index].allocated }));
}
export function couponDiscount(coupon, subtotalMinor, now, auth) {
  if (!coupon || coupon.enabled !== true) fail('failed-precondition', '優惠碼無法使用');
  if (coupon.startsAt && new Date(coupon.startsAt) > now || coupon.expiresAt && new Date(coupon.expiresAt) <= now) fail('failed-precondition', '優惠碼不在使用期間');
  if (coupon.memberOnly && (!auth?.uid || auth.token?.email_verified !== true)) fail('failed-precondition', '此優惠需登入並驗證會員信箱');
  if (coupon.usageLimit && Number(coupon.usedCount || 0) >= coupon.usageLimit) fail('resource-exhausted', '優惠碼已額滿');
  if (subtotalMinor < Number(coupon.minimumMinor || 0)) fail('failed-precondition', '尚未達到優惠門檻');
  const discount = coupon.kind === 'percent' ? Number(BigInt(subtotalMinor) * BigInt(coupon.value) / 10000n) : coupon.value;
  return Math.min(subtotalMinor, coupon.maximumMinor || subtotalMinor, minor(discount));
}
export function refundableMinor(line, alreadyRefunded, quantity) {
  if (!Number.isSafeInteger(alreadyRefunded) || alreadyRefunded < 0 || !Number.isSafeInteger(quantity) || quantity < 1 || alreadyRefunded + quantity > line.quantity) fail('failed-precondition', '退款數量超過可退數量');
  const prefix = count => Number(BigInt(line.totalMinor) * BigInt(count) / BigInt(line.quantity));
  return prefix(alreadyRefunded + quantity) - prefix(alreadyRefunded);
}
export function cartTotal(order) {
  if (!Array.isArray(order.items) || !order.items.length || order.items.length > 10) fail('failed-precondition', '訂單明細需要核對');
  let total = 0;
  for (const item of order.items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 999) fail('failed-precondition', '明細數量不正確');
    const gross = minor(item.unitPriceMinor) * item.quantity;
    if (gross !== minor(item.subtotalMinor) || item.totalMinor !== gross - minor(item.discountMinor)) fail('failed-precondition', '明細金額不一致');
    total += minor(item.totalMinor);
  }
  if (moneyCents(order.totalAmount) !== minor(total)) fail('failed-precondition', '訂單總額不一致');
  return total / 100;
}
export const publicStoreFields = ['name', 'contactLabel', 'contactUrl', 'openingHours', 'pickupLocation', 'pickupPolicy', 'paymentPolicy', 'changeAndCancellationPolicy', 'privacyNotice', 'faqs'];
export function profileInput(data) {
  const out = {};
  for (const field of publicStoreFields.filter(field => !['faqs', 'paymentPolicy'].includes(field))) out[field] = text(data[field], field, ['pickupPolicy', 'changeAndCancellationPolicy', 'privacyNotice'].includes(field) ? 5000 : 500);
  if (out.contactUrl) {
    try { const url = new URL(out.contactUrl); if (url.protocol === 'https:' ? !url.hostname || url.username || url.password : url.protocol !== 'tel:' || !/^\+?[0-9() -]{5,30}$/.test(url.pathname)) throw new Error(); }
    catch { fail('invalid-argument', '客服連結需為有效 HTTPS 或電話連結'); }
  }
  out.paymentPolicy = '網站預訂不需線上付款，請於到店取貨時支付現金。';
  out.faqs = Array.isArray(data.faqs) ? data.faqs.slice(0, 20).map(row => ({ question: text(row.question, '問題', 200, true), answer: text(row.answer, '回答', 2000, true) })) : [];
  return out;
}
export function profileReady(data) {
  return ['name', 'contactUrl', 'openingHours', 'pickupLocation', 'pickupPolicy', 'changeAndCancellationPolicy', 'privacyNotice'].every(field => typeof data?.[field] === 'string' && data[field].trim());
}
export function serialize(value) {
  if (value?.toDate) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialize(item)]));
  return value;
}
