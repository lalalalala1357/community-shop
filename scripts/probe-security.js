import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { validateStaging } from './staging-config.js';

const emulator = process.argv.includes('--emulator');
const file = process.argv.find(arg => arg.endsWith('.json'));
let projectId, origin;
if (emulator) { projectId = 'demo-community-shop'; origin = 'http://127.0.0.1:8088'; }
else {
  if (!file || process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Supply staging config without emulator variables.');
  projectId = validateStaging(JSON.parse(readFileSync(file, 'utf8'))).firebase.projectId;
  if (process.env.CLOUD_OPERATION_AUTHORIZED !== projectId || !process.env.RULES_PROBE_APP_CHECK_TOKEN) throw new Error('Explicit staging authorization and a valid App Check token are required. Production is forbidden.');
  origin = 'https://firestore.googleapis.com';
}
const base = `${origin}/v1/projects/${projectId}/databases/(default)/documents`;
const sessions = [{ name: 'anonymous', token: null }, ...(process.env.RULES_PROBE_USER_TOKEN ? [{ name: 'ordinary-existing-session', token: process.env.RULES_PROBE_USER_TOKEN }] : [])];
const watch = process.argv.includes('--watch');
const rounds = watch ? 41 : 1;
for (let round = 0; round < rounds; round++) {
  for (const session of sessions) {
    const headers = { 'Content-Type': 'application/json', ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}), ...(process.env.RULES_PROBE_APP_CHECK_TOKEN ? { 'X-Firebase-AppCheck': process.env.RULES_PROBE_APP_CHECK_TOKEN } : {}) };
    const positive = await fetch(`${base}/products`, { headers });
    if (!positive.ok) throw new Error(`Public product positive-control failed (${positive.status}); denial results would be inconclusive.`);
    const id = `rc1-security-probe-${randomUUID()}`;
    const probes = [
      ['GET', 'orders'], ['GET', 'publicOrders'], ['GET', 'wishes'], ['GET', 'adminUsers'],
      ['GET', 'orderAccess'], ['GET', 'orderRequests'], ['GET', 'commerceRuntime'],
      ['PATCH', `orders/${id}`], ['PATCH', `publicOrders/${id}`],
      ['PATCH', `adminUsers/${id}`], ['PATCH', 'commerceRuntime/checkout']
    ];
    for (const [method, path] of probes) {
      // An unexpectedly permissive deployment can leave only synthetic probe IDs.
      // The maintenance write is a safe close, never an open operation.
      const body = path === 'commerceRuntime/checkout' ? { fields: { acceptingOrders: { booleanValue: false } } } : { fields: { rc1Probe: { booleanValue: true } } };
      const response = await fetch(`${base}/${path}`, { method, headers, ...(method === 'PATCH' ? { body: JSON.stringify(body) } : {}) });
      const result = await response.json();
      if (response.status !== 403 || result.error?.status !== 'PERMISSION_DENIED') throw new Error(`STOP RELEASE: ${session.name} ${method} ${path} did not produce permission-denied (${response.status}). Keep maintenance closed; inspect synthetic probe IDs.`);
    }
    console.log(JSON.stringify({ at: new Date().toISOString(), projectId, session: session.name, round, denied: probes.length, publicRead: true }));
  }
  if (round + 1 < rounds) await new Promise(done => setTimeout(done, 15000));
}
if (!process.env.RULES_PROBE_USER_TOKEN) console.log('PENDING: existing ordinary-user session was not supplied; anonymous checks alone are not full acceptance.');
