import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

test('customer page entries and relative module imports exist', () => {
  for (const file of readdirSync('.').filter(name => name.endsWith('.html'))) {
    const html = readFileSync(file, 'utf8');
    for (const [, path] of html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)(?:\?[^" ]*)?"/g)) assert.equal(existsSync(path), true, `${file}: ${path}`);
  }
});
test('sensitive customer flows use server APIs and production is gated', () => {
  const source = readFileSync('js/app.js', 'utf8');
  const checkout = source.slice(source.indexOf('async function initProductDetail'), source.indexOf('function updateOrderConfirmation'));
  assert.ok(checkout.includes('submitOrder('));
  assert.ok(!checkout.includes('transaction.set('));
  const wishVotes = source.slice(source.indexOf('async function voteWish'), source.indexOf('async function initAdminWishes'));
  assert.ok(wishVotes.includes('commerceCall("voteWish"'));
  assert.ok(!wishVotes.includes('transaction.update'));
  const lookup = source.slice(source.indexOf('async function findPublicOrderById'), source.indexOf('async function syncPublicOrder'));
  assert.ok(!lookup.includes('getDocs('));
  assert.ok(!lookup.includes('getDoc('));
  assert.match(readFileSync('js/commerce-config.js', 'utf8'), /enabled: false/);
});
