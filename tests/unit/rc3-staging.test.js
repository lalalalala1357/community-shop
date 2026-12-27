import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { validateOperations, authorizeCloud, deploymentCommands, functionNames, standaloneFunctionsLock } from '../../scripts/staging-release-core.js';
import { summarizeRequests, evaluateMatrix, matrixSizes } from '../../scripts/staging-acceptance-core.js';
import { backupPlan } from '../../scripts/staging-backup-plan.js';
import { productionProject, validateStaging } from '../../scripts/staging-config.js';

const config = { environment: 'staging', firebase: { projectId: 'isolated-rc3-staging', apiKey: 'synthetic-public-key', authDomain: 'isolated-rc3-staging.firebaseapp.com', appId: 'synthetic-app-id' }, region: 'asia-east1', firestoreLocation: 'operator-verified', appCheckSiteKey: 'synthetic-public-key', adminUid: 'synthetic-owner', customerOrigin: 'https://customer.example.test', customerBaseUrl: 'https://customer.example.test/staging/', adminOrigin: 'https://admin.example.test' };
function approved() {
  const ops = JSON.parse(readFileSync('config/staging-operations.example.json', 'utf8'));
  ops.projectId = config.firebase.projectId; ops.inventory.checkedAt = new Date().toISOString();
  for (const section of ['inventory', 'approvals', 'readiness']) for (const [key, value] of Object.entries(ops[section])) if (typeof value === 'boolean') ops[section][key] = true;
  Object.assign(ops.budget, { monthlyLimit: 100, testRunLimit: 10, alertRecipients: ['synthetic@example.test'] });
  Object.assign(ops.load, { dailyOrders: 50, peakConcurrent: 20, peakOrdersPerMinute: 30 });
  ops.evidence.deploymentVersion = 'synthetic-local-proof'; ops.approvedIndexesFile = 'synthetic-reviewed-indexes.json';
  return ops;
}
test('staging operations fail closed on missing inventory, billing, approvals, readiness or capacity', () => {
  assert.throws(() => validateOperations(config, JSON.parse(readFileSync('config/staging-operations.example.json', 'utf8')), 'functions'));
  for (const action of ['functions', 'rules', 'indexes', 'activate', 'acceptance']) assert.equal(validateOperations(config, approved(), action).projectId, config.firebase.projectId);
  for (const [section, field] of [['inventory', 'existingProjectConfirmed'], ['approvals', 'billing'], ['approvals', 'writeTestData'], ['approvals', 'performanceThresholds'], ['readiness', 'appCheck'], ['readiness', 'rules']]) {
    const ops = approved(); ops[section][field] = false; assert.throws(() => validateOperations(config, ops, 'acceptance'));
  }
  for (const load of [{ peakConcurrent: 51 }, { dailyOrders: 9999 }, { peakOrdersPerMinute: 61 }]) { const ops = approved(); Object.assign(ops.load, load); assert.throws(() => validateOperations(config, ops, 'acceptance')); }
  for (const key of ['rules', 'indexes']) { const ops = approved(); ops.readiness[key] = false; assert.throws(() => validateOperations(config, ops, 'functions')); }
});
test('cloud authorization rejects wrong project and every Emulator environment before a client exists', () => {
  assert.throws(() => authorizeCloud(config, approved(), 'functions', {}));
  assert.throws(() => authorizeCloud(config, approved(), 'functions', { CLOUD_OPERATION_AUTHORIZED: productionProject }));
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FUNCTIONS_EMULATOR']) assert.throws(() => authorizeCloud(config, approved(), 'functions', { CLOUD_OPERATION_AUTHORIZED: config.firebase.projectId, [key]: 'true' }));
  assert.doesNotThrow(() => authorizeCloud(config, approved(), 'functions', { CLOUD_OPERATION_AUTHORIZED: config.firebase.projectId }));
});
test('deployment uses explicit project, bounded function targets and the installed Firebase CLI parser', () => {
  const require = createRequire(import.meta.url);
  const { getEndpointFilters } = require('../../node_modules/firebase-tools/lib/deploy/functions/functionsDeployHelper.js');
  const exports = [...readFileSync('functions/src/index.js', 'utf8').matchAll(/export const (\w+)\s*=/g)].map(row => row[1]).sort();
  assert.deepEqual([...functionNames].sort(), exports);
  const commands = deploymentCommands(config.firebase.projectId, 'functions', '/synthetic/firebase.json');
  const selected = [];
  for (const args of commands) {
    assert.ok(!args.includes('--force')); assert.ok(args.includes('--non-interactive'));
    assert.equal(args[args.indexOf('--project') + 1], config.firebase.projectId);
    const targets = getEndpointFilters({ only: args[args.indexOf('--only') + 1] }, [{ codebase: 'commerce' }]);
    assert.ok(targets.length <= 10); assert.ok(targets.every(row => row.codebase === 'commerce'));
    selected.push(...targets.map(row => row.idChunks.join('')));
  }
  assert.deepEqual(selected.sort(), exports);
  assert.throws(() => deploymentCommands(productionProject, 'functions', 'x'));
});
test('standalone deployment lockfile can be installed with npm offline dry-run without workspace/dev packages', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rc3-lock-'));
  try {
    const pkg = JSON.parse(readFileSync('functions/package.json', 'utf8'));
    const lock = standaloneFunctionsLock(JSON.parse(readFileSync('package-lock.json', 'utf8')), pkg);
    assert.equal(lock.packages['node_modules/firebase-tools'], undefined); assert.equal(lock.packages.functions, undefined);
    writeFileSync(resolve(dir, 'package.json'), JSON.stringify(pkg)); writeFileSync(resolve(dir, 'package-lock.json'), JSON.stringify(lock));
    const result = spawnSync('npm', ['ci', '--dry-run', '--ignore-scripts', '--offline', '--omit=dev', '--no-audit', '--no-fund'], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr); assert.equal(existsSync(resolve(dir, 'node_modules')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('performance reports do not pass on missing rounds, failures, timeouts, slow or inconsistent requests', () => {
  const limits = approved().performance;
  const row = summarizeRequests([{ ok: true, ms: 10, status: 200 }, { ok: true, ms: 20, status: 200 }], 2, true, limits);
  assert.equal(row.p50Ms, 10); assert.equal(row.p95Ms, 20); assert.equal(row.pass, true);
  for (const sample of [[{ ok: false, ms: 10, code: 'TimeoutError' }], [{ ok: true, ms: 60001 }]]) assert.equal(summarizeRequests(sample, 1, true, limits).pass, false);
  assert.equal(summarizeRequests([{ ok: true, ms: 10 }], 1, false, limits).pass, false);
  assert.equal(evaluateMatrix([], limits).status, 'FAIL');
  const groups = Array.from({ length: limits.rounds }, (_, round) => matrixSizes.map(count => ({ round: round + 1, count, pass: true }))).flat();
  assert.equal(evaluateMatrix(groups, limits).status, 'PASS'); assert.equal(evaluateMatrix(groups, limits).fullReleaseGo, false);
  assert.equal(evaluateMatrix([...groups, groups[0]], limits).status, 'FAIL');
});
test('backup plan only accepts separate restore targets and never executes commands', () => {
  const ops = { ...approved(), restoreProjectId: 'isolated-rc3-restore', backupPrefix: 'gs://synthetic-staging-backup/rc3-test', completedExportUri: 'gs://synthetic-staging-backup/rc3-test/completed-export' };
  const plan = backupPlan(config, ops); assert.equal(plan.neverExecutes, true);
  assert.equal(plan.commands[1][plan.commands[1].indexOf('--project') + 1], ops.restoreProjectId);
  for (const restoreProjectId of [config.firebase.projectId, productionProject, 'demo-community-shop', '']) assert.throws(() => backupPlan(config, { ...ops, restoreProjectId }));
  assert.throws(() => backupPlan(config, { ...ops, backupPrefix: 'gs://bucket/x;bad' }));
  assert.equal(backupPlan(config, { ...ops, completedExportUri: '' }).commands.length, 1);
  assert.equal(backupPlan(config, { ...ops, completedExportUri: ops.backupPrefix }).commands.length, 2);
  assert.throws(() => backupPlan(config, { ...ops, completedExportUri: 'gs://other-bucket/export' }));
});
test('staging cannot reuse the production site location or inject region environment values', () => {
  assert.throws(() => validateStaging({ ...config, adminOrigin: 'https://lalalalala1357.github.io' }));
  assert.throws(() => validateStaging({ ...config, customerOrigin: 'https://lalalalala1357.github.io', customerBaseUrl: 'https://lalalalala1357.github.io/community-shop/' }));
  assert.throws(() => validateStaging({ ...config, region: 'asia-east1\nSENSITIVE=value' }));
  assert.doesNotThrow(() => validateStaging({ ...config, region: 'europe-west12' }));
});
test('cloud tools with no input do not deploy, create, open or restore anything', () => {
  for (const script of ['deploy-staging.js', 'staging-backup-plan.js']) {
    const result = spawnSync(process.execPath, [`scripts/${script}`], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
    assert.notEqual(result.status, 0); assert.match(result.stderr, /required|Supply|staging/i);
  }
  const inventory = spawnSync(process.execPath, ['scripts/staging-inventory.js'], { encoding: 'utf8' });
  assert.equal(inventory.status, 0); assert.equal(JSON.parse(inventory.stdout).cloudChecked, false);
});
test('enabled staging bundles require separate verified activation but never change source configuration', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rc3-activate-'));
  try {
    const admin = resolve(dir, 'admin'); mkdirSync(resolve(admin, 'js'), { recursive: true }); mkdirSync(resolve(dir, 'js'));
    writeFileSync(resolve(dir, 'index.html'), '<main>synthetic</main>'); writeFileSync(resolve(admin, 'index.html'), '<main>synthetic admin</main>');
    writeFileSync(resolve(dir, 'js/commerce-config.js'), 'source-disabled');
    const configFile = resolve(dir, 'staging.json'), opsFile = resolve(dir, 'ops.json');
    writeFileSync(configFile, JSON.stringify(config)); writeFileSync(opsFile, JSON.stringify(approved()));
    const args = [resolve('scripts/prepare-staging.js'), configFile, opsFile, '--enable-commerce'];
    const env = { PATH: process.env.PATH, ADMIN_WORKSPACE: admin };
    assert.notEqual(spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' }).status, 0);
    const result = spawnSync(process.execPath, args, { cwd: dir, env: { ...env, CLOUD_OPERATION_AUTHORIZED: config.firebase.projectId }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(resolve(dir, 'test-results/staging/customer/js/commerce-config.js'), 'utf8'), /"enabled": true/);
    assert.equal(readFileSync(resolve(dir, 'js/commerce-config.js'), 'utf8'), 'source-disabled');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('deployment preparation builds an isolated locked artifact and apply without approval fails before cloud access', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rc3-deploy-'));
  try {
    const admin = resolve(dir, 'admin'); mkdirSync(admin); mkdirSync(resolve(dir, 'scripts'));
    for (const root of [dir, admin]) { cpSync('js', resolve(root, 'js'), { recursive: true }); cpSync('css', resolve(root, 'css'), { recursive: true }); cpSync('firestore.rules', resolve(root, 'firestore.rules')); }
    cpSync('scripts/check-contracts.js', resolve(dir, 'scripts/check-contracts.js'));
    cpSync('functions/src', resolve(dir, 'functions/src'), { recursive: true }); cpSync('functions/package.json', resolve(dir, 'functions/package.json')); cpSync('package-lock.json', resolve(dir, 'package-lock.json'));
    const configFile = resolve(dir, 'config.json'), opsFile = resolve(dir, 'ops.json');
    writeFileSync(configFile, JSON.stringify(config)); writeFileSync(opsFile, JSON.stringify(approved()));
    const args = [resolve('scripts/deploy-staging.js'), configFile, opsFile, 'functions'];
    const env = { PATH: process.env.PATH, ADMIN_WORKSPACE: admin };
    const dryRun = spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' });
    assert.equal(dryRun.status, 0, dryRun.stderr); assert.equal(existsSync(resolve(dir, 'test-results')), false);
    const prepare = spawnSync(process.execPath, [...args, '--prepare'], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(prepare.status, 0, prepare.stderr);
    const artifact = resolve(dir, 'test-results/staging/deployment');
    assert.equal(JSON.parse(readFileSync(resolve(artifact, 'manifest.json'), 'utf8')).notDeployed, true);
    assert.equal(readFileSync(resolve(artifact, `functions/.env.${config.firebase.projectId}`), 'utf8'), 'COMMERCE_REGION=asia-east1\n');
    assert.ok(existsSync(resolve(artifact, 'functions/package-lock.json')));
    const apply = spawnSync(process.execPath, [...args, '--apply'], { cwd: dir, env, encoding: 'utf8' });
    assert.notEqual(apply.status, 0); assert.match(apply.stderr, /Explicit project authorization required/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
