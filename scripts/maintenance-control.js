import { readFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { validateStaging } from './staging-config.js';

const args = process.argv.slice(2);
const emulator = args.includes('--emulator');
const file = args.find(arg => arg.endsWith('.json'));
const acceptingOrders = args.includes('--open');
const apply = args.includes('--apply');
let projectId;
if (emulator) {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8088') throw new Error('Fixed loopback Emulator required.');
  projectId = 'demo-community-shop';
} else {
  if (process.env.FIRESTORE_EMULATOR_HOST || !file) throw new Error('Supply completed staging config, without emulator variables.');
  projectId = validateStaging(JSON.parse(readFileSync(file, 'utf8'))).firebase.projectId;
  if (process.env.CLOUD_OPERATION_AUTHORIZED !== projectId) throw new Error('Explicit operator authorization required: CLOUD_OPERATION_AUTHORIZED=staging-project-id.');
}
if (!apply) { console.log(JSON.stringify({ dryRun: true, projectId, acceptingOrders, path: 'commerceRuntime/checkout' })); }
else {
  const app = initializeApp({ projectId });
  const db = getFirestore(app);
  try {
    await db.doc('commerceRuntime/checkout').set({ acceptingOrders, updatedAt: FieldValue.serverTimestamp() });
    console.log(JSON.stringify({ projectId, acceptingOrders: (await db.doc('commerceRuntime/checkout').get()).data().acceptingOrders }));
  } finally { await db.terminate(); await deleteApp(app); }
}
