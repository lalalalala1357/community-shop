export const matrixSizes = [1, 5, 10, 20, 50];
export function summarizeRequests(rows, count, integrity, limits) {
  if (rows.length !== count || count < 1) throw new Error('Incomplete request sample.');
  const times = rows.map(row => row.ms).sort((a, b) => a - b);
  if (times.some(value => !Number.isFinite(value) || value < 0)) throw new Error('Invalid timing sample.');
  const q = fraction => times[Math.max(0, Math.ceil(times.length * fraction) - 1)];
  const success = rows.filter(row => row.ok).length;
  const result = { count, success, failure: count - success, successRate: success / count, failureRate: (count - success) / count, timeout: rows.filter(row => ['TimeoutError', 'AbortError'].includes(row.code)).length, http5xx: rows.filter(row => row.status >= 500).length, p50Ms: q(.5), p95Ms: q(.95), p99Ms: q(.99), maxMs: times.at(-1), integrity };
  result.pass = success === count && integrity === true && result.timeout === 0 && result.p95Ms <= limits.p95Ms && result.p99Ms <= limits.p99Ms && result.maxMs <= limits.maxMs;
  return result;
}
export function evaluateMatrix(groups, limits) {
  const missing = [];
  for (let round = 1; round <= limits.rounds; round++) for (const count of matrixSizes) if (groups.filter(row => row.round === round && row.count === count).length !== 1) missing.push({ round, count });
  return { status: !missing.length && groups.every(row => row.pass === true) && groups.length === limits.rounds * matrixSizes.length ? 'PASS' : 'FAIL', missing, cloudTelemetry: 'PENDING', coldStartAndMultiInstance: 'PENDING', fullReleaseGo: false };
}
export async function cashAcceptance({ call, db, orderId, accessToken, adminToken, secondAdminToken, ordinaryToken, runId }) {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const read = async () => (await db.doc(`orders/${orderId}`).get()).data();
  let order = await read();
  check(order.paymentStatus === '未收款' && order.paymentMethod === '現金', 'New preorder cash defaults failed');
  const before = await call('adminCashReport', {}, adminToken);
  check(before.status === 200, 'Cash report authorization failed');
  const ready = await call('adminUpdateOrder', { orderId, expectedVersion: order.version, patch: { status: '可取貨' } }, adminToken);
  check(ready.status === 200, 'Ready-for-pickup failed'); order = await read();
  const sold = (await db.doc(`products/${order.productId}`).get()).data().soldCount;
  const due = order.totalAmount, tendered = due + 100;
  const data = { orderId, expectedVersion: order.version, operation: 'cashPickup', requestId: `${runId}-cash-a`, cashTendered: tendered, confirmCashReceived: true };
  for (const [patch, token, statuses] of [[{}, ordinaryToken, [403]], [{ cashTendered: due - 1 }, adminToken, [400]], [{ confirmCashReceived: false }, adminToken, [400]], [{ expectedVersion: order.version - 1 }, adminToken, [409]]]) check(statuses.includes((await call('adminUpdateOrder', { ...data, ...patch }, token)).status), 'Cash negative-control failed');
  const race = await Promise.all([call('adminUpdateOrder', data, adminToken), call('adminUpdateOrder', { ...data, requestId: `${runId}-cash-b` }, secondAdminToken)]);
  check(race.filter(row => row.status === 200).length === 1 && race.filter(row => row.status === 409).length === 1, 'Concurrent collection did not have one winner');
  const winner = race[0].status === 200 ? { data, token: adminToken } : { data: { ...data, requestId: `${runId}-cash-b` }, token: secondAdminToken };
  const retry = await call('adminUpdateOrder', winner.data, winner.token);
  check(retry.body.result?.alreadyProcessed === true && retry.body.result.changeAmount === 100, 'Cash replay/change failed');
  const paid = await read();
  check(paid.status === '已取貨' && paid.paymentStatus === '已收款' && paid.paidAmount === due && paid.cashReceived === tendered, 'Atomic collection and pickup failed');
  check((await db.doc(`products/${order.productId}`).get()).data().soldCount === sold, 'Payment incorrectly changed inventory');
  const summary = (await db.doc(`publicOrders/${orderId}`).get()).data();
  check(summary.status === paid.status && summary.paymentStatus === paid.paymentStatus && summary.paidAmount === due, 'Payment summary inconsistent');
  const lookup = await call('getOrder', { orderId, accessToken });
  check(lookup.body.result?.paymentStatus === paid.paymentStatus && lookup.body.result?.paidAmount === due && lookup.body.result?.paymentBy === undefined, 'Customer payment projection failed');
  check((await call('adminUpdateOrder', { ...data, expectedVersion: paid.version, requestId: `${runId}-cash-repeat` }, adminToken)).status === 400, 'Duplicate collection accepted');
  const cancelled = await call('adminUpdateOrder', { orderId, expectedVersion: paid.version, patch: { status: '已取消' } }, adminToken);
  check(cancelled.status === 200 && (await read()).paymentStatus === '需退款', 'Paid cancellation did not require refund');
  const pending = await call('adminCashReport', {}, adminToken);
  check(pending.body.result?.day === before.body.result.day, 'Cash test crossed accounting day; repeat in a stable isolated test window');
  check(pending.body.result.todayCollected - before.body.result.todayCollected === due && pending.body.result.pendingRefundAmount - before.body.result.pendingRefundAmount === due, 'Gross cash or pending-refund report failed');
  check(before.body.result.unpaidAmount - pending.body.result.unpaidAmount === due, 'Unpaid report failed');
  const refundData = { orderId, expectedVersion: (await read()).version, operation: 'cashRefund', requestId: `${runId}-refund`, confirmCashReturned: true };
  check((await call('adminUpdateOrder', { orderId, expectedVersion: refundData.expectedVersion, patch: { paymentStatus: '已退款' } }, adminToken)).status === 400, 'Forged refund accepted');
  check((await call('adminUpdateOrder', { ...refundData, confirmCashReturned: false }, adminToken)).status === 400, 'Unconfirmed refund accepted');
  check((await call('adminUpdateOrder', refundData, adminToken)).status === 200, 'Cash refund failed');
  check((await call('adminUpdateOrder', refundData, adminToken)).body.result?.alreadyProcessed === true, 'Refund replay failed');
  const refunded = await read();
  check(refunded.paidAmount === due && refunded.refundAmount === due && refunded.paymentAuditId === paid.paymentAuditId && refunded.paymentStatus === '已退款', 'Original receipt was lost during refund');
  const final = await call('adminCashReport', {}, adminToken);
  check(final.body.result?.day === before.body.result.day && final.body.result.todayCollected - before.body.result.todayCollected === due && final.body.result.todayRefunded - before.body.result.todayRefunded === due, 'Separate cash/refund report failed');
  const audits = (await db.collection('orderAudit').where('orderId', '==', orderId).get()).docs.map(row => row.data());
  check(audits.filter(row => row.kind === 'payment').length === 1 && audits.filter(row => row.kind === 'refund').length === 1, 'Duplicate financial audit');
  return { status: 'PASS', cashDefault: true, insufficientRejected: true, versionConflict: true, concurrentAdmins: true, idempotentCashAndRefund: true, paidAmountIsDue: true, stockNotDeductedAgain: true, customerProjection: true, receiptRetained: true, grossCashAndRefundSeparate: true, audit: true };
}
