import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerificationFlow } from '../../js/services/phone-verification-core.js';

test('missing or disabled SMS provider never pretends to verify a phone', async () => {
  for (const options of [{ enabled: false }, { enabled: true }]) {
    const flow = createVerificationFlow({ ...options, queryOrders: () => { throw new Error('must not query'); } });
    await assert.rejects(flow.send('0912345678'), /尚未啟用/);
    await assert.rejects(flow.confirm({}, '123456'), /尚未啟用/);
  }
});
test('invalid OTP or rejected provider confirmation cannot reach order query', async () => {
  let queries = 0;
  const flow = createVerificationFlow({ enabled: true, provider: { send() {}, confirm: async () => { throw new Error('verification rejected'); } }, queryOrders: () => { queries++; } });
  await assert.rejects(flow.confirm({}, 'yes'), /六位數/);
  await assert.rejects(flow.confirm({}, '123456'), /verification rejected/);
  assert.equal(queries, 0);
});
test('verification abstraction normalizes input and delegates server authorization', async () => {
  const calls = [];
  const flow = createVerificationFlow({ enabled: true, provider: { send: async phone => { calls.push(phone); return 'test-only-challenge'; }, confirm: async () => calls.push('provider') }, queryOrders: async () => { calls.push('server'); return []; } });
  const challenge = await flow.send('0912-345-678');
  await flow.confirm(challenge, '123456');
  assert.deepEqual(calls, ['+886912345678', 'provider', 'server']);
});
