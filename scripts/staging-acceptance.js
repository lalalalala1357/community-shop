import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { validateStaging } from './staging-config.js';
import { authorizeCloud } from './staging-release-core.js';
import { matrixSizes, summarizeRequests, evaluateMatrix, cashAcceptance } from './staging-acceptance-core.js';

if (!process.argv[2] || !process.argv[3]) throw new Error('Staging configuration and operations approval are required.');
const config = validateStaging(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const ops = JSON.parse(readFileSync(process.argv[3], 'utf8'));
authorizeCloud(config, ops, 'acceptance');
const projectId = config.firebase.projectId;
if (!process.env.STAGING_APP_CHECK_TOKEN || !process.env.STAGING_ADMIN_ID_TOKEN || !process.env.STAGING_SECOND_ADMIN_ID_TOKEN || !process.env.STAGING_ORDINARY_ID_TOKEN) throw new Error('App Check and two distinct admin/ordinary Auth tokens required. Never print tokens or commit them.');
const app = initializeApp({ projectId });
const db = getFirestore(app);
const runId = `rc3-${randomUUID()}`;
const report = { status: 'RUNNING', projectId, region: config.region, runId, at: new Date().toISOString(), deploymentVersion: ops.evidence.deploymentVersion, approvedDemand: ops.load, thresholds: ops.performance, coldStart: 'PENDING: collect cloud logs separately', multiInstance: 'PENDING', firestoreReads: null, firestoreWrites: null, measuredCost: null, telemetryEvidence: ops.evidence, groups: [] };
const credentials = new Map();
const save = () => { mkdirSync('test-results', { recursive: true }); writeFileSync(`test-results/staging-${runId}.json`, JSON.stringify(report, null, 2)); };
async function call(name, data, token, appCheck = process.env.STAGING_APP_CHECK_TOKEN) {
  const response = await fetch(`https://${config.region}-${projectId}.cloudfunctions.net/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(appCheck ? { 'X-Firebase-AppCheck': appCheck } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ data }), signal: AbortSignal.timeout(60000) });
  return { status: response.status, body: await response.json() };
}
try {
  if ((await db.doc('commerceRuntime/checkout').get()).data()?.acceptingOrders !== true) throw new Error('Staging checkout must be explicitly opened first. Runner never opens maintenance itself.');
  const identities = await Promise.all([process.env.STAGING_ADMIN_ID_TOKEN, process.env.STAGING_SECOND_ADMIN_ID_TOKEN].map(token => getAuth(app).verifyIdToken(token, true)));
  if (identities[0].uid === identities[1].uid) throw new Error('Two separate verified staging administrator accounts are required.');
  if (!(await call('adminAuthorize', {}, process.env.STAGING_ADMIN_ID_TOKEN)).body.result?.authorized) throw new Error('Admin authorization failed');
  if (!(await call('adminAuthorize', {}, process.env.STAGING_SECOND_ADMIN_ID_TOKEN)).body.result?.authorized) throw new Error('Second admin authorization failed');
  if ((await call('adminAuthorize', {}, process.env.STAGING_ORDINARY_ID_TOKEN)).status !== 403) throw new Error('Ordinary user bypassed admin authorization');
  if ((await call('commerceStatus', {})).body.result?.acceptingOrders !== true) throw new Error('Valid App Check status positive-control failed');
  for (const token of [null, 'invalid-app-check-token']) if (![401, 403].includes((await call('commerceStatus', {}, null, token)).status)) throw new Error('Missing or invalid App Check token was not rejected');
  for (let round = 1; round <= ops.performance.rounds; round++) for (const count of matrixSizes) {
    const productId = `${runId}-${round}-${count}`;
    const fixture = JSON.parse(readFileSync('config/staging-fixtures.json', 'utf8')).products['rc1-fixture'];
    await db.doc(`products/${productId}`).create({ ...fixture, name: `${runId} SYNTHETIC`, deadline: new Date(Date.now() + 86400000).toISOString() });
    const inputs = Array.from({ length: count }, (_, i) => ({ requestId: `${productId}-${i}`, accessToken: randomBytes(32).toString('base64url'), productId, quantity: 1, customerName: 'SYNTHETIC STAGING ONLY', phone: `09000${String(i).padStart(5, '0')}` }));
    const start = performance.now();
    const rows = await Promise.all(inputs.map(async input => {
      const started = performance.now();
      try { const response = await call('createOrder', input); return { ok: response.status === 200, status: response.status, ms: performance.now() - started, code: response.body.error?.status || null }; }
      catch (error) { return { ok: false, ms: performance.now() - started, code: error.name }; }
    }));
    const totalMs = performance.now() - start;
    // Do not resubmit ambiguous requests: wait for the original server execution.
    if (rows.some(row => !row.ok)) await new Promise(done => setTimeout(done, 185000));
    const requests = await db.getAll(...inputs.map(input => db.doc(`orderRequests/${input.requestId}`)));
    const ids = requests.filter(row => row.exists).map(row => row.data().orderId);
    const orders = ids.length ? await db.getAll(...ids.map(id => db.doc(`orders/${id}`))) : [];
    const summaries = ids.length ? await db.getAll(...ids.map(id => db.doc(`publicOrders/${id}`))) : [];
    const sold = (await db.doc(`products/${productId}`).get()).data().soldCount;
    const integrity = new Set(ids).size === ids.length && sold === ids.length && orders.every(row => row.exists && row.data().quantity === 1 && row.data().totalAmount === 13) && summaries.every(row => row.exists && row.data().totalAmount === 13 && row.data().phone === undefined);
    const group = { ...summarizeRequests(rows, count, integrity && ids.length === count, ops.performance), round, committed: ids.length, within60sPercent: 100 * rows.filter(row => row.ok && row.ms <= 60000).length / count, totalMs, sold, firstOrderId: ids[0], errors: rows.filter(row => !row.ok).map(row => row.code), retries: 'PENDING: Cloud transaction tracing required' };
    if (ids[0]) credentials.set(ids[0], inputs[0].accessToken);
    report.groups.push(group);
    console.log(JSON.stringify(group));
    save();
    if (!group.pass) throw new Error('Staging matrix correctness/performance threshold failed; keep fixtures and maintenance controls. Do not release.');
    const first = await call('createOrder', inputs[0]);
    if (first.body.result?.orderId !== ids[0]) throw new Error('Idempotent replay failed');
    const lookup = await call('getOrder', { orderId: ids[0], accessToken: inputs[0].accessToken });
    if (lookup.body.result?.totalAmount !== 13 || lookup.body.result?.phone !== undefined) throw new Error('Private query projection failed');
    if ((await call('getOrder', { orderId: ids[0], accessToken: randomBytes(32).toString('base64url') })).status !== 403) throw new Error('Wrong query credential accepted');
    if (count !== 50 || round !== ops.performance.rounds) await new Promise(done => setTimeout(done, 61000));
  }
  report.matrix = evaluateMatrix(report.groups, ops.performance);
  const firstOrderId = report.groups[0].firstOrderId;
  const firstOrder = (await db.doc(`orders/${firstOrderId}`).get()).data();
  const updated = await call('adminUpdateOrder', { orderId: firstOrderId, expectedVersion: firstOrder.version, patch: { quantity: 2 } }, process.env.STAGING_ADMIN_ID_TOKEN);
  if (updated.status !== 200 || (await db.doc(`publicOrders/${firstOrderId}`).get()).data().totalAmount !== 26 || (await db.doc(`products/${firstOrder.productId}`).get()).data().soldCount !== 2) throw new Error('Admin edit atomicity failed');
  const cancelled = await call('adminUpdateOrder', { orderId: firstOrderId, expectedVersion: updated.body.result.version, patch: { status: '已取消' } }, process.env.STAGING_ADMIN_ID_TOKEN);
  if (cancelled.status !== 200 || (await db.doc(`products/${firstOrder.productId}`).get()).data().soldCount !== 0) throw new Error('Admin cancellation inventory failed');
  const cashOrderId = report.groups.find(group => group.count === 5).firstOrderId;
  report.cash = await cashAcceptance({ call, db, orderId: cashOrderId, accessToken: credentials.get(cashOrderId), adminToken: process.env.STAGING_ADMIN_ID_TOKEN, secondAdminToken: process.env.STAGING_SECOND_ADMIN_ID_TOKEN, ordinaryToken: process.env.STAGING_ORDINARY_ID_TOKEN, runId });
  const wishId = `${runId}-wish`;
  if ((await call('createWish', { requestId: wishId, title: `${runId} synthetic wish`, customerName: 'SYNTHETIC', phone: '0900000001' })).status !== 200) throw new Error('Wish/Secret creation failed');
  const vote = await call('voteWish', { wishId, phone: '0900000002' });
  const repeat = await call('voteWish', { wishId, phone: '0900000002' });
  if (vote.body.result?.votes !== 2 || repeat.body.result?.alreadyVoted !== true) throw new Error('Private vote deduplication failed');
  const list = await call('listPublicWishes', {});
  if (list.status !== 200 || list.body.result.items.some(item => ['phone', 'voters', 'customerName'].some(key => key in item))) throw new Error('Wish API exposed private fields');
  report.additionalChecks = { appCheck: true, adminAuthorization: true, adminAtomicEditAndCancel: true, wishSecretAndPrivacy: true };
  report.status = 'AUTOMATED_CHECKS_PASS_MANUAL_EVIDENCE_PENDING'; save();
  console.log('Automated matrix/cash checks passed, not release GO. Cloud reads/writes/cost/cold/multi-instance, real devices, browser CRUD and backup/fault drills remain pending. Fixtures retained.');
} catch (error) {
  report.status = 'FAIL'; report.failure = 'Acceptance failed; inspect protected operator logs and retained synthetic fixtures.'; save(); throw error;
} finally {
  try {
    await db.doc('commerceRuntime/checkout').set({ acceptingOrders: false, updatedAt: FieldValue.serverTimestamp() });
    report.maintenanceClosed = (await db.doc('commerceRuntime/checkout').get()).data()?.acceptingOrders === false;
  } catch { report.maintenanceClosed = false; report.operatorAction = 'Close staging checkout immediately using the trusted maintenance tool.'; process.exitCode = 1; }
  try { save(); } finally { await db.terminate(); await deleteApp(app); }
}
