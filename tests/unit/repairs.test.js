import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { settledMap } from '../../js/services/batch-core.js';
import { catalogPage } from '../../js/services/catalog-core.js';
import { validateImages, MAX_IMAGE_BYTES } from '../../js/services/image-policy.js';
import { validateProduct } from '../../functions/src/domain.js';
import { stockCommitment, cancellationDisposition } from '../../functions/src/inventory.js';
import { taiwanWindow } from '../../functions/src/cash-report.js';

test('catalog cursors do not skip fetched but undisplayed products', async () => {
  const source = Array.from({ length: 53 }, (_, index) => ({ cursor: index + 1, item: index }));
  const load = async (cursor, size) => source.slice(cursor || 0, (cursor || 0) + size);
  const found = [];
  let cursor = null, hasMore = true;
  while (hasMore) {
    const page = await catalogPage({ load, matches: value => value % 2 === 0, cursor, pageSize: 7 });
    found.push(...page.items); cursor = page.cursor; hasMore = page.hasMore;
  }
  assert.deepEqual(found, source.map(row => row.item).filter(value => value % 2 === 0));
});
test('sparse catalog search stays bounded and exposes continuation after an empty batch', async () => {
  const source = Array.from({ length: 150 }, (_, index) => ({ cursor: index + 1, item: index }));
  const load = async (cursor, size) => source.slice(cursor || 0, (cursor || 0) + size);
  const first = await catalogPage({ load, matches: value => value === 149, scanLimit: 96 });
  assert.equal(first.scanned, 96); assert.equal(first.items.length, 0); assert.equal(first.hasMore, true);
  const second = await catalogPage({ load, matches: value => value === 149, cursor: first.cursor });
  assert.deepEqual(second.items, [149]); assert.equal(second.hasMore, false);
});
test('batch lookups bound concurrency and retain good results after one revoked credential', async () => {
  let running = 0, peak = 0;
  const rows = await settledMap([1, 2, 3, 4, 5, 6], async value => {
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setTimeout(resolve, 2)); running--;
    if (value === 3) throw new Error('revoked');
    return value;
  }, 3);
  assert.equal(peak, 3); assert.equal(rows[2].status, 'rejected');
  assert.deepEqual(rows.filter(row => row.status === 'fulfilled').map(row => row.value), [1, 2, 4, 5, 6]);
});
test('saved-order lookup caps each page and isolates invalid orders', async () => {
  const phone = '0912345678';
  const phoneHash = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(phone))).toString('hex');
  const receipts = Object.fromEntries(Array.from({ length: 24 }, (_, index) => [`order-${String(index).padStart(2, '0')}`, { accessToken: 'A'.repeat(43), phoneHash, savedAt: '2026-12-26' }]));
  let calls = 0;
  const source = readFileSync('js/services/order-client.js', 'utf8').replace(/^import .*;\n/gm, '').replaceAll('export ', '');
  const client = runInNewContext(`(function(){${source}; return { querySavedOrders };})()`, {
    settledMap, useEmulators: true, crypto: webcrypto, TextEncoder, URLSearchParams,
    localStorage: { getItem: () => JSON.stringify(receipts), setItem: () => {} },
    commerceCall: async (_, { orderId }) => { calls++; if (orderId === 'order-03') throw new Error('查詢碼已失效'); return { orderId }; }
  });
  const first = await client.querySavedOrders(phone);
  assert.equal(calls, 20); assert.equal(first.orders.length, 19); assert.equal(first.failures[0].orderId, 'order-03'); assert.equal(first.nextOffset, 20);
  const last = await client.querySavedOrders(phone, { offset: first.nextOffset });
  assert.equal(last.orders.length, 4); assert.equal(last.nextOffset, null);
});
test('Firestore image policy rejects oversized, excessive and active-content images', () => {
  const image = 'data:image/jpeg;base64,AAAA';
  assert.deepEqual(validateImages([image, 'https://example.test/image.jpg']), [image, 'https://example.test/image.jpg']);
  for (const value of [Array(5).fill(image), ['data:image/svg+xml;base64,AAAA'], ['javascript:alert(1)'], ['https://example.test/" onerror="x'], ['data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_BYTES)]]) assert.throws(() => validateImages(value));
});
test('delivered cancellations retain committed quantity until explicit physical restocking', () => {
  const old = { status: '已取貨', quantity: 2 };
  const next = { ...old, status: '已取消' }; cancellationDisposition(old, next);
  assert.equal(next.stockDisposition, 'awaiting-return'); assert.equal(stockCommitment(next), 2);
  assert.equal(stockCommitment({ ...next, stockDisposition: 'restocked' }), 0);
  assert.throws(() => cancellationDisposition(next, { ...next, quantity: 1 }));
  assert.throws(() => cancellationDisposition(next, { ...next, status: '已下單' }));
  assert.throws(() => cancellationDisposition(old, { ...old, status: '可取貨' }));
});
test('archived products and prices with excess precision cannot accept checkout', () => {
  const product = { price: 0.29, soldCount: 0, stockLimit: 5 };
  assert.equal(validateProduct(product, 3, new Date()), 0.87);
  assert.throws(() => validateProduct({ ...product, price: 1.001 }, 1, new Date()));
  assert.throws(() => validateProduct({ ...product, archivedAt: new Date() }, 1, new Date()));
});
test('report day boundaries use Taiwan midnight, including month rollover', () => {
  const [start, end] = taiwanWindow('20270101');
  assert.equal(start.toISOString(), '2026-12-31T16:00:00.000Z');
  assert.equal(end.toISOString(), '2027-01-01T16:00:00.000Z');
});
