import { stockCommitment, cancellationDisposition } from './inventory.js';
import { prepareCouponRelease } from './coupon-release.js';
import { assertWritable } from './maintenance-lock.js';
import { createCommerce } from './commerce.js';
import { cartTotal } from './retail-core.js';
import { createOperations, operationActions } from './retail-operations.js';
import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { fail, hash, sameHash, documentId, credential, phoneDigits, text, publicOrder, publicWish, taiwanDay, quantity, validateProduct } from './domain.js';
import { authorize, principal, roles, storeOf } from './authorization.js';
import { createCartService } from './cart-service.js';
import { count, minor, cashOnly, dateISO, profileInput, profileReady, publicStoreFields, serialize } from './retail-core.js';
import { moneyCents } from './payment-core.js';
import { validateImages } from './image-policy.js';
import { balanceId } from './stock-ledger.js';
import { shiftKey } from './cash-shifts.js';

const stamp = () => FieldValue.serverTimestamp();
const specs = {
  announcements: 'announcements.manage', wishes: 'wishes.manage', products: 'products.manage', campaigns: 'campaigns.manage', suppliers: 'suppliers.manage', purchases: 'purchases.manage',
  orders: 'orders.read', requests: 'requests.manage', notifications: 'notifications.manage', stock: 'inventory.manage', movements: 'inventory.manage',
  privacy: 'staff.manage', shifts: 'shifts.manage', coupons: 'coupons.manage', staff: 'staff.manage', customers: 'staff.manage'
};
const collections = { privacy: 'privacyRequests', purchases: 'purchaseOrders', requests: 'orderChangeRequests', notifications: 'notificationJobs', stock: 'stockBalances', movements: 'stockMovements', shifts: 'cashShifts', staff: 'adminUsers', customers: 'members' };
const realCollection = entity => collections[entity] || entity;
export { backupCollections } from './backup-codec.js';

