import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldPath } from 'firebase-admin/firestore';
import { createCommerce } from '../functions/src/commerce.js';

if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('This migration runner is emulator-only; production execution is not allowed.');
const apply = process.argv.includes('--apply-emulator');
const app = initializeApp({ projectId: 'demo-community-shop' }, 'emulator-backfill');
const db = getFirestore(app);
const service = createCommerce(db);
const counts = { wishes: 0, orders: 0 };
try {
  for (const collectionName of ['wishes', 'orders']) {
    let cursor;
    do {
      let query = db.collection(collectionName).orderBy(FieldPath.documentId()).limit(100);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      for (const row of page.docs) {
        counts[collectionName] += 1;
        if (apply) {
          if (collectionName === 'wishes') await service.syncWish(row.id);
          else await service.reconcileOrder(row.id, { uid: 'emulator-migration', token: { admin: true } });
        }
      }
      cursor = page.size === 100 ? page.docs.at(-1) : null;
    } while (cursor);
  }
  console.log(JSON.stringify({ mode: apply ? 'apply-emulator' : 'dry-run', ...counts }));
} finally { await db.terminate(); await deleteApp(app); }
