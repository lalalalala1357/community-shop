import { productionProject, validateStaging } from './staging-config.js';

export const functionNames = ['adminAuthorize', 'adminCashReport', 'adminIssueOrderAccess', 'adminReconcileOrder', 'adminUpdateOrder', 'commerceStatus', 'createOrder', 'createWish', 'createWishlist', 'getOrder', 'listPublicWishes', 'ordersByVerifiedPhone', 'projectWish', 'resolveOrderRequest', 'retail', 'voteWish'];
export function assertCloudEnvironment(env = process.env) {
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FUNCTIONS_EMULATOR']) if (env[key]) throw new Error('Cloud operation cannot use Emulator environment variables.');
}
export function validateOperations(config, ops, action) {
  validateStaging(config);
  if (ops?.environment !== 'staging' || ops.projectId !== config.firebase.projectId) throw new Error('Operations approval must match the isolated staging project.');
  const requireFlag = (section, key) => { if (ops[section]?.[key] !== true) throw new Error(`Pending ${section}.${key}`); };
  for (const key of ['existingProjectConfirmed', 'syntheticOnly', 'firestoreLocationConfirmed']) requireFlag('inventory', key);
  if (!Number.isFinite(Date.parse(ops.inventory.checkedAt))) throw new Error('A dated project inventory is required.');
  requireFlag('approvals', 'billing');
  if (!/^[A-Z]{3}$/.test(ops.budget?.currency || '') || ![ops.budget.monthlyLimit, ops.budget.testRunLimit].every(value => Number.isFinite(value) && value > 0) || ops.budget.testRunLimit > ops.budget.monthlyLimit || !Array.isArray(ops.budget.alertRecipients) || !ops.budget.alertRecipients.length || ops.budget.alertRecipients.some(value => typeof value !== 'string' || !value.trim())) throw new Error('Approved budget and alert recipients are required; alerts are not a spending cap.');
  requireFlag('readiness', 'cloudIam');
  requireFlag('readiness', 'budgetAlerts');
  if (['functions', 'rules', 'indexes'].includes(action)) {
    requireFlag('approvals', 'deploy'); requireFlag('readiness', 'maintenanceClosed');
    if (action === 'functions') for (const key of ['auth', 'appCheck', 'secret', 'rules', 'indexes']) requireFlag('readiness', key);
    if (action === 'indexes') { requireFlag('approvals', 'indexes'); if (!ops.approvedIndexesFile) throw new Error('Reviewed and merged staging indexes file required.'); }
  } else if (['acceptance', 'activate'].includes(action)) {
    requireFlag('approvals', 'writeTestData'); requireFlag('approvals', 'openStaging');
    for (const key of ['auth', 'appCheck', 'secret', 'rules', 'indexes', 'functionsHealthy']) requireFlag('readiness', key);
    requireFlag('readiness', 'monitoring');
    if (action === 'activate') requireFlag('readiness', 'maintenanceClosed');
    if (!ops.evidence?.deploymentVersion) throw new Error('Verified deployment version required.');
    if (action === 'acceptance') {
      requireFlag('approvals', 'performanceThresholds');
      const load = ops.load;
      if (!Number.isSafeInteger(load?.dailyOrders) || load.dailyOrders < 1 || load.dailyOrders >= 9999 || !Number.isSafeInteger(load.peakConcurrent) || load.peakConcurrent < 1 || load.peakConcurrent > 50 || !Number.isSafeInteger(load.peakOrdersPerMinute) || load.peakOrdersPerMinute < 1 || load.peakOrdersPerMinute > 60) throw new Error('Verified demand must fit this matrix and existing daily/shared-IP limits; otherwise review capacity first.');
      const limits = ops.performance;
      if (!Number.isSafeInteger(limits?.rounds) || limits.rounds < 3 || limits.rounds > 10 || ![limits.p95Ms, limits.p99Ms, limits.maxMs].every(value => Number.isFinite(value) && value > 0) || limits.p95Ms > limits.p99Ms || limits.p99Ms > limits.maxMs || limits.maxMs > 60000) throw new Error('Approved performance thresholds and 3-10 rounds required.');
    }
  } else throw new Error('Unknown staging operation.');
  return ops;
}
export function authorizeCloud(config, ops, action, env = process.env) {
  assertCloudEnvironment(env); validateOperations(config, ops, action);
  if (env.CLOUD_OPERATION_AUTHORIZED !== config.firebase.projectId) throw new Error('Explicit project authorization required; environment flags do not replace human approval.');
}
export function deploymentCommands(projectId, phase, configFile) {
  if (!['functions', 'rules', 'indexes'].includes(phase) || projectId === productionProject || projectId.startsWith('demo-')) throw new Error('Only isolated staging deployment phases are allowed.');
  const groups = phase === 'functions' ? [functionNames.slice(0, 8), functionNames.slice(8)].map(names => names.map(name => `functions:commerce:${name}`).join(',')) : [phase === 'rules' ? 'firestore:rules' : 'firestore:indexes'];
  return groups.map(target => ['deploy', '--project', projectId, '--config', configFile, '--only', target, '--non-interactive']);
}
export function standaloneFunctionsLock(lock, pkg) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.functions) throw new Error('Expected workspace lockfile v3.');
  const packages = { '': { name: pkg.name, dependencies: pkg.dependencies, engines: pkg.engines } };
  for (const [path, entry] of Object.entries(lock.packages)) if (path.startsWith('node_modules/') && !entry.dev && !entry.link) packages[path] = entry;
  return { name: pkg.name, lockfileVersion: 3, requires: true, packages };
}
