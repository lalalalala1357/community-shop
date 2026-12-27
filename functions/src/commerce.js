import { assertWritable } from './maintenance-lock.js';
import { authorize, storeOf } from './authorization.js';
import { preparePhysicalStock } from './stock-ledger.js';
import { prepareCashShift } from './cash-shifts.js';
import { readWishPage } from './wish-pages.js';
import { randomBytes, createHmac } from 'node:crypto';
import { createInventory, stockCommitment, cancellationDisposition } from './inventory.js';
import { moneyCents } from './payment-core.js';
import { validateImages } from './image-policy.js';
import { queueCheckout } from './checkout-queue.js';
import { createCashPayments, paymentChanges } from './payments.js';
import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { fail, hash, phoneDigits, text, documentId, credential, sameHash, quantity, checkoutInput, validateProduct, taiwanDay, publicOrder, publicWish, isUnlimited, revision, orderStatuses, paymentStatuses } from './domain.js';

function serialize(value) {
  if (value?.toDate) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialize(item)]));
  return value;
}
export function createCommerce(db, { now = () => new Date(), voterKey, checkoutQueue = true } = {}) {
  const stamp = () => FieldValue.serverTimestamp();
  const getAdmin = (auth, capability, storeId) => authorize(db, auth, capability, storeId);
  const readRates = async (tx, specifications, at) => {
    const entries = specifications.map(([scope, key, windowMs, cap]) => ({ ref: db.doc(`commerceRateLimits/${hash(`${scope}:${key}`)}`), cap, windowMs, windowStart: Math.floor(at.getTime() / windowMs) }));
    const snaps = await Promise.all(entries.map(entry => tx.get(entry.ref)));
    entries.forEach((entry, i) => {
      entry.count = snaps[i].data()?.windowStart === entry.windowStart ? Number(snaps[i].data()?.count || 0) : 0;
      if (entry.count >= entry.cap) fail('resource-exhausted', '操作太頻繁，請稍後再試');
    });
    return entries;
  };
  const writeRates = (tx, entries, at) => entries.forEach(entry => tx.set(entry.ref, { count: entry.count + 1, windowStart: entry.windowStart, expiresAt: new Date(at.getTime() + entry.windowMs * 2) }));
  const ipKey = context => text(context?.ip, '連線資訊', 200) || 'unknown';
  const cash = createCashPayments(db, { authorize: getAdmin, now });
  const restock = createInventory(db, { authorize: getAdmin, now });

  async function commerceStatus(storeId = null) {
    try {
      if ((await db.doc('commerceRuntime/checkout').get()).data()?.acceptingOrders !== true) return { acceptingOrders: false };
      if (storeId) { const store = await db.doc(`stores/${documentId(storeId)}`).get(); if (store.data()?.acceptingOrders === false || storeId !== 'main' && !store.exists) return { acceptingOrders: false }; }
      return { acceptingOrders: true };
    }
    catch { return { acceptingOrders: false }; }
  }
  async function createOrder(data, context = {}) {
    checkoutInput(data);
    return checkoutQueue ? queueCheckout(db, taiwanDay(now()), () => createOrderCore(data, context)) : createOrderCore(data, context);
  }
  async function createOrderCore(data, context = {}) {
    const input = checkoutInput(data);
    const at = now();
    const fingerprint = hash(JSON.stringify(input));
    const requestRef = db.doc(`orderRequests/${input.requestId}`);
    const counterRef = db.doc(`orderCounters/${taiwanDay(at)}`);
    const prefix = `O${taiwanDay(at)}`;
    // Finished requests can still be recovered while checkout is closed.
    const completed = await requestRef.get();
    if (completed.exists) {
      if (!sameHash(completed.data().fingerprint, fingerprint)) fail('already-exists', '這個請求已使用，請重新確認預訂內容');
      return { orderId: completed.data().orderId };
    }
    if (!(await commerceStatus()).acceptingOrders) fail('unavailable', '目前暫停接受新訂單，既有訂單仍可查詢');
    // Bootstrap separately: a legacy range scan must not lock concurrent new-order writes.
    if (!(await counterRef.get()).exists) {
      await db.runTransaction(async tx => {
        await assertWritable(tx, db, now());
        if ((await tx.get(db.doc('commerceRuntime/checkout'))).data()?.acceptingOrders !== true) fail('unavailable', '目前暫停接受新訂單，既有訂單仍可查詢');
        if ((await tx.get(counterRef)).exists) return;
        const legacy = await tx.get(db.collection('orders').where(FieldPath.documentId(), '>=', prefix).where(FieldPath.documentId(), '<', `${prefix}\uf8ff`).orderBy(FieldPath.documentId()).limit(10000));
        if (legacy.size >= 10000) fail('failed-precondition', '舊訂單計數需先核對');
        const sequence = legacy.docs.reduce((last, row) => new RegExp(`^${prefix}\\d{4}$`).test(row.id) ? Math.max(last, Number(row.id.slice(-4))) : last, 0);
        tx.create(counterRef, { sequence, updatedAt: stamp() });
      }, { maxAttempts: 100 });
    }
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const request = await tx.get(requestRef);
      if (request.exists) {
        if (!sameHash(request.data().fingerprint, fingerprint)) fail('already-exists', '這個請求已使用，請重新確認預訂內容');
        return { orderId: request.data().orderId };
      }
      const runtime = await tx.get(db.doc('commerceRuntime/checkout'));
      if (runtime.data()?.acceptingOrders !== true) fail('unavailable', '目前暫停接受新訂單，既有訂單仍可查詢');
      const productRef = db.doc(`products/${input.productId}`);
      // Acquire shared resources in a stable order to reduce lock contention.
      const counterSnap = await tx.get(counterRef);
      const productSnap = await tx.get(productRef);
      const product = productSnap.data();
      const totalAmount = validateProduct(product, input.quantity, now());
      const storeId = storeOf(product);
      const store = (await tx.get(db.doc(`stores/${storeId}`))).data();
      if (store?.acceptingOrders === false || storeId !== 'main' && !store) fail('unavailable', '此門市目前暫停接單');
      if (product.campaignId) {
        const campaign = (await tx.get(db.doc(`campaigns/${documentId(product.campaignId)}`))).data();
        if (!campaign || storeOf(campaign) !== storeId || campaign.enabled === false || new Date(campaign.deadline) <= now() || campaign.startsAt && new Date(campaign.startsAt) > now()) fail('failed-precondition', '此開團批次目前無法預訂');
      }
      if (input.expectedPrice !== null && input.expectedPrice !== Number(product.price)) fail('failed-precondition', '商品價格已變更，請重新整理後確認金額');
      const previous = Number(counterSnap.data()?.sequence || 0);
      if (!Number.isSafeInteger(previous) || previous < 0 || previous >= 9999) fail('resource-exhausted', '今日訂單編號已滿，請聯絡店家');
      const sequence = previous + 1;
      const orderId = `${prefix}${String(sequence).padStart(4, '0')}`;
      const orderRef = db.doc(`orders/${orderId}`);
      if ((await tx.get(orderRef)).exists) fail('failed-precondition', '訂單計數設定需檢查，請聯絡店家');
      const rates = await readRates(tx, [['checkout-ip', ipKey(context), 60000, 60], ['checkout-phone', input.phone, 3600000, 30]], at);
      const order = {
        orderId, storeId, ...(context.auth?.uid ? { memberUid: context.auth.uid } : {}), campaignId: product.campaignId || '', variantLabel: product.variantLabel || '', productId: input.productId, productName: product.name || '', productCategory: product.category || '其他',
        price: Number(product.price), quantity: input.quantity, totalAmount,
        customerName: input.customerName, phone: input.phone, customerId: input.phone,
        lineId: input.lineId, note: input.note, status: '已下單',
        pickupTime: product.pickupTime || '', pickupLocation: product.pickupLocation || '',
        schemaVersion: 2, paymentStatus: '未收款', paymentMethod: '現金', version: 1, createdAt: stamp(), updatedAt: stamp()
      };
      tx.create(orderRef, order);
      tx.set(db.doc(`publicOrders/${orderId}`), publicOrder(order));
      tx.create(db.doc(`orderAccess/${orderId}`), { tokenHash: hash(input.accessToken), createdAt: stamp() });
      tx.create(requestRef, { fingerprint, tokenHash: hash(input.accessToken), orderId, createdAt: stamp() });
      tx.set(counterRef, { sequence, updatedAt: stamp() });
      tx.update(productRef, { soldCount: Number(product.soldCount || 0) + input.quantity, updatedAt: stamp() });
      writeRates(tx, rates, at);
      return { orderId };
    }, { maxAttempts: 100 });
  }
  async function getOrder(data, context = {}) {
    const orderId = documentId(data?.orderId);
    const token = credential(data?.accessToken);
    const at = now();
    await db.runTransaction(async tx => {
      const rates = await readRates(tx, [['lookup-ip', ipKey(context), 60000, 60]], at);
      writeRates(tx, rates, at);
    });
    const access = await db.doc(`orderAccess/${orderId}`).get();
    if (!sameHash(access.data()?.tokenHash, hash(token))) fail('permission-denied', '查詢碼不正確，或此舊訂單尚未取得查詢碼');
    const snap = await db.doc(`orders/${orderId}`).get();
    if (!snap.exists) fail('not-found', '找不到訂單');
    const order = snap.data();
    return serialize({ ...publicOrder({ ...order, orderId: snap.id }), note: order.note || '', paymentStatus: order.paymentStatus || '未記錄' });
  }
  async function resolveOrderRequest(data, context = {}) {
    const requestId = documentId(data?.requestId);
    const accessToken = credential(data?.accessToken);
    const request = await db.doc(`orderRequests/${requestId}`).get();
    if (!request.exists) return { pending: true };
    if (!sameHash(request.data().tokenHash, hash(accessToken))) fail('permission-denied', '無法確認此預訂請求');
    await getOrder({ orderId: request.data().orderId, accessToken }, context);
    return { orderId: request.data().orderId };
  }
  async function ordersByVerifiedPhone(data, auth) {
    if (auth?.token?.firebase?.sign_in_provider !== 'phone' || !auth.token.phone_number) fail('failed-precondition', '需先完成手機簡訊驗證');
    const phone = phoneDigits(auth.token.phone_number).replace(/^886/, '0');
    if (!/^09\d{8}$/.test(phone)) fail('permission-denied', '手機驗證資料不正確');
    const rows = await db.collection('orders').where('phone', '==', phone).limit(100).get();
    return serialize(rows.docs.map(row => ({ ...publicOrder({ ...row.data(), orderId: row.id }), note: row.data().note || '', paymentStatus: row.data().paymentStatus || '未記錄' })));
  }
  async function issueOrderAccess(data, auth) {
    await getAdmin(auth);
    const orderId = documentId(data?.orderId);
    const existing = (await db.doc(`orders/${orderId}`).get()).data();
    if (!existing) fail('not-found', '找不到訂單');
    await getAdmin(auth, 'orders.read', storeOf(existing));
    const token = randomBytes(32).toString('base64url');
    await db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      if (!(await tx.get(db.doc(`orders/${orderId}`))).exists) fail('not-found', '找不到訂單');
      tx.set(db.doc(`orderAccess/${orderId}`), { tokenHash: hash(token), issuedBy: auth.uid, updatedAt: stamp() });
    });
    return { orderId, accessToken: token };
  }
  async function updateOrder(data, auth) {
    if (data?.operation === 'restockReturn') return restock(data, auth);
    if (data?.operation !== undefined) return cash.operate(data, auth);
    await getAdmin(auth);
    const orderId = documentId(data?.orderId);
    if (!Number.isSafeInteger(data.expectedVersion) || data.expectedVersion < 0) fail('invalid-argument', '請重新載入最新訂單');
    const patch = data.patch;
    const allowed = ['quantity', 'status', 'customerName', 'phone', 'lineId', 'note', 'adminNote', 'pickupTime', 'pickupLocation', 'cancelRequested', 'paymentStatus', 'paymentMethod', 'paymentAt'];
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !allowed.includes(key))) fail('invalid-argument', '訂單修改欄位不正確');
    if (patch.quantity !== undefined) quantity(patch.quantity);
    if (patch.status !== undefined && !orderStatuses.includes(patch.status)) fail('invalid-argument', '訂單狀態不正確');
    if (patch.paymentStatus !== undefined && !paymentStatuses.includes(patch.paymentStatus)) fail('invalid-argument', '付款狀態不正確');
    const cleaned = { ...patch };
    for (const field of ['customerName', 'phone', 'lineId', 'note', 'adminNote', 'pickupTime', 'pickupLocation', 'paymentMethod', 'paymentAt']) {
      if (field in cleaned) cleaned[field] = text(cleaned[field], field, ['note', 'adminNote'].includes(field) ? 1000 : 200);
    }
    for (const field of ['paymentAt', 'pickupTime']) {
      if (cleaned[field] && !Number.isFinite(new Date(cleaned[field]).getTime())) fail('invalid-argument', '時間格式不正確');
    }
    if ('cancelRequested' in cleaned && typeof cleaned.cancelRequested !== 'boolean') fail('invalid-argument', '取消狀態不正確');
    if ('phone' in cleaned) {
      cleaned.phone = phoneDigits(cleaned.phone);
      if (!/^09\d{8}$/.test(cleaned.phone)) fail('invalid-argument', '手機號碼不正確');
      cleaned.customerId = cleaned.phone;
    }
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const ref = db.doc(`orders/${orderId}`);
      const editRef = data.requestId ? db.doc(`orderAudit/update-${hash(`${orderId}:${documentId(data.requestId)}`)}`) : null;
      const editFingerprint = hash(JSON.stringify({ orderId, expectedVersion: data.expectedVersion, patch: data.patch }));
      if (editRef) { const previous = await tx.get(editRef); if (previous.exists) { if (previous.data().fingerprint !== editFingerprint || previous.data().adminUid !== auth.uid) fail('already-exists', '此操作識別碼已使用'); return { orderId, version: previous.data().toVersion, alreadyProcessed: true }; } }
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) fail('not-found', '找不到訂單');
      const old = snapshot.data();
      await getAdmin(auth, Object.keys(cleaned).length === 1 && cleaned.status === '已取貨' && old.paymentStatus === '已收款' ? 'orders.pickup' : 'orders.edit', storeOf(old));
      if (old.orderKind !== 'cart' && (cleaned.status === '部分取貨' || cleaned.paymentStatus === '部分退款')) fail('failed-precondition', '請先轉為明細模式，再處理分批取貨或部分退款');
      if (old.orderKind === 'cart' && Object.keys(cleaned).some(key => !['customerName', 'phone', 'lineId', 'note', 'adminNote'].includes(key))) fail('failed-precondition', '多商品訂單請使用營運工作台處理');
      if (revision(old) !== data.expectedVersion) fail('aborted', '訂單已被其他管理員修改，請重新載入');
      const next = { ...old, ...cleaned, orderId, version: revision(old) + 1, updatedAt: stamp() };
      next.quantity = quantity(Number(next.quantity));
      cancellationDisposition(old, next);
      if (next.stockDisposition !== old.stockDisposition) cleaned.stockDisposition = next.stockDisposition;
      const oldQuantity = stockCommitment(old);
      const newQuantity = stockCommitment(next);
      const diff = newQuantity - oldQuantity;
      if (old.paymentStatus === '已收款' && next.paymentStatus === '已收款' && Number(old.quantity) !== Number(next.quantity)) fail('failed-precondition', '已收款訂單調整數量前，請先確認並更正付款狀態');
      let stockUpdate;
      if (diff) {
        const productRef = db.doc(`products/${documentId(old.productId)}`);
        const productSnap = await tx.get(productRef);
        if (!productSnap.exists) fail('failed-precondition', '找不到商品，無法調整預留數量');
        const product = productSnap.data();
        const sold = Number(product.soldCount || 0) + diff;
        if (!Number.isSafeInteger(sold) || sold < 0 || (!isUnlimited(product) && sold > Number(product.stockLimit))) fail('failed-precondition', '修改後庫存不正確或超過限量');
        stockUpdate = { ref: productRef, sold };
      }
      try {
        const totalCents = old.orderKind === 'cart' ? moneyCents(old.totalAmount) : moneyCents(Number(old.price)) * next.quantity;
        if (!Number.isSafeInteger(totalCents)) fail('failed-precondition', '訂單金額超過可處理範圍');
        next.totalAmount = totalCents / 100;
      }
      catch { fail('failed-precondition', '訂單價格需要先核對，最多支援兩位小數'); }
      const financial = paymentChanges(old, next, cleaned, auth, now());
      const auditRef = editRef || db.collection('orderAudit').doc();
      if (financial) {
        if (next.paymentMethod !== '現金') fail('failed-precondition', '本店僅接受現金收款');
        await getAdmin(auth, 'cash.collect', storeOf(old));
      }
      const physical = next.status === '已取貨' && old.status !== '已取貨' ? await preparePhysicalStock(tx, db, storeOf(old), [{ productId: old.productId, quantity: old.quantity }], -1, auditRef.id, auth.uid) : () => {};
      const cashShift = financial ? await prepareCashShift(tx, db, storeOf(old), auth.uid, moneyCents(financial.amount), 'payment') : null;
      physical(); cashShift?.apply();
      if (stockUpdate) tx.update(stockUpdate.ref, { soldCount: stockUpdate.sold, updatedAt: stamp() });
      if (financial) cleaned.paymentAuditId = next.paymentAuditId = auditRef.id;
      tx.update(ref, { ...cleaned, totalAmount: next.totalAmount, version: next.version, updatedAt: next.updatedAt });
      tx.set(db.doc(`publicOrders/${orderId}`), publicOrder(next));
      tx.create(auditRef, { fingerprint: editFingerprint, storeId: storeOf(old), shiftId: cashShift?.shiftId || '', orderId, adminUid: auth.uid, fromVersion: revision(old), toVersion: next.version, fromStatus: old.status, toStatus: next.status, fromPaymentStatus: old.paymentStatus || '未記錄', toPaymentStatus: next.paymentStatus || '未記錄', fromQuantity: Number(old.quantity), toQuantity: Number(next.quantity), stockReservationDelta: diff, changedFields: Object.keys(cleaned), kind: 'order-update', reason: text(data.reason || '', '處理原因', 1000), ...(financial || {}), createdAt: stamp() });
      return { orderId, version: next.version };
    });
  }
  const voterDigest = phone => {
    if (!voterKey) fail('failed-precondition', '投票驗證服務尚未設定');
    return createHmac('sha256', voterKey).update(phone).digest('hex');
  };
  async function listWishes(data = {}) { return serialize(await readWishPage(db, data)); }
  async function createWish(data, context = {}) {
    const phone = phoneDigits(data?.phone);
    if (!/^09\d{8}$/.test(phone)) fail('invalid-argument', '手機號碼不正確');
    const requestId = documentId(data?.requestId);
    const title = text(data.title, '商品名稱', 200, true);
    const normalizedTitle = title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    if (!normalizedTitle) fail('invalid-argument', '請填寫商品名稱');
    const imageUrl = text(data.imageUrl, '圖片', 350000);
    try { validateImages(imageUrl ? [imageUrl] : []); } catch (error) { fail('invalid-argument', error.message); }
    const storeId = documentId(data.storeId || 'main');
    const wish = { id: requestId, storeId, title, description: text(data.description, '商品說明', 1000), imageUrl,
      customerName: text(data.customerName, '姓名', 80, true), phone, votes: 1, voters: [], isActive: true, createdAt: stamp(), updatedAt: stamp() };
    const digest = voterDigest(phone);
    const fingerprint = hash(JSON.stringify({ storeId, title, description: wish.description, imageUrl, customerName: wish.customerName, phone }));
    const at = now();
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const ref = db.doc(`wishes/${requestId}`);
      const existing = await tx.get(ref);
      if (existing.exists) {
        if (existing.data().requestFingerprint !== fingerprint) fail('already-exists', '請重新送出願望');
        return { id: requestId };
      }
      const titleRef = db.doc(`wishTitles/${hash(storeId === 'main' ? normalizedTitle : `${storeId}:${normalizedTitle}`)}`);
      const titleKey = await tx.get(titleRef);
      const [normalized, exact] = await Promise.all([
        tx.get(db.collection('wishes').where('normalizedTitle', '==', normalizedTitle).limit(20)),
        tx.get(db.collection('wishes').where('title', '==', title).limit(20))
      ]);
      if ([...normalized.docs, ...exact.docs].some(row => storeOf(row.data()) === storeId && row.data().isActive !== false)) fail('already-exists', '已有相同願望，請直接 +1，避免票數分散');
      if (titleKey.exists && typeof titleKey.data().wishId === 'string') {
        const previousWish = await tx.get(db.doc(`wishes/${documentId(titleKey.data().wishId)}`));
        if (previousWish.exists && previousWish.data().isActive !== false) fail('already-exists', '已有相同願望，請直接 +1，避免票數分散');
      }
      const rates = await readRates(tx, [['wish-ip', ipKey(context), 3600000, 15], ['wish-phone', phone, 86400000, 10]], at);
      tx.create(ref, { ...wish, schemaVersion: 2, normalizedTitle, requestFingerprint: fingerprint });
      tx.set(titleRef, { wishId: requestId, updatedAt: stamp() });
      tx.create(db.doc(`wishVotes/${hash(`${requestId}:${digest}`)}`), { wishId: requestId, createdAt: stamp() });
      tx.set(db.doc(`publicWishes/${requestId}`), publicWish(requestId, wish));
      writeRates(tx, rates, at);
      return { id: requestId };
    });
  }
  async function voteWish(data, context = {}) {
    const wishId = documentId(data?.wishId);
    const phone = phoneDigits(data?.phone);
    if (!/^09\d{8}$/.test(phone)) fail('invalid-argument', '手機號碼不正確');
    const digest = voterDigest(phone);
    const voteRef = db.doc(`wishVotes/${hash(`${wishId}:${digest}`)}`);
    const ref = db.doc(`wishes/${wishId}`);
    const at = now();
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const [wishSnap, voteSnap] = await Promise.all([tx.get(ref), tx.get(voteRef)]);
      const wish = wishSnap.data();
      if (!wish || wish.isActive === false) fail('not-found', '找不到這個願望');
      // Keep legacy votes; new votes store only keyed digests outside public data.
      if (voteSnap.exists || (wish.voters || []).some(value => phoneDigits(value) === phone)) return { alreadyVoted: true, votes: Number(wish.votes || 0) };
      const rates = await readRates(tx, [['vote-ip', ipKey(context), 60000, 30], ['vote-phone', phone, 3600000, 30]], at);
      const votes = Number(wish.votes || 0) + 1;
      tx.update(ref, { votes, updatedAt: stamp() });
      tx.create(voteRef, { wishId, createdAt: stamp() });
      tx.set(db.doc(`publicWishes/${wishId}`), publicWish(wishId, { ...wish, votes, updatedAt: stamp() }));
      writeRates(tx, rates, at);
      return { votes, alreadyVoted: false };
    });
  }
  async function createWishlist(data, context = {}) {
    const at = now();
    const phone = phoneDigits(data?.phone);
    if (!/^09\d{8}$/.test(phone)) fail('invalid-argument', '手機號碼不正確');
    const id = documentId(data.requestId);
    const payload = { id, storeId: documentId(data.storeId || 'main'), customerName: text(data.customerName, '姓名', 80, true), phone,
      itemName: text(data.itemName, '商品名稱', 200, true), note: text(data.note, '備註', 1000), status: '新願望' };
    const fingerprint = hash(JSON.stringify(payload));
    return db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const ref = db.doc(`wishlists/${id}`);
      const snap = await tx.get(ref);
      if (snap.exists) {
        if (snap.data().requestFingerprint !== fingerprint) fail('already-exists', '請重新送出');
        return { id };
      }
      const rates = await readRates(tx, [['wishlist-ip', ipKey(context), 3600000, 15]], at);
      tx.create(ref, { ...payload, requestFingerprint: fingerprint, createdAt: stamp(), updatedAt: stamp() });
      writeRates(tx, rates, at);
      return { id };
    });
  }
  async function syncWish(wishId) {
    await db.runTransaction(async tx => {
      const snap = await tx.get(db.doc(`wishes/${wishId}`));
      const target = db.doc(`publicWishes/${wishId}`);
      if (!snap.exists) tx.delete(target);
      else tx.set(target, publicWish(wishId, snap.data()));
    });
  }
  async function reconcileOrder(orderId, auth) {
    await getAdmin(auth);
    documentId(orderId);
    await db.runTransaction(async tx => {
      await assertWritable(tx, db, now());
      const snap = await tx.get(db.doc(`orders/${orderId}`));
      if (!snap.exists) fail('not-found', '找不到訂單');
      await getAdmin(auth, 'orders.edit', storeOf(snap.data()));
      tx.set(db.doc(`publicOrders/${orderId}`), publicOrder({ ...snap.data(), orderId }));
    });
    return { orderId };
  }
  return { commerceStatus, getAdmin, createOrder, getOrder, resolveOrderRequest, ordersByVerifiedPhone, issueOrderAccess, updateOrder, cashReport: cash.report, listWishes, createWish, voteWish, createWishlist, syncWish, reconcileOrder };
}