export function createRetail(db, { now = () => new Date(), authAdmin } = {}) {
  const permit = (auth, cap, storeId) => authorize(db, auth, cap, storeId);
  const cart = createCartService(db, { authorize: permit, now });
  async function mutate(action, data, auth, cap, callback) {
    const storeId = documentId(data.storeId || 'main');
    const user = await permit(auth, cap, storeId);
    const requestId = documentId(data.requestId);
    const commandRef = db.doc(`retailRequests/${hash(`${auth.uid}:${action}:${requestId}`)}`);
    const fingerprint = hash(JSON.stringify({ ...data, requestId: undefined }));
    return db.runTransaction(async tx => {
      const previous = await tx.get(commandRef);
      if (previous.exists) {
        if (previous.data().fingerprint !== fingerprint) fail('already-exists', '此操作識別碼已使用，請重新核對');
        return previous.data().result;
      }
      await assertWritable(tx, db, now());
      const result = await callback(tx, storeId, user);
      tx.create(commandRef, { action, storeId, actorUid: auth.uid, fingerprint, result: serialize(result), createdAt: stamp() });
      return result;
    });
  }
  async function orderProof(tx, data, auth, allowMember = true) {
    const orderId = documentId(data.orderId), ref = db.doc(`orders/${orderId}`);
    const [order, access] = await tx.getAll(ref, db.doc(`orderAccess/${orderId}`));
    if (!order.exists) fail('permission-denied', '無法驗證這筆訂單');
    if (!(allowMember && auth?.uid && order.data().memberUid === auth.uid)) {
      credential(data.accessToken);
      if (!sameHash(access.data()?.tokenHash, hash(data.accessToken))) fail('permission-denied', '查詢碼不正確');
    }
    return { ref, order: order.data(), orderId };
  }
  async function publicProfile(storeId) {
    const snap = await db.doc(`stores/${storeId}`).get(), data = snap.data();
    if (!data) return { storeId, configured: false, paymentMethod: '現金' };
    return { storeId, configured: profileReady(data), acceptingOrders: data.acceptingOrders === true, policyVersion: data.policyVersion || 1,
      ...Object.fromEntries(publicStoreFields.filter(field => data[field] !== undefined).map(field => [field, data[field]])), paymentMethod: '現金' };
  }
  function staffDTO(entity, value, user) {
    if (entity !== 'orders') return value;
    if (user.role === 'purchaser') return { ...publicOrder(value), id: value.id, version: value.version, productName: value.productName };
    if (user.role === 'cashier') { const { adminNote, memberUid, customerId, ...safe } = value; return safe; }
    return value;
  }
  async function list(data, auth) {
    const entity = data.entity;
    if (!specs[entity]) fail('invalid-argument', '資料類型不正確');
    const storeId = documentId(data.storeId || 'main');
    let cap = specs[entity];
    const user = await principal(db, auth);
    if (entity === 'requests' && user.capabilities.includes('requests.read')) cap = 'requests.read';
    if (entity === 'notifications' && user.capabilities.includes('notifications.read')) cap = 'notifications.read';
    await permit(auth, cap, storeId);
    const pageSize = 20, rows = []; let cursor = data.cursor ? documentId(data.cursor) : null, scanned = 0, more = true;
    while (rows.length < pageSize && scanned < 120 && more) {
      let q = db.collection(realCollection(entity)).orderBy(FieldPath.documentId()).limit(30);
      if (cursor) q = q.startAfter(cursor);
      const snap = await q.get();
      more = snap.size === 30;
      for (let index = 0; index < snap.docs.length; index++) {
        const doc = snap.docs[index], value = doc.data(); cursor = doc.id; scanned++;
        const belongs = entity === 'staff' ? (value.storeIds || ['*']).some(id => id === '*' || id === storeId) : storeOf(value) === storeId;
        const search = String(data.search || '').trim().toLowerCase();
        const searchable = [doc.id, value.name, value.title, value.productName, value.customerName, value.phone, value.sku, value.status].join(' ').toLowerCase();
        if (belongs && (!search || searchable.includes(search)) && (!data.status || value.status === data.status)) {
          if (entity === 'staff') rows.push({ id: doc.id, name: value.name || '', email: value.email || '', role: value.role || 'owner', enabled: value.enabled === true, storeIds: value.storeIds || ['*'], version: value.version || 0 });
          else if (entity === 'shifts' && !user.capabilities.includes('*') && user.role === 'cashier' && value.uid !== auth.uid) { /* Own shifts only. */ }
          else rows.push(staffDTO(entity, { ...value, id: doc.id }, user));
        }
        if (rows.length === pageSize || scanned === 120) { more = index < snap.docs.length - 1 || more; break; }
      }
    }
    return { items: rows, cursor: more ? cursor : null };
  }
  async function saveEntity(data, auth) {
    if (!data.value || typeof data.value !== 'object' || Array.isArray(data.value)) fail('invalid-argument', '資料格式不正確');
    const entity = data.entity;
    if (!['products', 'campaigns', 'suppliers', 'coupons', 'announcements', 'wishes'].includes(entity)) fail('invalid-argument', '此資料不支援直接儲存');
    return mutate('entity.save', data, auth, specs[entity], async (tx, storeId) => {
      const id = entity === 'coupons' ? hash(`${storeId}:${text(data.value.code, '優惠碼', 40, true).toUpperCase()}`) : documentId(data.id || data.requestId);
      const ref = db.doc(`${realCollection(entity)}/${id}`), old = (await tx.get(ref)).data(), value = data.value || {};
      if (old && storeOf(old) !== storeId) fail('permission-denied', '資料屬於其他門市');
      if (old && (old.version || 0) !== data.expectedVersion) fail('aborted', '資料已更新，請重新載入');
      let patch = { storeId, schemaVersion: 3, version: Number(old?.version || 0) + 1, updatedAt: stamp(), ...(!old ? { createdAt: stamp() } : {}) };
      const writes = [];
      if (entity === 'products') {
        const priceMinor = minor(value.priceMinor, '價格'), stockLimit = value.stockLimit ?? 0;
        if (!Number.isSafeInteger(stockLimit) || stockLimit < 0 || stockLimit > 1000000 || stockLimit > 0 && stockLimit < Number(old?.soldCount || 0)) fail('invalid-argument', '限量不可小於已預訂數量');
        const campaignId = value.campaignId ? documentId(value.campaignId) : '';
        if (campaignId) {
          const campaign = (await tx.get(db.doc(`campaigns/${campaignId}`))).data();
          if (!campaign || storeOf(campaign) !== storeId) fail('failed-precondition', '找不到同門市的開團批次');
          value.deadline ||= campaign.deadline; value.pickupTime ||= campaign.pickupTime; value.pickupLocation ||= campaign.pickupLocation;
        }
        const parentProductId = value.parentProductId ? documentId(value.parentProductId) : '';
        if (parentProductId) {
          const parent = (await tx.get(db.doc(`products/${parentProductId}`))).data();
          if (!parent || storeOf(parent) !== storeId || parentProductId === id) fail('failed-precondition', '規格母商品不正確');
        }
        const sku = text(value.sku || id, '商品編號', 80, true), skuRef = db.doc(`skuKeys/${hash(`${storeId}:${sku.toUpperCase()}`)}`);
        const existingSku = await tx.get(skuRef);
        if (existingSku.exists && existingSku.data().productId !== id) fail('already-exists', '這個商品編號已使用');
        if (old?.sku && old.sku !== sku) writes.push(() => tx.delete(db.doc(`skuKeys/${hash(`${storeId}:${old.sku.toUpperCase()}`)}`)));
        Object.assign(patch, { name: text(value.name, '商品名稱', 200, true), sku, price: priceMinor / 100, spec: text(value.spec, '規格', 200), variantLabel: text(value.variantLabel, '規格名稱', 100),
          category: text(value.category || '其他', '分類', 80, true), description: text(value.description, '商品說明', 5000), campaignId, parentProductId,
          deadline: dateISO(value.deadline, '截單時間', true), pickupTime: dateISO(value.pickupTime, '取貨時間', true), pickupLocation: text(value.pickupLocation, '取貨地點', 500, true),
          stockLimit, stockUnlimited: stockLimit === 0, isActive: value.isActive === true, saleStart: dateISO(value.saleStart, '開賣時間'), saleEnd: dateISO(value.saleEnd, '停售時間') });
        if (new Date(patch.pickupTime) < new Date(patch.deadline)) fail('invalid-argument', '取貨時間不可早於截單時間');
        if (!old) patch.soldCount = 0;
        if (old?.archivedAt && value.isActive) patch.archivedAt = FieldValue.delete();
        if (value.imageUrls !== undefined) {
          validateImages(value.imageUrls); validateImages(value.thumbnail ? [value.thumbnail] : []);
          patch.imageUrl = value.thumbnail || value.imageUrls[0] || ''; patch.imageStorageVersion = 2;
          writes.push(() => tx.set(db.doc(`productImages/${id}`), { storeId, schemaVersion: 3, productId: id, imageUrls: value.imageUrls, updatedAt: stamp() }));
        }
        writes.push(() => tx.set(skuRef, { storeId, productId: id }));
        writes.push(() => tx.set(db.doc(`productCategories/${hash(`${storeId}:${patch.category}`)}`), { storeId, name: patch.category, updatedAt: stamp() }));
      } else if (entity === 'campaigns') {
        Object.assign(patch, { name: text(value.name, '開團名稱', 200, true), description: text(value.description, '開團說明', 2000), startsAt: dateISO(value.startsAt, '開始時間'),
          deadline: dateISO(value.deadline, '截單時間', true), pickupTime: dateISO(value.pickupTime, '取貨時間', true), pickupLocation: text(value.pickupLocation, '取貨地點', 500, true), enabled: value.enabled === true });
        if (new Date(patch.pickupTime) < new Date(patch.deadline) || patch.startsAt && new Date(patch.startsAt) >= new Date(patch.deadline)) fail('invalid-argument', '開團時間順序不正確');
      } else if (entity === 'suppliers') {
        Object.assign(patch, { name: text(value.name, '供應商', 200, true), contact: text(value.contact, '聯絡方式', 500), note: text(value.note, '備註', 2000), enabled: value.enabled !== false });
      } else if (entity === 'announcements') {
        Object.assign(patch, { title: text(value.title, '公告標題', 200), content: text(value.content, '公告內容', 5000, true), isActive: value.isActive === true });
      } else if (entity === 'wishes') {
        if (!old) fail('not-found', '請從客人提出的願望開始處理');
        const productId = value.productId ? documentId(value.productId) : '';
        if (productId) { const product = (await tx.get(db.doc(`products/${productId}`))).data(); if (!product || storeOf(product) !== storeId) fail('invalid-argument', '請選擇同門市商品'); }
        Object.assign(patch, { adminReply: text(value.adminReply, '店家回覆', 2000), isAccepted: value.isAccepted === true, isOpened: Boolean(productId), productId, isActive: value.isActive !== false });
        writes.push(() => tx.set(db.doc(`publicWishes/${id}`), publicWish(id, { ...old, ...patch })));
      } else {
        const code = text(value.code, '優惠碼', 40, true).toUpperCase();
        if (!/^[A-Z0-9-]{1,40}$/.test(code) || !['fixed', 'percent'].includes(value.kind)) fail('invalid-argument', '優惠設定不正確');
        const discount = minor(value.value, '優惠額度');
        if (!discount || value.kind === 'percent' && discount > 10000) fail('invalid-argument', '優惠折扣不正確');
        Object.assign(patch, { code, kind: value.kind, value: discount, minimumMinor: minor(value.minimumMinor || 0), maximumMinor: minor(value.maximumMinor || 0),
          usageLimit: value.usageLimit ? count(value.usageLimit, '使用上限') : 0, usedCount: Number(old?.usedCount || 0), memberOnly: value.memberOnly === true,
          startsAt: dateISO(value.startsAt, '優惠開始'), expiresAt: dateISO(value.expiresAt, '優惠結束', true), enabled: value.enabled === true, restoreOnUnpaidCancel: value.restoreOnUnpaidCancel === true });
        if (patch.usageLimit && patch.usageLimit < patch.usedCount) fail('invalid-argument', '使用上限不能小於已使用次數');
      }
      tx.set(ref, patch, { merge: true }); writes.forEach(write => write());
      return { id, version: patch.version };
    });
  }
  async function purchase(data, auth) {
    return mutate(data.operation === 'receive' ? 'purchase.receive' : 'purchase.save', data, auth, 'purchases.manage', async (tx, storeId) => {
      const id = documentId(data.id || data.requestId), ref = db.doc(`purchaseOrders/${id}`), old = (await tx.get(ref)).data();
      if (old && storeOf(old) !== storeId) fail('permission-denied', '採購單屬於其他門市');
      if (old && (old.version || 0) !== data.expectedVersion) fail('aborted', '採購單已更新');
      if (data.operation !== 'receive') {
        if (old && old.status !== 'ordered') fail('failed-precondition', '已開始入庫的採購單不能覆寫');
        const supplierId = documentId(data.supplierId), supplier = (await tx.get(db.doc(`suppliers/${supplierId}`))).data();
        if (!supplier || supplier.enabled === false || storeOf(supplier) !== storeId) fail('invalid-argument', '請選擇此門市的供應商');
        if (!Array.isArray(data.lines) || !data.lines.length || data.lines.length > 20) fail('invalid-argument', '採購單需有 1 至 20 項商品');
        const seen = new Set(), lines = [];
        for (const line of data.lines) {
          const productId = documentId(line.productId), product = (await tx.get(db.doc(`products/${productId}`))).data();
          if (seen.has(productId) || !product || storeOf(product) !== storeId) fail('invalid-argument', '採購品項重複或不屬於此門市');
          seen.add(productId);
          lines.push({ productId, name: product.name, quantity: count(line.quantity), unitCostMinor: minor(line.unitCostMinor, '採購單價') });
        }
        const totalMinor = lines.reduce((sum, line) => sum + line.quantity * line.unitCostMinor, 0); minor(totalMinor);
        tx.set(ref, { storeId, supplierId, supplierName: supplier.name, lines, totalMinor, status: 'ordered', note: text(data.note, '採購備註', 1000), version: Number(old?.version || 0) + 1, updatedAt: stamp(), ...(!old ? { createdAt: stamp() } : {}) });
        return { id, version: Number(old?.version || 0) + 1 };
      }
      if (!old || !['ordered', 'partial'].includes(old.status) || data.confirmReceived !== true) fail('failed-precondition', '請核對採購單並確認已實際到貨');
      const received = data.lines === undefined ? old.lines.map(line => ({ productId: line.productId, quantity: line.quantity - Number(line.receivedQuantity || 0) })).filter(line => line.quantity > 0) : data.lines;
      if (!Array.isArray(received) || !received.length || received.length > 20) fail('invalid-argument', '請填寫本次實際到貨品項與數量');
      const used = new Set(), entries = received.map(line => {
        const productId = documentId(line.productId), source = old.lines.find(row => row.productId === productId), quantity = count(line.quantity);
        if (!source || used.has(productId) || quantity > source.quantity - Number(source.receivedQuantity || 0)) fail('failed-precondition', '本次到貨數量重複或超過採購單待到貨數量');
        used.add(productId); return { ...source, quantity, ref: db.doc(`stockBalances/${balanceId(storeId, productId)}`) };
      });
      const balances = await tx.getAll(...entries.map(entry => entry.ref));
      entries.forEach((entry, index) => {
        const before = balances[index].data(), onHand = Number(before?.onHand || 0) + entry.quantity;
        const oldQty = Number(before?.onHand || 0), unitCostMinor = oldQty && !Number.isSafeInteger(before?.unitCostMinor) ? null : Number((BigInt(oldQty) * BigInt(before?.unitCostMinor || 0) + BigInt(entry.quantity) * BigInt(entry.unitCostMinor)) / BigInt(onHand));
        tx.set(entry.ref, { storeId, productId: entry.productId, productName: entry.name, onHand, tracking: data.trackInventory === true || before?.tracking === true, unitCostMinor, version: Number(before?.version || 0) + 1, updatedAt: stamp() });
        tx.create(db.doc(`stockMovements/${hash(`receive:${id}:${data.requestId}:${entry.productId}`)}`), { storeId, productId: entry.productId, quantity: entry.quantity, unitCostMinor: entry.unitCostMinor, kind: 'purchase-receipt', purchaseId: id, receiptId: data.requestId, actorUid: auth.uid, createdAt: stamp() });
      });
      const lines = old.lines.map(line => ({ ...line, receivedQuantity: Number(line.receivedQuantity || 0) + (entries.find(entry => entry.productId === line.productId)?.quantity || 0) }));
      tx.update(ref, { lines, status: lines.every(line => line.receivedQuantity === line.quantity) ? 'received' : 'partial', receivedAt: stamp(), receivedBy: auth.uid, version: old.version + 1 });
      return { id, version: old.version + 1 };
    });
  }
  async function stock(data, auth) {
    return mutate('stock.adjust', data, auth, 'inventory.manage', async (tx, storeId) => {
      const productId = documentId(data.productId), ref = db.doc(`stockBalances/${balanceId(storeId, productId)}`);
      const [snap, product] = await tx.getAll(ref, db.doc(`products/${productId}`));
      if (!product.exists || storeOf(product.data()) !== storeId) fail('invalid-argument', '商品不屬於此門市');
      const old = snap.data();
      if ((old?.version || 0) !== data.expectedVersion) fail('aborted', '庫存已變更，請重新載入');
      const onHand = data.operation === 'count' ? minor(data.quantity, '盤點數量') : Number(old?.onHand || 0) + count(data.quantity, '異動數量', true);
      if (!Number.isSafeInteger(onHand) || onHand < 0) fail('failed-precondition', '實物庫存不可為負數');
      const reason = text(data.reason, '盤點或異動原因', 500, true), delta = onHand - Number(old?.onHand || 0);
      tx.set(ref, { storeId, productId, productName: product.data().name || '', onHand, unitCostMinor: data.unitCostMinor === undefined ? old?.unitCostMinor ?? null : minor(data.unitCostMinor, '成本'), tracking: data.tracking !== false, version: Number(old?.version || 0) + 1, updatedAt: stamp() });
      tx.create(db.doc(`stockMovements/${hash(`adjust:${auth.uid}:${data.requestId}`)}`), { storeId, productId, quantity: delta, kind: data.operation === 'count' ? 'stock-count' : 'adjustment', reason, actorUid: auth.uid, createdAt: stamp() });
      return { productId, onHand };
    });
  }
  async function shifts(data, auth) {
    return mutate('shift.operate', data, auth, 'shifts.manage', async (tx, storeId, user) => {
      const activeRef = db.doc(`activeCashShifts/${shiftKey(storeId, auth.uid)}`), active = await tx.get(activeRef);
      if (data.operation === 'open') {
        if (active.exists) fail('failed-precondition', '已有尚未交班的班次');
        const id = documentId(data.requestId), openingMinor = minor(data.openingMinor, '備用金');
        tx.create(db.doc(`cashShifts/${id}`), { storeId, uid: auth.uid, status: 'open', openingMinor, collectedMinor: 0, refundedMinor: 0, adjustmentMinor: 0, openedAt: stamp(), version: 1 });
        tx.create(activeRef, { storeId, uid: auth.uid, shiftId: id }); return { id };
      }
      const id = documentId(data.id || active.data()?.shiftId), ref = db.doc(`cashShifts/${id}`), old = (await tx.get(ref)).data();
      if (!old || old.storeId !== storeId || old.status !== 'open' || old.uid !== auth.uid && user.role === 'cashier') fail('permission-denied', '此班次不能操作');
      if (old.version !== data.expectedVersion) fail('aborted', '班次已更新');
      if (data.operation === 'adjust') {
        if (user.role === 'cashier') fail('permission-denied', '現金調整需要店主或主管');
        const amountMinor = minor(data.amountMinor, '現金異動', true), reason = text(data.reason, '現金異動原因', 500, true);
        if (!amountMinor || data.confirmCashMoved !== true) fail('failed-precondition', '請確認現金已實際收入或支出');
        tx.update(ref, { adjustmentMinor: Number(old.adjustmentMinor || 0) + amountMinor, version: old.version + 1 });
        tx.create(db.doc(`cashAdjustments/${hash(data.requestId)}`), { storeId, shiftId: id, actorUid: auth.uid, amountMinor, reason, createdAt: stamp() }); return { id };
      }
      if (data.operation !== 'close') fail('invalid-argument', '班次操作不正確');
      const countedMinor = minor(data.countedMinor, '實際現金'), expectedMinor = old.openingMinor + old.collectedMinor - old.refundedMinor + Number(old.adjustmentMinor || 0), differenceMinor = countedMinor - expectedMinor;
      const reason = text(data.reason, '差異說明', 1000, differenceMinor !== 0);
      tx.update(ref, { status: 'closed', countedMinor, expectedMinor, differenceMinor, reason, closedAt: stamp(), closedBy: auth.uid, version: old.version + 1 });
      tx.delete(db.doc(`activeCashShifts/${shiftKey(storeId, old.uid)}`)); return { id, expectedMinor, countedMinor, differenceMinor };
    });
  }
  async function guestRequest(data, auth) {
    const requestId = documentId(data.requestId), ref = db.doc(`orderChangeRequests/${requestId}`);
    const fingerprint = hash(JSON.stringify({ orderId: data.orderId, type: data.type, reason: data.reason, patch: data.patch || {} }));
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const { order, orderId } = await orderProof(tx, data, auth), old = await tx.get(ref);
      if (old.exists) {
        if (old.data().fingerprint !== fingerprint || old.data().orderId !== orderId) fail('already-exists', '此申請識別碼已使用');
        return { id: requestId, status: old.data().status };
      }
      if (!['cancel', 'change'].includes(data.type) || !['已下單', '可取貨'].includes(order.status)) fail('failed-precondition', '此訂單請聯絡店家人工處理');
      const pendingRef = db.doc(`pendingOrderChanges/${hash(orderId)}`), pending = await tx.get(pendingRef);
      if (pending.exists) fail('already-exists', '此訂單已有待處理申請');
      const store = (await tx.get(db.doc(`stores/${storeOf(order)}`))).data();
      if (store?.changeDeadlineMinutes && order.createdAt?.toDate && now().getTime() > order.createdAt.toDate().getTime() + store.changeDeadlineMinutes * 60000) fail('failed-precondition', '已超過店家設定的申請期限，請聯絡店家');
      const patch = {};
      for (const key of Object.keys(data.patch || {})) if (!['quantity', 'note', 'customerName', 'phone', 'lineId'].includes(key)) fail('invalid-argument', '申請修改欄位不正確');
      for (const key of ['note', 'customerName', 'phone', 'lineId']) if (data.patch?.[key] !== undefined) patch[key] = text(data.patch[key], key, key === 'note' ? 1000 : 100);
      if (data.patch?.quantity !== undefined) {
        if (order.orderKind === 'cart') fail('failed-precondition', '多商品數量修改請聯絡店家');
        patch.quantity = quantity(data.patch.quantity);
      }
      const reason = text(data.reason, '申請原因', 1000, true);
      tx.create(ref, { storeId: storeOf(order), orderId, type: data.type, reason, patch, fingerprint, status: 'pending', orderVersion: order.version || 0, createdAt: stamp(), version: 1 });
      tx.create(pendingRef, { storeId: storeOf(order), orderId, requestId }); return { id: requestId, status: 'pending' };
    });
  }
  async function decideRequest(data, auth) {
    return mutate('request.decide', data, auth, 'requests.manage', async (tx, storeId) => {
      const id = documentId(data.id), ref = db.doc(`orderChangeRequests/${id}`), request = (await tx.get(ref)).data();
      if (!request || storeOf(request) !== storeId || request.status !== 'pending') fail('failed-precondition', '申請已處理或不存在');
      if (request.version !== data.expectedVersion || !['approved', 'rejected'].includes(data.decision)) fail('aborted', '申請已變更，請重新載入');
      const orderRef = db.doc(`orders/${request.orderId}`), old = (await tx.get(orderRef)).data();
      if (!old || storeOf(old) !== storeId || old.version !== data.expectedOrderVersion) fail('aborted', '訂單已變更，請先核對最新訂單');
      let patch;
      const productWrites = [];
      if (data.decision === 'approved') {
        if (!['已下單', '可取貨'].includes(old.status)) fail('failed-precondition', '訂單狀態已變更，不能核准這筆申請');

        patch = request.type === 'cancel' ? { status: '已取消', ...(old.paymentStatus === '已收款' ? { paymentStatus: '需退款' } : {}) } : { ...request.patch };
        if (patch.phone) { patch.phone = phoneDigits(patch.phone); if (!/^09\d{8}$/.test(patch.phone)) fail('invalid-argument', '手機格式不正確'); patch.customerId = patch.phone; }
        if (old.orderKind === 'cart' && request.type === 'cancel') {
          if (old.paymentStatus !== '未收款') fail('failed-precondition', '已收款多商品訂單請使用明細退款流程');
          patch.items = old.items.map(item => ({ ...item, cancelledQuantity: item.quantity }));
          for (const item of old.items) productWrites.push({ productId: item.productId, diff: -(item.quantity - item.cancelledQuantity) });
        } else if (old.orderKind !== 'cart') {
          if (patch.quantity && old.paymentStatus === '已收款') fail('failed-precondition', '已收款訂單不可直接修改數量');
          const next = { ...old, ...patch }; cancellationDisposition(old, next);
          if (next.stockDisposition !== old.stockDisposition) patch.stockDisposition = next.stockDisposition;
          productWrites.push({ productId: old.productId, diff: stockCommitment(next) - stockCommitment(old) });
          if (patch.quantity) patch.totalAmount = moneyCents(Number(old.price)) * patch.quantity / 100;
        }
        for (const change of productWrites) {
          change.ref = db.doc(`products/${documentId(change.productId)}`); const product = (await tx.get(change.ref)).data();
          const sold = Number(product?.soldCount || 0) + change.diff;
          if (!product || storeOf(product) !== storeId || sold < 0 || product.stockLimit > 0 && sold > product.stockLimit) fail('failed-precondition', '數量不足或需要核對');
          change.sold = sold;
        }
      }
      const releaseCoupon = patch?.status === '已取消' ? await prepareCouponRelease(tx, db, old) : () => {};
      if (patch) {
        if (releaseCoupon()) patch.couponReleased = true;
        Object.assign(patch, { version: old.version + 1, updatedAt: stamp() });
        productWrites.forEach(change => tx.update(change.ref, { soldCount: change.sold, updatedAt: stamp() }));
        tx.update(orderRef, patch); tx.set(db.doc(`publicOrders/${request.orderId}`), publicOrder({ ...old, ...patch }));
      }
      tx.update(ref, { status: data.decision, decisionReason: text(data.reason, '處理說明', 1000, data.decision === 'rejected'), decidedAt: stamp(), decidedBy: auth.uid, version: request.version + 1 });
      tx.delete(db.doc(`pendingOrderChanges/${hash(request.orderId)}`));
      tx.create(db.doc(`orderAudit/request-${hash(data.requestId)}`), { storeId, orderId: request.orderId, kind: 'customer-request', decision: data.decision, adminUid: auth.uid, fromVersion: old.version, toVersion: patch?.version || old.version, createdAt: stamp() });
      return { id, status: data.decision };
    });
  }
  async function account(action, data, auth) {
    if (!auth?.uid) fail('unauthenticated', '請先登入會員');
    const storeId = documentId(data.storeId || 'main'), ref = db.doc(`members/${hash(`${storeId}:${auth.uid}`)}`);
    if (action === 'account.profile') return { uid: auth.uid, email: auth.token?.email || '', verified: auth.token?.email_verified === true, ...(await ref.get()).data() };
    if (action === 'account.save') {
      const settings = (await db.doc(`stores/${storeId}`).get()).data();
      if (!settings?.privacyNotice || data.acceptPrivacy !== true) fail('failed-precondition', '請先閱讀店家個資告知並勾選同意');
      const phone = phoneDigits(data.phone); if (phone && !/^09\d{8}$/.test(phone)) fail('invalid-argument', '手機格式不正確');
      await db.runTransaction(async tx => { await assertWritable(tx, db, now()); tx.set(ref, { storeId, uid: auth.uid, name: text(data.name, '姓名', 80, true), phone, lineId: text(data.lineId, 'LINE', 100), privacyPolicyVersion: settings.policyVersion || 1, consentAt: stamp(), updatedAt: stamp() }, { merge: true }); }); return { saved: true };
    }
    if (action === 'account.linkOrder') return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const proof = await orderProof(tx, data, auth, false);
      if (storeOf(proof.order) !== storeId || proof.order.memberUid && proof.order.memberUid !== auth.uid) fail('permission-denied', '此訂單無法歸戶');
      tx.update(proof.ref, { memberUid: auth.uid, updatedAt: stamp() }); return { orderId: proof.orderId };
    });
    if (action === 'account.order') {
      const order = (await db.doc(`orders/${documentId(data.orderId)}`).get()).data();
      if (!order || order.memberUid !== auth.uid || storeOf(order) !== storeId) fail('permission-denied', '這不是此帳號的訂單');
      return { ...publicOrder(order), note: order.note || '' };
    }
    if (action === 'account.orders') {
      let q = db.collection('orders').where('memberUid', '==', auth.uid).orderBy(FieldPath.documentId()).limit(20);
      if (data.cursor) q = q.startAfter(documentId(data.cursor));
      const rows = await q.get();
      return { items: rows.docs.filter(row => storeOf(row.data()) === storeId).map(row => ({ ...publicOrder(row.data()), note: row.data().note || '' })), cursor: rows.size === 20 ? rows.docs.at(-1).id : null };
    }
    if (action === 'account.favorite') {
      const productId = documentId(data.productId), product = (await db.doc(`products/${productId}`).get()).data();
      if (!product || storeOf(product) !== storeId) fail('invalid-argument', '商品不屬於此門市');
      const favorite = db.doc(`customerFavorites/${hash(`${storeId}:${auth.uid}:${productId}`)}`);
      await db.runTransaction(async tx => { await assertWritable(tx, db, now()); if (data.enabled === false) tx.delete(favorite); else tx.set(favorite, { storeId, uid: auth.uid, productId, name: product.name, createdAt: stamp() }); });
      return { productId, enabled: data.enabled !== false };
    }
    if (action === 'account.favorites') {
      const rows = await db.collection('customerFavorites').where('uid', '==', auth.uid).limit(100).get();
      return { items: rows.docs.filter(row => row.data().storeId === storeId).map(row => row.data()) };
    }
    if (action === 'account.privacyRequest') {
      const id = hash(`${storeId}:${auth.uid}`);
      await db.runTransaction(async tx => { await assertWritable(tx, db, now()); tx.set(db.doc(`privacyRequests/${id}`), { storeId, uid: auth.uid, kind: 'deletion-review', status: 'pending', reason: text(data.reason, '申請說明', 1000), updatedAt: stamp() }); });
      return { id, status: 'pending' };
    }
    fail('invalid-argument', '會員操作不正確');
  }
  async function dispatch(action, data = {}, auth, context = {}) {
    if (typeof action !== 'string' || !data || typeof data !== 'object' || Array.isArray(data)) fail('invalid-argument', '請提供有效操作');
    const storeId = documentId(data.storeId || 'main');
    if (action === 'public.profile') return publicProfile(storeId);
    if (action === 'public.stores') {
      const rows = await db.collection('stores').where('published', '==', true).limit(100).get();
      return { items: rows.docs.map(row => ({ id: row.id, name: row.data().name || row.id })) };
    }
    if (action === 'public.variants') {
      const id = documentId(data.parentProductId), rows = await db.collection('products').where('parentProductId', '==', id).limit(30).get();
      return { items: rows.docs.filter(row => storeOf(row.data()) === storeId && row.data().isActive && !row.data().archivedAt).map(row => ({ id: row.id, name: row.data().name, variantLabel: row.data().variantLabel || '', price: row.data().price })) };
    }
    if (action === 'cart.quote') return cart.quote(data, auth);
    if (action === 'cart.create') { cashOnly(data.paymentMethod); return cart.create(data, auth, context); }
    if (action === 'cart.operate') return cart.operate(data, auth);
    if (action === 'order.operate') {
      const orderId = documentId(data.orderId), order = (await db.doc(`orders/${orderId}`).get()).data();
      if (!order) fail('not-found', '找不到訂單');
      if (storeOf(order) !== storeId) fail('permission-denied', '訂單不屬於目前門市');
      const commerce = createCommerce(db, { now });
      if (['cashPickup', 'cashRefund', 'restockReturn'].includes(data.operation)) return commerce.updateOrder(data, auth);
      if (data.operation === 'deliverPaid' && (order.paymentStatus !== '已收款' || data.confirmCashReceived !== true)) fail('failed-precondition', '請核對已收款，並確認已實際交付商品');
      const status = { ready: '可取貨', cancel: '已取消', deliverPaid: '已取貨' }[data.operation];
      if (!status) fail('invalid-argument', '訂單操作不正確');
      return commerce.updateOrder({ orderId, expectedVersion: data.expectedVersion, requestId: data.requestId, reason: text(data.reason || '', '處理原因', 1000, data.operation === 'cancel'), patch: { status } }, auth);
    }
    if (action === 'cart.convert') return mutate(action, data, auth, 'orders.edit', async (tx, id) => {
      const ref = db.doc(`orders/${documentId(data.orderId)}`), old = (await tx.get(ref)).data();
      if (!old || storeOf(old) !== id || old.version !== data.expectedVersion) fail('aborted', '訂單已更新');
      if (old.orderKind === 'cart' || old.status === '已取消' || !['未收款', '已收款'].includes(old.paymentStatus)) fail('failed-precondition', '此訂單不能轉換；請先核對原始收款紀錄與付款狀態');
      const unit = moneyCents(Number(old.price)), qty = quantity(Number(old.quantity)), total = unit * qty;
      if (moneyCents(old.totalAmount) !== total) fail('failed-precondition', '舊單金額需先核對');
      const item = { productId: documentId(old.productId), name: old.productName || '', category: old.productCategory || '', variantLabel: old.variantLabel || '', sku: old.productId, quantity: qty, unitPriceMinor: unit, subtotalMinor: total, discountMinor: 0, totalMinor: total, deliveredQuantity: old.status === '已取貨' || old.pickupAt ? qty : 0, cancelledQuantity: 0, refundedQuantity: 0, restockedQuantity: 0 };
      const patch = { orderKind: 'cart', originalOrderKind: 'single', schemaVersion: 3, items: [item], itemProductIds: [item.productId], subtotalMinor: total, discountMinor: 0, version: old.version + 1, updatedAt: stamp() };
      tx.update(ref, patch); tx.set(db.doc(`publicOrders/${old.orderId}`), publicOrder({ ...old, ...patch }));
      tx.create(db.doc(`orderAudit/convert-${hash(data.requestId)}`), { storeId: id, orderId: old.orderId, kind: 'schema-upgrade', adminUid: auth.uid, fromVersion: old.version, toVersion: patch.version, createdAt: stamp() });
      return { orderId: old.orderId, version: patch.version };
    });
    if (action.startsWith('account.')) return account(action, data, auth);
    if (action === 'request.create') return guestRequest(data, auth);
    if (action === 'request.listOwn') return db.runTransaction(async tx => {
      const { orderId } = await orderProof(tx, data, auth);
      const rows = await tx.get(db.collection('orderChangeRequests').where('orderId', '==', orderId).limit(30));
      return { items: rows.docs.map(row => ({ id: row.id, type: row.data().type, status: row.data().status, reason: row.data().reason, decisionReason: row.data().decisionReason || '', createdAt: row.data().createdAt })) };
    }, { readOnly: true });
    if (action === 'stores.listOwned') {
      const user = await permit(auth, 'admin.access', storeId);
      const rows = await db.collection('stores').limit(100).get();
      const items = rows.docs.filter(row => user.storeIds.includes('*') || user.storeIds.includes(row.id)).map(row => ({ id: row.id, name: row.data().name || row.id, acceptingOrders: row.data().acceptingOrders === true }));
      if ((user.storeIds.includes('*') || user.storeIds.includes('main')) && !items.some(row => row.id === 'main')) items.unshift({ id: 'main', name: '主要門市', acceptingOrders: false });
      return { items };
    }
    if (action === 'operation.status') {
      await permit(auth, 'admin.access', storeId);
      const requestId = documentId(data.requestId), command = text(data.command, '操作', 80, true);
      if (['cart.operate', 'order.operate'].includes(command)) {
        const orderId = documentId(data.orderId), operation = data.operation;
        const prefix = command === 'cart.operate' ? 'retail-' : ['cashPickup', 'cashRefund'].includes(operation) ? 'cash-' : operation === 'restockReturn' ? 'restock-' : 'update-';
        const event = (await db.doc(`orderAudit/${prefix}${hash(`${orderId}:${requestId}`)}`).get()).data();
        if (!event) return { pending: true };
        if (event.adminUid !== auth.uid || storeOf(event) !== storeId) fail('permission-denied', '此操作不屬於這個帳號或門市');
        return { completed: true, result: { orderId, version: event.toVersion, amount: event.amount || 0, changeAmount: event.changeAmount || 0 } };
      }
      const row = (await db.doc(`retailRequests/${hash(`${auth.uid}:${command}:${requestId}`)}`).get()).data();
      if (!row) return { pending: true };
      if (row.storeId !== storeId) fail('permission-denied', '此操作不屬於這個門市');
      return { completed: true, result: row.result };
    }
    if (action === 'session') {
      const user = await principal(db, auth);
      const activeStoreId = user.storeIds.includes('*') || user.storeIds.includes(storeId) ? storeId : user.storeIds[0];
      return { ...user, activeStoreId, cashOnly: true };
    }
    if (action === 'entity.list') return list(data, auth);
    if (action === 'entity.get') {
      if (!specs[data.entity]) fail('invalid-argument', '資料類型不正確');
      const user = await permit(auth, specs[data.entity], storeId);
      const id = documentId(data.id), value = (await db.doc(`${realCollection(data.entity)}/${id}`).get()).data();
      if (!value || storeOf(value) !== storeId) fail('permission-denied', '找不到可操作的資料');
      return staffDTO(data.entity, { ...value, id, ...(data.entity === 'products' ? { imageUrls: (await db.doc(`productImages/${id}`).get()).data()?.imageUrls || value.imageUrls || [] } : {}) }, user);
    }
    if (action === 'entity.save') return saveEntity(data, auth);
    if (action === 'entity.archive') return mutate(action, data, auth, specs[data.entity] || 'invalid', async (tx, id) => {
      if (!['products', 'campaigns', 'suppliers', 'coupons', 'announcements', 'wishes'].includes(data.entity)) fail('invalid-argument', '此資料不支援封存');
      const ref = db.doc(`${realCollection(data.entity)}/${documentId(data.id)}`), old = (await tx.get(ref)).data();
      if (!old || storeOf(old) !== id || (old.version || 0) !== data.expectedVersion) fail('aborted', '資料已更新');
      tx.update(ref, { ...(['products', 'announcements', 'wishes'].includes(data.entity) ? { isActive: false, ...(data.entity === 'products' ? { archivedAt: stamp() } : {}) } : { enabled: false }), version: Number(old.version || 0) + 1, updatedAt: stamp() }); if (data.entity === 'wishes') tx.set(db.doc(`publicWishes/${data.id}`), publicWish(data.id, { ...old, isActive: false })); return { id: data.id };
    });
    if (action === 'purchase.save' || action === 'purchase.receive') return purchase({ ...data, operation: action.endsWith('receive') ? 'receive' : 'save' }, auth);
    if (action === 'stock.adjust') return stock(data, auth);
    if (action === 'shift.operate') return shifts(data, auth);
    if (action === 'request.decide') return decideRequest(data, auth);
    if (action === 'settings.get') { await permit(auth, 'settings.manage', storeId); return { storeId, ...(await db.doc(`stores/${storeId}`).get()).data() }; }
    if (action === 'settings.save' && (!data.value || typeof data.value !== 'object')) fail('invalid-argument', '店家資料格式不正確');
    if (action === 'settings.save') return mutate(action, data, auth, 'settings.manage', async (tx, id) => {
      const ref = db.doc(`stores/${id}`), old = (await tx.get(ref)).data();
      if ((old?.version || 0) !== data.expectedVersion) fail('aborted', '店家設定已更新');
      const profile = profileInput(data.value || {});
      const changeDeadlineMinutes = data.value.changeDeadlineMinutes ? count(data.value.changeDeadlineMinutes, '申請期限') : 0;
      if (data.value.published && !profileReady(profile)) fail('failed-precondition', '公開前請填妥店家資訊與規則');
      tx.set(ref, { ...profile, storeId: id, published: data.value.published === true, requireCashShift: data.value.requireCashShift === true, changeDeadlineMinutes,
        policyVersion: Number(old?.policyVersion || 0) + 1, version: Number(old?.version || 0) + 1, acceptingOrders: old?.acceptingOrders === true, updatedAt: stamp() }, { merge: true });
      return { storeId: id, version: Number(old?.version || 0) + 1 };
    });
    if (action === 'settings.checkout') return mutate(action, data, auth, 'settings.manage', async (tx, id) => {
      const ref = db.doc(`stores/${id}`), store = (await tx.get(ref)).data();
      if (data.acceptingOrders === true && (!profileReady(store) || data.confirmOpen !== true)) fail('failed-precondition', '請先完成營業資訊並確認開放接單');
      tx.set(ref, { acceptingOrders: data.acceptingOrders === true, updatedAt: stamp() }, { merge: true });
      if (data.acceptingOrders === true) tx.set(db.doc('commerceRuntime/checkout'), { acceptingOrders: true }, { merge: true });
      return { acceptingOrders: data.acceptingOrders === true };
    });
    if (action === 'settings.masterCheckout') {
      const user = await permit(auth, 'settings.manage', storeId);
      if (!user.storeIds.includes('*')) fail('permission-denied', '全部門市接單控制需要全店權限');
      return mutate(action, data, auth, 'settings.manage', async tx => {
        if (data.acceptingOrders === true && data.confirmOpen !== true) fail('failed-precondition', '請確認開放接單');
        tx.set(db.doc('commerceRuntime/checkout'), { acceptingOrders: data.acceptingOrders === true }, { merge: true });
        return { acceptingOrders: data.acceptingOrders === true };
      });
    }
    if (action === 'staff.save') {
      const actor = await permit(auth, 'staff.manage', storeId);
      await permit(auth, 'staff.manage', storeId);
      let uid = data.uid;
      if (data.email) {
        if (!authAdmin) fail('unavailable', '帳號查詢服務未設定');
        try { uid = (await authAdmin.getUserByEmail(text(data.email, '電子郵件', 200, true))).uid; }
        catch { fail('not-found', '請該成員先在會員頁建立帳號，再設定權限'); }
      }
      documentId(uid);
      if (authAdmin) { let target; try { target = await authAdmin.getUser(uid); } catch { fail('not-found', '找不到已建立的登入帳號'); }
        if (target.customClaims?.admin === true && !actor.storeIds.includes('*')) fail('permission-denied', '具有全店登入標記的帳號只能由全店店主管理'); }
      return mutate(action, data, auth, 'staff.manage', async (tx, id, user) => {
        const ref = db.doc(`adminUsers/${uid}`), old = (await tx.get(ref)).data();
        if ((old?.version || 0) !== data.expectedVersion) fail('aborted', '成員權限已更新');
        if (!roles[data.role]) fail('invalid-argument', '角色不正確');
        if (!user.storeIds.includes('*') && old && (old.storeIds || ['*']).some(scope => !user.storeIds.includes(scope))) fail('permission-denied', '不可修改其他門市或全店管理員的權限');
        if (uid === auth.uid) fail('failed-precondition', '不可透過此畫面修改自己的管理權限');
        const stores = Array.isArray(data.storeIds) && data.storeIds.length ? data.storeIds.map(value => value === '*' ? value : documentId(value)) : [id];
        if (stores.some(value => value === '*' || !user.storeIds.includes(value)) && !user.storeIds.includes('*')) fail('permission-denied', '不可授予自己沒有的門市權限');
        tx.create(db.doc(`staffAudit/${hash(`${uid}:${data.requestId}`)}`), { storeId: id, targetUid: uid, actorUid: auth.uid, previous: old ? { role: old.role || 'owner', enabled: old.enabled === true, storeIds: old.storeIds || ['*'] } : null, next: { role: data.role, enabled: data.enabled === true, storeIds: stores }, createdAt: stamp() });
        tx.set(ref, { name: text(data.name, '成員姓名', 80, true), email: text(data.email || old?.email || '', '電子郵件', 200), role: data.role, storeIds: stores, enabled: data.enabled === true, version: Number(old?.version || 0) + 1, updatedAt: stamp() }, { merge: true });
        return { uid };
      });
    }
    if (action === 'store.create') {
      const user = await permit(auth, 'stores.manage', storeId);
      if (!user.storeIds.includes('*')) fail('permission-denied', '新增門市需要全店管理權限');
      return mutate(action, data, auth, 'stores.manage', async tx => {
        const id = documentId(data.id); if (id === 'main') fail('already-exists', '主要門市已保留');
        const ref = db.doc(`stores/${id}`); if ((await tx.get(ref)).exists) fail('already-exists', '門市代號已存在');
        tx.create(ref, { storeId: id, name: text(data.name, '門市名稱', 100, true), published: false, acceptingOrders: false, paymentPolicy: '到店取貨時支付現金。', version: 1, policyVersion: 1, createdAt: stamp() }); return { id };
      });
    }
    if (operationActions.includes(action)) return operations(action, data, auth);
    fail('invalid-argument', '不支援的操作');
  }
  const operations = createOperations(db, { now, mutate, permit });
  return { call: async (action, data, auth, context) => serialize(await dispatch(action, data, auth, context)), permit, cart };
}
