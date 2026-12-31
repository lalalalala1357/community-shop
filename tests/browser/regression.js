import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { rc1Flows } from './rc1-flows.js';
import { rc2Flows } from './rc2-flows.js';
import { retailFlows } from './retail-flows.js';
import { repairFlows } from './repair-flows.js';

if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')) throw new Error('Browser regression requires loopback emulators.');
if (!process.env.ADMIN_WORKSPACE) throw new Error('Set ADMIN_WORKSPACE to the isolated admin checkout.');
const app = initializeApp({ projectId: 'demo-community-shop' }, 'browser-regression');
const db = getFirestore(app);
const adminRoot = resolve(process.env.ADMIN_WORKSPACE);
async function host(root) {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
      const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!file.startsWith(`${root}${sep}`) || !['.html', '.js', '.css', '.svg'].includes(extname(file))) { response.writeHead(404).end(); return; }
      await stat(file);
      response.setHeader('Content-Type', { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }[extname(file)]);
      response.end(await readFile(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const customer = await host(resolve('.'));
const admin = await host(adminRoot);
const browser = await chromium.launch({ headless: true, ...(existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } : {}) });
const errors = [];
mkdirSync('test-results', { recursive: true });
const contexts = [];
async function context(options = {}) {
  const ctx = await browser.newContext({ timezoneId: 'Asia/Taipei', ...options });
  // Fail closed if a browser test accidentally attempts real Firestore or Authentication.
  await ctx.route(/https:\/\/(?:firestore|identitytoolkit|securetoken)\.googleapis\.com\//, route => { errors.push('Unexpected production Firebase request'); return route.abort(); });
  await ctx.route(/https:\/\/[^/]+\.(?:cloudfunctions\.net|run\.app)\//, route => { errors.push('Unexpected cloud Functions request'); return route.abort(); });
  contexts.push(ctx);
  ctx.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  return ctx;
}
try {
  const cleared = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-community-shop/databases/(default)/documents`, { method: 'DELETE' });
  assert.equal(cleared.ok, true, 'synthetic browser fixtures must start from an empty demo database');
  await db.doc('commerceRuntime/checkout').set({ acceptingOrders: true });
  const future = new Date(Date.now() + 7 * 86400000).toISOString();
  await db.doc('products/browser-product').set({ id: 'browser-product', name: '瀏覽器測試商品', spec: '測試規格', price: 21, isActive: true, stockLimit: 10, soldCount: 0, deadline: future, pickupTime: future, pickupLocation: '隔離測試取貨點', category: '測試', imageStorageVersion: 2 });
  await db.doc('productCategories/test').set({ name: '測試' });
  await db.doc('announcements/test').set({ content: '隔離測試公告', isActive: true });
  const account = await getAuth(app).createUser({ email: 'browser-admin@example.test', password: 'isolated-demo-only-password' });
  await db.doc(`adminUsers/${account.uid}`).set({ enabled: true });

  const ctx = await context({ viewport: { width: 1365, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${customer.base}/product.html?id=browser-product&emulator=1`);
  if (!await page.locator('#openOrderModalBtn').isVisible()) await page.locator('.product-other-tools summary').click();
  await page.locator('#openOrderModalBtn').click();
  await page.locator('#orderForm input[name="customerName"]').fill('隔離瀏覽器測試');
  await page.locator('#orderForm input[name="phone"]').fill('0912345678');
  await page.locator('#orderQuantity').fill('2');
  await page.locator('#orderSubmitBtn').click();
  await page.locator('#orderConfirmPanel').waitFor({ state: 'visible' });
  assert.equal((await db.collection('orders').get()).size, 0, 'first confirmation must not create an order');
  await page.locator('#orderSubmitBtn').click();
  await page.waitForURL(/order-success\.html/);
  await page.locator('.receipt-tools summary').click();
  await page.locator('#copyOrderAccessBtn').waitFor();
  const orderId = new URL(page.url()).searchParams.get('id');
  const accessToken = await page.locator('#copyOrderAccessBtn').getAttribute('data-copy');
  assert.equal((await db.doc(`orders/${orderId}`).get()).data().totalAmount, 42);
  await page.screenshot({ path: 'test-results/order-success-desktop.png', fullPage: true, animations: 'disabled' });
  await page.goto(`${customer.base}/order-search.html?emulator=1`);
  await page.locator('[data-search-mode="code"]').click();
  await page.locator('input[name="orderId"]').fill(orderId);
  await page.locator('input[name="accessCode"]').fill(accessToken);
  await page.locator('#searchForm button[type="submit"]').click();
  await page.locator('.order-card').waitFor();
  assert.ok((await page.locator('.order-card').innerText()).includes('NT$ 42'));

  const adminContext = await context({ viewport: { width: 1365, height: 900 } });
  const adminPage = await adminContext.newPage();
  await adminPage.goto(`${admin.base}/admin-login.html?emulator=1`);
  await adminPage.locator('input[name="email"]').fill('browser-admin@example.test');
  await adminPage.locator('input[name="password"]').fill('isolated-demo-only-password');
  await adminPage.locator('#loginForm button[type="submit"]').click();
  await adminPage.waitForURL(/admin-workspace\.html/);
  await adminPage.goto(`${admin.base}/admin.html?emulator=1`);
  await adminPage.locator('#recentOrdersList .dashboard-list-item').waitFor();
  await adminPage.goto(`${admin.base}/order-detail.html?id=${orderId}&admin=1&emulator=1`);
  await adminPage.locator('#editOrderDetailBtn').click();
  await adminPage.locator('#orderFormAdmin input[name="quantity"]').fill('3');
  adminPage.once('dialog', dialog => dialog.accept());
  await Promise.all([adminPage.waitForEvent('load'), adminPage.locator('#orderFormAdmin button').click()]);
  await adminPage.locator('#editOrderDetailBtn').waitFor();
  assert.equal((await db.doc(`orders/${orderId}`).get()).data().quantity, 3);
  assert.equal((await db.doc(`publicOrders/${orderId}`).get()).data().totalAmount, 63);
  await adminPage.screenshot({ path: 'test-results/admin-order-desktop.png', fullPage: true, animations: 'disabled' });
  const secondDialog = dialog => dialog.accept();
  adminPage.on('dialog', secondDialog);
  await Promise.all([adminPage.waitForEvent('load'), adminPage.locator('#adminCancelOrderBtn').click()]);
  adminPage.off('dialog', secondDialog);
  assert.equal((await db.doc('products/browser-product').get()).data().soldCount, 0);

  await db.doc('products/recovery-product').set({ ...((await db.doc('products/browser-product').get()).data()), id: 'recovery-product', name: '逾時復原測試', price: 7, stockLimit: 1 });
  const recoveryPage = await ctx.newPage();
  await recoveryPage.goto(`${customer.base}/product.html?id=recovery-product&emulator=1`);
  if (!await recoveryPage.locator('#openOrderModalBtn').isVisible()) await recoveryPage.locator('.product-other-tools summary').click();
  await recoveryPage.locator('#openOrderModalBtn').click();
  await recoveryPage.locator('#orderForm input[name="customerName"]').fill('逾時測試');
  await recoveryPage.locator('#orderForm input[name="phone"]').fill('0987654321');
  await recoveryPage.locator('#orderSubmitBtn').click();
  await recoveryPage.route('**/asia-east1/createOrder', async route => { await route.fetch(); await route.abort('timedout'); }, { times: 1 });
  recoveryPage.once('dialog', dialog => dialog.accept());
  await recoveryPage.locator('#orderSubmitBtn').click();
  await recoveryPage.waitForFunction(() => document.querySelector('#orderSubmitBtn')?.disabled === false);
  await recoveryPage.reload();
  await recoveryPage.locator('#recoverPendingOrderBtn').click();
  await recoveryPage.waitForURL(/order-detail\.html/);
  await recoveryPage.locator('#orderDetail .info-list').waitFor();
  assert.equal((await db.collection('orders').get()).size, 2, 'lost response recovery must not create a duplicate');
  assert.equal((await db.doc('products/recovery-product').get()).data().soldCount, 1);
  await recoveryPage.close();

  await page.goto(`${customer.base}/wish.html?emulator=1`);
  await page.locator('#wishForm input[name="title"]').fill('瀏覽器願望');
  await page.locator('#wishForm input[name="customerName"]').fill('測試');
  await page.locator('#wishForm input[name="phone"]').fill('0987654321');
  await page.locator('#wishForm button').click();
  await page.locator('.wish-card').waitFor();
  const wishes = await db.collection('wishes').get();
  assert.equal(wishes.docs[0].data().votes, 1);
  await adminPage.goto(`${admin.base}/admin-wishes.html?emulator=1`);
  await adminPage.locator('.toggleWishAcceptedBtn').click();
  await adminPage.locator('.toggleWishAcceptedBtn').filter({ hasText: '取消採納' }).waitFor();
  assert.equal((await db.doc(`wishes/${wishes.docs[0].id}`).get()).data().isAccepted, true);
  await rc1Flows({ page, adminPage, customer, admin, db, wishId: wishes.docs[0].id, orderId });
  await rc2Flows({ page, adminPage, customer, admin, db });
  await repairFlows({ page, adminPage, customer, admin, db });
  const injection = '<img src=x onerror="globalThis.__legacyInjection=true">';
  await db.doc('wishes/legacy-injection').set({ title: '舊資料轉義測試', description: injection, imageUrl: 'x" onerror="globalThis.__legacyInjection=true', customerName: injection, phone: '0912345678', votes: 1, voters: [], isActive: true });
  await adminPage.goto(`${admin.base}/admin-wishes.html?emulator=1`);
  await adminPage.locator('.wish-card').filter({ hasText: '舊資料轉義測試' }).waitFor();
  assert.equal(await adminPage.locator('img[onerror]').count(), 0);
  assert.equal(await adminPage.evaluate(() => Boolean(globalThis.__legacyInjection)), false);
  await db.doc('orders/legacy-injection').set({ orderId: 'legacy-injection', customerName: injection, productName: injection, note: injection, adminNote: injection, phone: '0912345678', productId: 'browser-product', price: 21, quantity: 1, totalAmount: 21, status: '可取貨', pickupTime: future, pickupLocation: injection });
  await adminPage.goto(`${admin.base}/admin-pickup.html?emulator=1`);
  await adminPage.locator('.confirmPickup[data-id="legacy-injection"]').waitFor();
  assert.equal(await adminPage.locator('img[onerror]').count(), 0);
  assert.equal(await adminPage.evaluate(() => Boolean(globalThis.__legacyInjection)), false);

  await db.doc('wishes/legacy-id" data-untrusted="yes').set({ title: '舊識別碼安全輸出', votes: 1, isActive: true });
  await page.goto(`${customer.base}/wish.html?emulator=1`);
  await page.locator('.wish-card').filter({ hasText: '舊識別碼安全輸出' }).waitFor();
  assert.equal(await page.locator('[data-untrusted]').count(), 0);
  for (const [name, viewport] of [['iphone', { width: 390, height: 844 }], ['android', { width: 360, height: 800 }], ['ipad', { width: 820, height: 1180 }], ['desktop', { width: 1365, height: 900 }]]) {
    await page.setViewportSize(viewport);
    for (const route of ['index.html', 'products.html', 'product.html?id=browser-product', 'wish.html', 'order-search.html', 'store.html']) {
      await page.goto(`${customer.base}/${route}${route.includes('?') ? '&' : '?'}emulator=1`);
      await page.locator('main').waitFor();
      if (route.startsWith('product.html')) await page.locator('#openOrderModalBtn').waitFor({ state: 'attached' });
      if (route === 'products.html') await page.locator('.product-card:not(.product-card-skeleton)').first().waitFor();
      if (route === 'index.html') await page.locator('#latestProductList .product-card:not(.product-card-skeleton)').first().waitFor();
      if (route === 'wish.html') await page.locator('.wish-card').first().waitFor();
      const overflowing = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      if (overflowing) {
        await page.screenshot({ path: `test-results/overflow-${name}-${route.split('.')[0]}.png`, fullPage: true });
        console.error(await page.evaluate(() => [...document.querySelectorAll('main *')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).slice(0, 10).map(node => ({ tag: node.tagName, id: node.id, className: node.className }))));
      }
      assert.equal(overflowing, false, `${name}: ${route} horizontal overflow`);
      if (route.startsWith('product.html')) {
        await page.waitForFunction(() => { const img = document.querySelector('.product-gallery img'); return img?.complete && img.naturalWidth > 0; });
        if (viewport.width < 768) {
          const recommendation = page.locator('#relatedProductsList .product-card:not(.product-card-skeleton)').first();
          await recommendation.waitFor({ state: 'visible' });
          await recommendation.scrollIntoViewIfNeeded();
          for (const id of ['addProductToCart']) assert.equal(await page.locator(`#${id}`).evaluate(button => {
            const box = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
          }), true, `${name}: ${id} obscured by recommendation/navigation`);
          await page.screenshot({ path: `test-results/product-actions-${name}.png`, animations: 'disabled' });
          if (!await page.locator('#openOrderModalBtn').isVisible()) await page.locator('.product-other-tools summary').click();
  await page.locator('#openOrderModalBtn').click();
          await page.locator('#orderModal.open').waitFor();
          for (const id of ['closeOrderModal', 'orderSubmitBtn']) {
            await page.locator(`#${id}`).scrollIntoViewIfNeeded();
            assert.equal(await page.locator(`#${id}`).evaluate(button => {
              const box = button.getBoundingClientRect();
              return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
            }), true, `${name}: modal ${id} obscured by fixed actions`);
          }
          await page.locator('#closeOrderModal').click();
          await page.locator('#orderModal').waitFor({ state: 'hidden' });
          await page.evaluate(() => scrollTo(0, 0));
        }
      }
      if (route.startsWith('product.html') || route === 'order-search.html') await page.screenshot({ path: `test-results/${route.split('.')[0]}-${name}.png`, fullPage: true, animations: 'disabled' });
    }
  }
  await retailFlows({ page, adminPage, customer, admin, db, app, context });
  assert.deepEqual(errors, []);
  console.log('Browser regression passed: checkout, lost-response recovery, private query, admin edit/cancel, wish adoption, 24 viewport checks; no production Firebase requests.');
} finally {
  await Promise.all(contexts.map(ctx => ctx.close()));
  await browser.close();
  await Promise.all([new Promise(done => customer.server.close(done)), new Promise(done => admin.server.close(done))]);
  await db.terminate();
  await deleteApp(app);
}
