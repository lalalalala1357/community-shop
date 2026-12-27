import { fail, documentId } from './domain.js';

export const roles = Object.freeze({
  owner: ['*'],
  manager: ['admin.access', 'orders.read', 'orders.edit', 'orders.pickup', 'cash.collect', 'cash.refund', 'inventory.restock', 'products.manage', 'campaigns.manage', 'inventory.manage', 'suppliers.manage', 'purchases.manage', 'requests.manage', 'notifications.manage', 'reports.read', 'shifts.manage', 'coupons.manage', 'announcements.manage', 'wishes.manage'],
  cashier: ['admin.access', 'orders.read', 'orders.pickup', 'cash.collect', 'requests.read', 'notifications.read', 'shifts.manage'],
  purchaser: ['admin.access', 'orders.read', 'products.manage', 'campaigns.manage', 'inventory.manage', 'suppliers.manage', 'purchases.manage', 'reports.inventory']
});
export const storeOf = data => data?.storeId || 'main';
export async function principal(db, auth) {
  if (!auth?.uid) fail('unauthenticated', '請先登入管理員帳號');
  const snap = await db.doc(`adminUsers/${auth.uid}`).get();
  const data = snap.data();
  if (data?.enabled === false) fail('permission-denied', '此帳號已停用');
  if (auth.token?.admin === true && !data?.role) return { uid: auth.uid, role: 'owner', storeIds: ['*'], capabilities: roles.owner };
  if (data?.enabled !== true) fail('permission-denied', '此帳號沒有管理權限');
  const role = data.role || 'owner';
  if (!roles[role]) fail('permission-denied', '帳號角色設定不正確');
  const storeIds = data.storeIds || (data.role ? ['main'] : ['*']);
  if (!Array.isArray(storeIds) || !storeIds.length) fail('permission-denied', '帳號沒有可操作的門市');
  return { uid: auth.uid, role, storeIds, capabilities: roles[role] };
}
export async function authorize(db, auth, capability = 'admin.access', storeId) {
  const user = await principal(db, auth);
  storeId ||= user.storeIds.includes('*') ? 'main' : user.storeIds[0];
  documentId(storeId);
  if (!user.storeIds.includes('*') && !user.storeIds.includes(storeId)) fail('permission-denied', '此帳號不能操作這個門市');
  if (!user.capabilities.includes('*') && !user.capabilities.includes(capability)) fail('permission-denied', '此操作需要較高權限');
  return user;
}
