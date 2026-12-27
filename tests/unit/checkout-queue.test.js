import test from 'node:test';
import assert from 'node:assert/strict';
import { queueCheckout } from '../../functions/src/checkout-queue.js';

test('checkout queue serializes shared work and releases after failure', async () => {
  const db = {}, events = [];
  const results = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => queueCheckout(db, 'day', async () => {
    events.push(`start${i}`);
    await new Promise(done => setTimeout(done, 2));
    events.push(`end${i}`);
    if (i === 2) throw new Error('synthetic failure');
    return i;
  })));
  assert.deepEqual(events, Array.from({ length: 5 }, (_, i) => [`start${i}`, `end${i}`]).flat());
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 4);
  assert.equal(await queueCheckout(db, 'day', () => 7), 7);
});
test('queue is bounded and overflow never runs a rejected action', async () => {
  const db = {};
  let release;
  const gate = new Promise(done => { release = done; });
  const pending = Array.from({ length: 100 }, () => queueCheckout(db, 'day', () => gate));
  let ran = false;
  await assert.rejects(queueCheckout(db, 'day', () => { ran = true; }), error => error.code === 'unavailable');
  release();
  await Promise.all(pending);
  assert.equal(ran, false);
});
