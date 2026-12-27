import { retailCall } from './retail-api.js';
import { newSecret, rememberAccess } from './order-client.js';
import { currentStore } from './site-context.js';
import { useEmulators } from '../commerce-config.js';

const key = () => `communityShop:${useEmulators ? 'demo' : 'private'}:cart:${currentStore()}`;
export function readCart() {
  try { const value = JSON.parse(localStorage.getItem(key()) || '[]'); return Array.isArray(value) ? value : []; }
  catch { throw new Error('無法讀取購物車，請確認瀏覽器儲存空間'); }
}
function save(lines) { localStorage.setItem(key(), JSON.stringify(lines)); document.dispatchEvent(new Event('shop:cart-changed')); }
export function addCart(product, quantity = 1) {
  const lines = readCart(), old = lines.find(line => line.productId === product.id);
  if (!old && lines.length >= 10) throw new Error('每張購物車最多 10 種商品');
  const value = Number(quantity) + Number(old?.quantity || 0);
  if (!Number.isSafeInteger(value) || value < 1 || value > 999) throw new Error('商品數量需為 1 至 999');
  if (old) old.quantity = value;
  else lines.push({ productId: product.id, name: product.name || '商品', quantity: value, price: Number(product.price || 0), imageUrl: product.imageUrl || '' });
  save(lines);
}
export function updateCart(productId, quantity) {
  const lines = readCart();
  if (quantity === 0) return save(lines.filter(line => line.productId !== productId));
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999) throw new Error('商品數量需為 1 至 999');
  save(lines.map(line => line.productId === productId ? { ...line, quantity } : line));
}
export const clearCart = () => save([]);
const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
export async function submitCart(data) {
  const pendingKey = key() + ':pending', fingerprint = await digest(JSON.stringify(data));
  let pending = JSON.parse(localStorage.getItem(pendingKey) || 'null');
  if (pending && pending.fingerprint !== fingerprint) throw new Error('上一筆預訂結果待確認，請先使用原內容重試，避免重複下單');
  if (!pending) {
    pending = { fingerprint, data, requestId: crypto.randomUUID(), accessToken: newSecret() };
    localStorage.setItem(pendingKey, JSON.stringify(pending));
  }
  try {
    const result = await retailCall('cart.create', { ...pending.data, requestId: pending.requestId, accessToken: pending.accessToken, paymentMethod: '現金' });
    rememberAccess(result.orderId, pending.accessToken, await digest(String(data.phone).replace(/\D/g, '')));
    localStorage.removeItem(pendingKey); clearCart(); return { ...result, accessToken: pending.accessToken };
  } catch (error) {
    if (['invalid-argument', 'failed-precondition', 'permission-denied', 'unauthenticated', 'resource-exhausted'].includes(error.code)) localStorage.removeItem(pendingKey);
    throw error;
  }
}
export function pendingCart() { return JSON.parse(localStorage.getItem(key() + ':pending') || 'null'); }
export async function recoverCart() {
  const pending = pendingCart(); if (!pending) throw new Error('沒有待確認預訂');
  const result = await retailCall('cart.create', { ...pending.data, requestId: pending.requestId, accessToken: pending.accessToken, paymentMethod: '現金' });
  rememberAccess(result.orderId, pending.accessToken, await digest(String(pending.data.phone).replace(/\D/g, '')));
  localStorage.removeItem(key() + ':pending'); clearCart(); return { ...result, accessToken: pending.accessToken };
}
