import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { taiwanDay, checkoutInput, validateProduct, publicWish, publicOrder, hash, sameHash } from '../../functions/src/domain.js';

const input = () => ({ requestId: 'test-request', accessToken: randomBytes(32).toString('base64url'), productId: 'product', quantity: 2, phone: '0912-345-678', customerName: '測試客人' });
test('Taiwan date crosses UTC boundary correctly', () => {
  assert.equal(taiwanDay(new Date('2026-10-09T16:01:00Z')), '20261010');
});
test('checkout accepts legacy contact shape but rejects invalid quantity', () => {
  assert.equal(checkoutInput(input()).phone, '0912345678');
  for (const count of [0, -1, 1.5, 1000, '2', NaN]) assert.throws(() => checkoutInput({ ...input(), quantity: count }));
  assert.throws(() => checkoutInput({ ...input(), accessToken: 'guessable' }));
});
test('server product validation uses stored price and validates dates', () => {
  const product = { price: 13, soldCount: 1, stockLimit: 3, deadline: '2026-10-11T00:00:00Z' };
  const now = new Date('2026-10-10T00:00:00Z');
  assert.equal(validateProduct(product, 2, now), 26);
  for (const patch of [{ isActive: false }, { stockLimit: 2 }, { deadline: now.toISOString() }, { saleStart: '2026-10-12' }, { saleEnd: '2026-10-09' }, { deadline: 'invalid' }, { price: -1 }, { price: 1e307 }]) assert.throws(() => validateProduct({ ...product, ...patch }, 2, now));
});
test('public projections are field allowlists', () => {
  const privateData = { phone: '0912345678', voters: ['0912345678'], customerName: '測試', adminNote: 'private', title: '商品', votes: 3, orderId: 'O202610100001', phoneHash: 'also-private' };
  assert.deepEqual(publicWish('wish', privateData), { id: 'wish', title: '商品', votes: 3 });
  assert.deepEqual(publicOrder(privateData), { orderId: 'O202610100001' });
});
test('credential comparison fails closed', () => {
  assert.equal(sameHash(hash('a'), hash('a')), true);
  assert.equal(sameHash(hash('a'), hash('b')), false);
  assert.equal(sameHash(undefined, hash('a')), false);
});
