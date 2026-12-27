import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { cpus, platform, arch } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createCommerce } from '../functions/src/commerce.js';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8088') throw new Error('Only the fixed demo Emulator is permitted.');
const label = process.argv[2];
if (!/^(baseline|rc1)$/.test(label || '')) throw new Error('Use baseline or rc1.');
const app = initializeApp({ projectId: 'demo-community-shop' }, 'benchmark');
const db = getFirestore(app);
const now = () => new Date('2026-10-09T16:01:00Z');
let attempts = 0, transactions = 0;
const measured = new Proxy(db, { get(target, key) {
  if (key === 'runTransaction') return (fn, options) => { transactions++; return target.runTransaction(tx => { attempts++; return fn(tx); }, options); };
  const value = target[key];
  return typeof value === 'function' ? value.bind(target) : value;
} });
const service = createCommerce(measured, { now });
const quantile = (rows, q) => rows[Math.max(0, Math.ceil(rows.length * q) - 1)];
const report = { label, at: new Date().toISOString(), node: process.version, hardware: `${platform()} ${arch()} ${cpus()[0]?.model}`, timing: 'Core service entry to return; warm Admin SDK; first group includes first connection and daily legacy scan. No HTTP, App Check or cloud cold start.', groups: [] };
try {
  for (const count of [1, 5, 10, 20, 50]) {
    const clear = await fetch('http://127.0.0.1:8088/emulator/v1/projects/demo-community-shop/databases/(default)/documents', { method: 'DELETE' });
    assert.ok(clear.ok);
    await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true });
    await db.doc('products/benchmark').set({ name: 'Synthetic fixture', price: 13, isActive: true, soldCount: 0, stockLimit: 100 });
    attempts = 0; transactions = 0;
    const started = performance.now();
    const rows = await Promise.all(Array.from({ length: count }, async (_, i) => {
      const start = performance.now();
      try {
        const result = await service.createOrder({ requestId: `bench-${i}`, accessToken: randomBytes(32).toString('base64url'), productId: 'benchmark', quantity: 1, customerName: 'Synthetic', phone: `09123${String(i).padStart(5, '0')}` }, { ip: `benchmark-${i}` });
        return { ok: true, ms: performance.now() - start, orderId: result.orderId };
      } catch (error) { return { ok: false, ms: performance.now() - start, code: String(error.code || 'internal') }; }
    }));
    const totalMs = performance.now() - started;
    const latencies = rows.map(row => row.ms).sort((a, b) => a - b);
    const orders = await db.collection('orders').get();
    const summaries = await db.collection('publicOrders').get();
    const sold = (await db.doc('products/benchmark').get()).data().soldCount;
    const successes = rows.filter(row => row.ok);
    const integrity = orders.size === successes.length && sold === successes.length && summaries.size === successes.length && new Set(successes.map(row => row.orderId)).size === successes.length && orders.docs.every(row => row.data().totalAmount === 13);
    assert.ok(integrity, 'Order/stock/summary/price integrity failed');
    const group = { count, success: successes.length, failure: count - successes.length, p50Ms: quantile(latencies, .5), p95Ms: quantile(latencies, .95), p99Ms: quantile(latencies, .99), maxMs: latencies.at(-1), within60sPercent: 100 * rows.filter(row => row.ok && row.ms <= 60000).length / count, over60sPercent: 100 * rows.filter(row => row.ms > 60000).length / count, transactions, attempts, retries: attempts - transactions, errors: rows.filter(row => !row.ok).map(row => row.code), totalMs, orders: orders.size, sold, integrity, requests: rows };
    report.groups.push(group);
    console.log(JSON.stringify({ ...group, requests: undefined }));
    mkdirSync('docs/evidence', { recursive: true });
    writeFileSync(`docs/evidence/checkout-${label}.json`, `${JSON.stringify(report, null, 2)}\n`);
  }
} finally { await db.terminate(); await deleteApp(app); }
