import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { validateStaging } from './staging-config.js';
import { authorizeCloud, validateOperations, deploymentCommands, standaloneFunctionsLock, functionNames } from './staging-release-core.js';

const [configPath, opsPath, phase] = process.argv.slice(2);
if (!configPath || !opsPath || !phase) throw new Error('Supply staging config, operations approval and functions/rules/indexes phase; default is dry-run.');
const config = validateStaging(JSON.parse(readFileSync(configPath, 'utf8')));
const ops = JSON.parse(readFileSync(opsPath, 'utf8'));
const output = resolve('test-results/staging/deployment');
const firebaseFile = resolve(output, 'firebase.json');
const commands = deploymentCommands(config.firebase.projectId, phase, firebaseFile);
const declaredFunctions = [...readFileSync('functions/src/index.js', 'utf8').matchAll(/export const (\w+)\s*=/g)].map(row => row[1]).sort();
if (JSON.stringify(declaredFunctions) !== JSON.stringify([...functionNames].sort())) throw new Error('Deployment targets differ from current Functions exports; review the release manifest.');
let pending;
try { validateOperations(config, ops, phase); } catch (error) { pending = error.message; }
console.log(JSON.stringify({ dryRun: !process.argv.includes('--apply'), projectId: config.firebase.projectId, phase, pending: pending || null, commands, automaticCheckoutOpen: false, automaticResourceCreation: false }));
if (process.argv.includes('--prepare') || process.argv.includes('--apply')) {
  if (pending) throw new Error(pending);
  if (!process.env.ADMIN_WORKSPACE) throw new Error('ADMIN_WORKSPACE required for shared-contract validation.');
  const contracts = spawnSync(process.execPath, ['scripts/check-contracts.js'], { stdio: 'inherit' });
  if (contracts.status !== 0) throw new Error('Shared frontend/admin contracts failed.');
  if (process.argv.includes('--apply')) authorizeCloud(config, ops, phase);
  mkdirSync(resolve(output, 'functions'), { recursive: true });
  cpSync('functions/src', resolve(output, 'functions/src'), { recursive: true });
  cpSync('functions/package.json', resolve(output, 'functions/package.json'));
  const pkg = JSON.parse(readFileSync('functions/package.json', 'utf8'));
  writeFileSync(resolve(output, 'functions/package-lock.json'), JSON.stringify(standaloneFunctionsLock(JSON.parse(readFileSync('package-lock.json', 'utf8')), pkg), null, 2));
  writeFileSync(resolve(output, `functions/.env.${config.firebase.projectId}`), `COMMERCE_REGION=${config.region}\n`);
  cpSync('firestore.rules', resolve(output, 'firestore.rules'));
  const firebase = { functions: [{ source: 'functions', codebase: 'commerce', runtime: 'nodejs22' }], firestore: { rules: 'firestore.rules' } };
  if (phase === 'indexes') {
    const indexes = JSON.parse(readFileSync(ops.approvedIndexesFile, 'utf8'));
    if (!Array.isArray(indexes.indexes) || !Array.isArray(indexes.fieldOverrides)) throw new Error('Reviewed indexes JSON must include indexes and fieldOverrides arrays.');
    writeFileSync(resolve(output, 'firestore.indexes.json'), JSON.stringify(indexes, null, 2));
    firebase.firestore.indexes = 'firestore.indexes.json';
  }
  writeFileSync(firebaseFile, JSON.stringify(firebase, null, 2));
  const hash = createHash('sha256');
  for (const file of [...readdirSync('functions/src').filter(name => name.endsWith('.js')).sort().map(name => `functions/src/${name}`), 'functions/package.json', 'firestore.rules', 'package-lock.json']) hash.update(file).update(readFileSync(file));
  const digest = hash.digest('hex');
  writeFileSync(resolve(output, 'manifest.json'), JSON.stringify({ projectId: config.firebase.projectId, phase, preparedAt: new Date().toISOString(), sourceDigest: digest, indexesDigest: phase === 'indexes' ? createHash('sha256').update(readFileSync(resolve(output, 'firestore.indexes.json'))).digest('hex') : null, notDeployed: true, completedCommands: 0 }, null, 2));
}
if (process.argv.includes('--apply')) {
  const app = initializeApp({ projectId: config.firebase.projectId }); const db = getFirestore(app);
  try {
    if ((await db.doc('commerceRuntime/checkout').get()).data()?.acceptingOrders !== false) throw new Error('Keep staging maintenance explicitly closed before deployment.');
    for (const args of commands) {
      const result = spawnSync(resolve('node_modules/.bin/firebase'), args, { stdio: 'inherit', cwd: output });
      if (result.status !== 0) throw new Error('Deployment phase failed; keep maintenance closed. No automatic rollback or checkout opening.');
      const manifest = JSON.parse(readFileSync(resolve(output, 'manifest.json'), 'utf8'));
      manifest.notDeployed = false; manifest.completedCommands++; manifest.lastCliSuccessAt = new Date().toISOString(); manifest.healthVerified = false;
      writeFileSync(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
    }
  } finally { await db.terminate(); await deleteApp(app); }
}
