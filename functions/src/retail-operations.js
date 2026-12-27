import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { fail, hash, documentId, text, publicOrder, publicWish } from './domain.js';
import { minor, count, dateISO } from './retail-core.js';
import { storeOf } from './authorization.js';
import { moneyCents, cashStatistics } from './payment-core.js';
import { balanceId } from './stock-ledger.js';
import { pack, unpack, backupCollections } from './backup-codec.js';

export const operationActions = ['backup.begin', 'backup.end', 'stock.get', 'notification.create', 'notification.mark', 'reports.period', 'inventory.audit', 'stock.transfer', 'backup.page', 'backup.restore.start', 'backup.restore.chunk', 'backup.restore.finish', 'maintenance.pruneRates', 'privacy.decide'];
const stamp = () => FieldValue.serverTimestamp();
export function createOperations(db, { now, mutate, permit }) {
  async function globalOwner(auth, storeId) {
    const user = await permit(auth, 'backup.export', storeId);
    if (!user.storeIds.includes('*')) fail('permission-denied', '完整備份需要全店管理權限');
  }
  function restoreTarget(id) {
    if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || !db.projectId.startsWith('demo-') || !/^demo-[a-z0-9-]{3,60}$/.test(id || '') || id === db.projectId) fail('failed-precondition', '還原演練僅限另一個空白的本機 demo 資料庫，不能覆蓋來源或正式資料');
    const name = `restore-${id}`;
    const app = getApps().find(app => app.name === name) || initializeApp({ projectId: id }, name);
    return getFirestore(app);
  }
  return async function run(action, data, auth) {
    const storeId = documentId(data.storeId || 'main');
    if (action === 'stock.get') {
      await permit(auth, 'inventory.manage', storeId);
      const productId = documentId(data.productId), row = (await db.doc(`stockBalances/${balanceId(storeId, productId)}`).get()).data();
      return { productId, ...(row || {}), version: row?.version || 0 };
    }
    if (action === 'backup.begin' || action === 'backup.end') {
      await globalOwner(auth, storeId);
      const ref = db.doc('maintenanceLocks/global'), id = documentId(data.backupId || data.requestId);
      if (action === 'backup.end') {
        await db.runTransaction(async tx => { const lock = (await tx.get(ref)).data(); if (lock?.ownerUid !== auth.uid || lock.backupId !== id) fail('permission-denied', '備份鎖不屬於此操作'); tx.update(ref, { active: false, finishedAt: stamp() }); });
        return { released: true, acceptingOrders: false };
      }
      await db.runTransaction(async tx => {
        const [lockSnap, runtime] = await tx.getAll(ref, db.doc('commerceRuntime/checkout'));
        const lock = lockSnap.data(), until = lock?.leaseUntil?.toDate?.() || new Date(0);
        if (runtime.data()?.acceptingOrders === true) fail('failed-precondition', '請先暫停全部門市新接單，再開始備份');
        if (lock?.active && until > now() && (lock.ownerUid !== auth.uid || lock.backupId !== id)) fail('failed-precondition', '另一筆備份正在進行');
        tx.set(ref, { active: true, ownerUid: auth.uid, backupId: id, ready: false, startedAt: stamp(), leaseUntil: new Date(now().getTime() + 120000) });
      });
      const renew = async (ready = false) => db.runTransaction(async tx => { const lock = (await tx.get(ref)).data(); if (!lock?.active || lock.ownerUid !== auth.uid || lock.backupId !== id || !lock.leaseUntil?.toDate || lock.leaseUntil.toDate() <= now()) fail('unavailable', '備份租約已失效，請重新開始'); tx.update(ref, { ready, leaseUntil: new Date(now().getTime() + 120000) }); });
      // Rebuild derived wish summaries after original writers are frozen.
      let cursor = null;
      do {
        let q = db.collection('wishes').orderBy(FieldPath.documentId()).limit(10);
        if (cursor) q = q.startAfter(cursor);
        const page = await q.get(), batch = db.batch();
        page.docs.forEach(row => batch.set(db.doc(`publicWishes/${row.id}`), publicWish(row.id, row.data())));
        if (!page.empty) await batch.commit();
        await renew();
        cursor = page.size === 10 ? page.docs.at(-1) : null;
      } while (cursor);
      let publicCursor = null;
      do {
        let q = db.collection('publicWishes').orderBy(FieldPath.documentId()).limit(30).select();
        if (publicCursor) q = q.startAfter(publicCursor);
        const page = await q.get();
        if (!page.empty) {
          const originals = await db.getAll(...page.docs.map(row => db.doc(`wishes/${row.id}`))), batch = db.batch();
          originals.forEach((row, index) => { if (!row.exists) batch.delete(page.docs[index].ref); }); await batch.commit();
        }
        publicCursor = page.size === 30 ? page.docs.at(-1) : null;
      } while (publicCursor);
      await renew(true);
      return { backupId: id, projectId: db.projectId, collections: backupCollections, expiresInSeconds: 120 };
    }
    if (action === 'notification.create') return mutate(action, data, auth, 'notifications.manage', async tx => {
      const orderId = documentId(data.orderId), order = (await tx.get(db.doc(`orders/${orderId}`))).data();
      const profile = (await tx.get(db.doc(`stores/${storeId}`))).data();
      if (!order || storeOf(order) !== storeId) fail('permission-denied', '訂單不屬於此門市');
      const template = ({ ready: '您的預訂已可取貨', reminder: '提醒您尚有預訂待取貨', change: '您的預訂資訊已更新，請查詢訂單或聯絡店家' })[data.template];
      if (!template) fail('invalid-argument', '通知類型不正確');
      if (['ready', 'reminder'].includes(data.template) && !['可取貨', '部分取貨'].includes(order.status)) fail('failed-precondition', '訂單尚未可取貨，不能建立取貨通知');
      const id = documentId(data.requestId);
      tx.create(db.doc(`notificationJobs/${id}`), { storeId, orderId, template: data.template, status: 'pending',
        message: `${profile?.name || '店家'}：${template}。訂單 ${orderId}，${order.productName || ''}。取貨地點：${order.pickupLocation || profile?.pickupLocation || '請聯絡店家確認'}。`,
        phone: order.phone || '', lineId: order.lineId || '', channel: 'manual', attempts: 0, version: 1, createdAt: stamp() });
      return { id };
    });
    if (action === 'notification.mark') return mutate(action, data, auth, 'notifications.manage', async tx => {
      const ref = db.doc(`notificationJobs/${documentId(data.id)}`), old = (await tx.get(ref)).data();
      if (!old || storeOf(old) !== storeId || old.version !== data.expectedVersion) fail('aborted', '通知已變更');
      if (!['sent', 'failed', 'pending'].includes(data.status) || data.status === 'sent' && data.confirmSent !== true) fail('invalid-argument', '請確認通知已實際發送');
      tx.update(ref, { status: data.status, resultNote: text(data.note, '通知結果', 1000, data.status === 'failed'), handledBy: auth.uid, handledAt: stamp(), attempts: Number(old.attempts || 0) + (data.status === 'pending' ? 0 : 1), version: old.version + 1 }); return { id: data.id };
    });
    if (action === 'reports.period') {
      await permit(auth, 'reports.read', storeId);
      const start = new Date(dateISO(data.start, '開始日期', true)), end = new Date(dateISO(data.end, '結束日期', true));
      if (end <= start || end - start > 93 * 86400000) fail('invalid-argument', '報表區間需為 1 至 93 天');
      const readWindow = async (collection, field) => {
        const rows = await Promise.all([[start, end], [start.toISOString(), end.toISOString()]].map(([a, b]) => db.collection(collection).where(field, '>=', a).where(field, '<', b).limit(5001).get()));
        if (rows.some(snap => snap.size > 5000)) fail('resource-exhausted', '資料較多，請縮短報表區間');
        return [...new Map(rows.flatMap(snap => snap.docs.map(row => [row.id, { ...row.data(), id: row.id }]))).values()].filter(row => storeOf(row) === storeId);
      };
      const [orders, events, movements] = await Promise.all([readWindow('orders', 'createdAt'), readWindow('orderAudit', 'eventAt'), readWindow('stockMovements', 'createdAt')]);
      let collectedMinor = 0, refundedMinor = 0, orderAmountMinor = 0, purchaseCostMinor = 0, dataGaps = 0, knownCostOfGoodsMinor = 0;
      const products = new Map(), campaigns = new Map();
      for (const event of events) {
        if (!['payment', 'refund'].includes(event.kind) || event.method !== '現金') continue;
        try { if (event.kind === 'payment') collectedMinor += moneyCents(event.amount); else refundedMinor += moneyCents(event.amount); } catch { dataGaps++; }
      }
      for (const order of orders) {
        try { orderAmountMinor += moneyCents(order.totalAmount); } catch { dataGaps++; }
        let fallbackTotal = 0; try { fallbackTotal = moneyCents(order.totalAmount); } catch {}
        const lines = order.items || [{ productId: order.productId, name: order.productName, quantity: order.quantity, totalMinor: fallbackTotal }];
        for (const line of lines) {
          const key = line.productId || line.name, row = products.get(key) || { productId: line.productId || '', name: line.name || '', orderedQuantity: 0, cancelledQuantity: 0, refundedQuantity: 0, deliveredQuantity: 0, amountMinor: 0 };
          row.orderedQuantity += Number(line.quantity || 0); row.amountMinor += Number(line.totalMinor || 0);
          row.cancelledQuantity += Number(line.cancelledQuantity ?? (order.status === '已取消' ? line.quantity : 0)); row.refundedQuantity += Number(line.refundedQuantity || 0); row.deliveredQuantity += Number(line.deliveredQuantity ?? (order.pickupAt ? line.quantity : 0));
          products.set(key, row);
        }
        const campaignId = order.campaignId || '', batch = campaigns.get(campaignId) || { campaignId, orderCount: 0, amountMinor: 0 }; batch.orderCount++; batch.amountMinor += fallbackTotal; campaigns.set(campaignId, batch);
      }
      for (const move of movements) {
        if (move.kind === 'purchase-receipt' && Number.isSafeInteger(move.unitCostMinor)) purchaseCostMinor += move.unitCostMinor * move.quantity;
        if (move.kind === 'pickup') { if (Number.isSafeInteger(move.unitCostMinor)) knownCostOfGoodsMinor += move.unitCostMinor * -move.quantity; else dataGaps++; }
      }
      return { start: start.toISOString(), end: end.toISOString(), orderCount: orders.length, orderAmountMinor, collectedMinor, refundedMinor, netCashMinor: collectedMinor - refundedMinor, purchaseCostMinor, knownCostOfGoodsMinor, dataGaps,
        grossProfitMinor: null, profitNote: '現金淨收不等於毛利；成本、退貨與跨期資料未全部核對前不推算毛利。', products: [...products.values()], campaigns: [...campaigns.values()] };
    }
    if (action === 'inventory.audit') {
      await permit(auth, 'inventory.manage', storeId);
      const rows = []; let q = db.collection('products').orderBy(FieldPath.documentId()).limit(10);
      if (data.cursor) q = q.startAfter(documentId(data.cursor));
      const products = await q.get();
      for (const product of products.docs.filter(row => storeOf(row.data()) === storeId)) {
        const [single, carts, balance] = await Promise.all([
          db.collection('orders').where('productId', '==', product.id).limit(2001).get(),
          db.collection('orders').where('itemProductIds', 'array-contains', product.id).limit(2001).get(),
          db.doc(`stockBalances/${balanceId(storeId, product.id)}`).get()
        ]);
        if (single.size > 2000 || carts.size > 2000) { rows.push({ productId: product.id, name: product.data().name, incomplete: true }); continue; }
        let committed = 0;
        single.docs.forEach(row => { const value = row.data(); if (storeOf(value) === storeId && value.orderKind !== 'cart' && (value.status !== '已取消' || value.stockDisposition === 'awaiting-return')) committed += Number(value.quantity || 0); });
        carts.docs.forEach(row => { if (storeOf(row.data()) !== storeId) return; const line = row.data().items.find(item => item.productId === product.id); if (line) committed += line.quantity - line.cancelledQuantity - line.restockedQuantity; });
        rows.push({ productId: product.id, name: product.data().name, recorded: Number(product.data().soldCount || 0), computed: committed, difference: Number(product.data().soldCount || 0) - committed, onHand: balance.data()?.onHand ?? null, tracking: balance.data()?.tracking === true });
      }
      return { items: rows, cursor: products.size === 10 ? products.docs.at(-1).id : null, repairsApplied: false };
    }
    if (action === 'stock.transfer') {
      const targetStore = documentId(data.targetStoreId), targetProductId = documentId(data.targetProductId), productId = documentId(data.productId);
      await permit(auth, 'inventory.manage', targetStore);
      if (targetStore === storeId) fail('invalid-argument', '請選擇不同門市');
      return mutate(action, data, auth, 'inventory.manage', async tx => {
        const refs = [db.doc(`products/${productId}`), db.doc(`products/${targetProductId}`), db.doc(`stockBalances/${balanceId(storeId, productId)}`), db.doc(`stockBalances/${balanceId(targetStore, targetProductId)}`)];
        const [a, b, from, to] = await tx.getAll(...refs);
        if (!a.exists || !b.exists || storeOf(a.data()) !== storeId || storeOf(b.data()) !== targetStore || !a.data().sku || a.data().sku !== b.data().sku) fail('failed-precondition', '調貨商品需為兩門市相同商品編號');
        const quantity = count(data.quantity), source = from.data(), target = to.data();
        if (!source?.tracking || source.onHand < quantity || data.confirmTransferred !== true) fail('failed-precondition', '請核對來源庫存並確認實物已完成調貨');
        const reason = text(data.reason, '調貨說明', 500, true);
        tx.update(refs[2], { onHand: source.onHand - quantity, version: Number(source.version || 0) + 1, updatedAt: stamp() });
        tx.set(refs[3], { storeId: targetStore, productId: targetProductId, productName: b.data().name, onHand: Number(target?.onHand || 0) + quantity, tracking: true, unitCostMinor: !Number(target?.onHand || 0) ? source.unitCostMinor ?? null : Number.isSafeInteger(target?.unitCostMinor) && Number.isSafeInteger(source.unitCostMinor) ? Number((BigInt(target.onHand) * BigInt(target.unitCostMinor) + BigInt(quantity) * BigInt(source.unitCostMinor)) / BigInt(target.onHand + quantity)) : null, version: Number(target?.version || 0) + 1, updatedAt: stamp() });
        for (const [id, sku, sign] of [[storeId, productId, -1], [targetStore, targetProductId, 1]]) tx.create(db.doc(`stockMovements/${hash(`transfer:${data.requestId}:${id}`)}`), { storeId: id, productId: sku, quantity: sign * quantity, kind: 'store-transfer', targetStoreId: targetStore, sourceStoreId: storeId, reason, actorUid: auth.uid, createdAt: stamp() });
        return { transferred: quantity };
      });
    }
    if (action === 'backup.page') {
      await globalOwner(auth, storeId);
      if (!backupCollections.includes(data.collection)) fail('invalid-argument', '備份資料類型不正確');
      await db.runTransaction(async tx => {
        const ref = db.doc('maintenanceLocks/global'), lock = (await tx.get(ref)).data();
        if (!lock?.active || !lock.ready || lock.ownerUid !== auth.uid || lock.backupId !== data.backupId || !lock.leaseUntil?.toDate || lock.leaseUntil.toDate() <= now()) fail('failed-precondition', '備份鎖已失效，請重新開始備份');
        tx.update(ref, { leaseUntil: new Date(now().getTime() + 120000) });
      });
      let q = db.collection(data.collection).orderBy(FieldPath.documentId()).limit(3);
      if (data.cursor) q = q.startAfter(String(data.cursor));
      const rows = await q.get();
      return { format: 'community-shop-backup-v1', projectId: db.projectId, collection: data.collection, items: rows.docs.map(row => ({ path: row.ref.path, data: pack(row.data()) })), cursor: rows.size === 3 ? rows.docs.at(-1).id : null,
        collections: backupCollections, exportedAt: now().toISOString(), authIncluded: false, secretsIncluded: false };
    }
    if (action.startsWith('backup.restore.')) {
      await globalOwner(auth, storeId);
      const target = restoreTarget(data.targetProjectId), controlRef = target.doc('restoreControl/active'), jobId = documentId(data.jobId || data.requestId);
      if (action === 'backup.restore.start') {
        const control = await controlRef.get();
        if (control.exists) { if (control.data().jobId === jobId && control.data().actorUid === auth.uid) return { jobId, count: control.data().count }; fail('failed-precondition', '還原目標已有演練，請使用另一個空白 demo 專案'); }
        for (const collection of await target.listCollections()) if (!(await collection.limit(1).get()).empty) fail('failed-precondition', '還原目標必須是空白資料庫');
        await controlRef.create({ jobId, actorUid: auth.uid, sourceProjectId: db.projectId, status: 'loading', count: 0, createdAt: stamp() }); return { jobId, count: 0 };
      }
      return target.runTransaction(async tx => {
        const control = (await tx.get(controlRef)).data();
        if (!control || control.jobId !== jobId || control.actorUid !== auth.uid || control.status !== 'loading') fail('failed-precondition', '還原演練狀態不正確');
        if (action === 'backup.restore.finish') {
          if (control.count !== data.expectedCount) fail('failed-precondition', '還原筆數與備份不符');
          tx.set(target.doc('commerceRuntime/checkout'), { acceptingOrders: false }, { merge: true });
          tx.update(controlRef, { status: 'complete', finishedAt: stamp() });
          return { restored: control.count, maintenanceClosed: true, targetProjectId: data.targetProjectId, authIncluded: false, secretsIncluded: false };
        }
        if (!Array.isArray(data.items) || !data.items.length || data.items.length > 3) fail('invalid-argument', '每批還原 1 至 3 筆');
        const requestId = documentId(data.requestId), chunkRef = target.doc(`restoreChunks/${requestId}`), previous = await tx.get(chunkRef), fingerprint = hash(JSON.stringify(data.items));
        if (previous.exists) { if (previous.data().fingerprint !== fingerprint) fail('already-exists', '還原識別碼已使用'); return { count: control.count }; }
        const seen = new Set(), records = [];
        for (const item of data.items) {
          const parts = String(item.path).split('/');
          if (parts.length !== 2 || !backupCollections.includes(parts[0]) || !parts[1] || seen.has(item.path)) fail('invalid-argument', '備份路徑不正確或重複');
          seen.add(item.path); const ref = target.doc(item.path);
          if ((await tx.get(ref)).exists) fail('already-exists', '目標已存在相同資料，拒絕覆蓋');
          records.push({ ref, value: unpack(item.data, target) });
        }
        records.forEach(row => tx.create(row.ref, row.value));
        tx.create(chunkRef, { fingerprint }); tx.update(controlRef, { count: control.count + records.length }); return { count: control.count + records.length };
      });
    }
    if (action === 'maintenance.pruneRates') {
      await globalOwner(auth, storeId);
      const rows = await db.collection('commerceRateLimits').where('expiresAt', '<=', now()).limit(100).get();
      if (data.apply !== true) return { dryRun: true, candidates: rows.size };
      let deleted = 0;
      await db.runTransaction(async tx => {
        deleted = 0;
        const current = rows.empty ? [] : await tx.getAll(...rows.docs.map(row => row.ref));
        current.forEach(row => { if (row.exists && row.data().expiresAt?.toDate && row.data().expiresAt.toDate() <= now()) { tx.delete(row.ref); deleted++; } });
      });
      return { deleted, financialDataDeleted: false };
    }
    if (action === 'privacy.decide') return mutate(action, data, auth, 'staff.manage', async tx => {
      const ref = db.doc(`privacyRequests/${documentId(data.id)}`), old = (await tx.get(ref)).data();
      if (!old || old.storeId !== storeId || old.status !== 'pending') fail('failed-precondition', '申請已處理');
      if (!['resolved', 'rejected'].includes(data.status)) fail('invalid-argument', '處理狀態不正確');
      tx.update(ref, { status: data.status, note: text(data.note, '處理說明', 1000, true), decidedBy: auth.uid, decidedAt: stamp() });
      return { id: data.id, financialRecordsPreserved: true };
    });
    fail('invalid-argument', '不支援的營運操作');
  };
}
