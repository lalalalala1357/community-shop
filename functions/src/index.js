import { getAuth } from 'firebase-admin/auth';
import { createRetail } from './retail-service.js';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret, defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import { createCommerce } from './commerce.js';
import { CommerceError } from './domain.js';

initializeApp();
const db = getFirestore();
const wishHashKey = defineSecret('WISH_HASH_KEY');
const emulator = process.env.FUNCTIONS_EMULATOR === 'true';
const region = emulator ? 'asia-east1' : defineString('COMMERCE_REGION');
const options = { region, enforceAppCheck: !emulator, maxInstances: 10, minInstances: 0, memory: '256MiB', cpu: 1, concurrency: 20, timeoutSeconds: 180 };
const service = () => createCommerce(db);
const wishService = () => createCommerce(db, { voterKey: emulator ? 'demo-only-wish-hash-key' : wishHashKey.value() });
function callable(action, { secret = false } = {}) {
  return onCall({ ...options, ...(secret && !emulator ? { secrets: [wishHashKey] } : {}) }, async request => {
    const started = Date.now();
    try { return await action(request); }
    catch (error) {
      logger.warn('Commerce request failed', { code: error instanceof CommerceError ? error.code : 'internal', durationMs: Date.now() - started });
      if (error instanceof CommerceError) throw new HttpsError(error.code, error.message);
      throw new HttpsError('internal', '服務暫時無法完成，請使用相同請求重試或聯絡店家');
    }
  });
}
const context = request => ({ ip: request.rawRequest.ip, auth: request.auth });
export const commerceStatus = callable(request => service().commerceStatus(request.data?.storeId || 'main'));
export const createOrder = callable(request => service().createOrder(request.data, context(request)));
export const getOrder = callable(request => service().getOrder(request.data, context(request)));
export const resolveOrderRequest = callable(request => service().resolveOrderRequest(request.data, context(request)));
export const ordersByVerifiedPhone = callable(request => service().ordersByVerifiedPhone(request.data, request.auth));
export const adminAuthorize = callable(async request => { const user = await service().getAdmin(request.auth); return { authorized: true, ...user }; });
export const adminIssueOrderAccess = callable(request => service().issueOrderAccess(request.data, request.auth));
export const adminUpdateOrder = callable(request => service().updateOrder(request.data, request.auth));
export const adminCashReport = callable(request => service().cashReport(request.auth, request.data?.storeId || 'main'));
export const adminReconcileOrder = callable(request => service().reconcileOrder(request.data.orderId, request.auth));
export const listPublicWishes = callable(request => service().listWishes(request.data));
export const createWish = callable(request => wishService().createWish(request.data, context(request)), { secret: true });
export const voteWish = callable(request => wishService().voteWish(request.data, context(request)), { secret: true });
export const createWishlist = callable(request => service().createWishlist(request.data, context(request)));
export const projectWish = onDocumentWritten({ document: 'wishes/{wishId}', region }, event => service().syncWish(event.params.wishId));

export const retail = callable(request => createRetail(db, { authAdmin: getAuth() }).call(request.data?.action, request.data?.data || {}, request.auth, context(request)));
