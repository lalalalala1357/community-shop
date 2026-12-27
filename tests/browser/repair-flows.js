import assert from 'node:assert/strict';

export async function repairFlows({ page, adminPage, customer, admin, db }) {
  const url = (site, path) => `${site.base}/${path}${path.includes('?') ? '&' : '?'}emulator=1`;
  const future = new Date(Date.now() + 7 * 86400000).toISOString();
  const batch = db.batch();
  for (let index = 0; index < 31; index++) batch.set(db.doc(`products/paged-${String(index).padStart(2, '0')}`), {
    name: `分頁商品 ${String(index).padStart(2, '0')}`, price: index + 1, soldCount: 0, stockLimit: 10, isActive: true,
    category: '分頁測試', deadline: future, pickupTime: future, pickupLocation: 'Synthetic', createdAt: new Date(Date.now() + index)
  });
  batch.set(db.doc('productCategories/paged'), { name: '分頁測試' });
  const injectedCategory = '<img src=x onerror="globalThis.__categoryInjection=true">';
  batch.set(db.doc('productCategories/injection'), { name: injectedCategory });
  await batch.commit();
  await page.goto(url(customer, 'products.html?category=' + encodeURIComponent('分頁測試')));
  await page.locator('.product-card:not(.product-card-skeleton)').first().waitFor();
  assert.equal(await page.locator('#categoryFilter img').count(), 0);
  assert.equal(await page.evaluate(() => Boolean(globalThis.__categoryInjection)), false);
  const links = () => page.locator('#productList .product-card a[href*="product.html"]').evaluateAll(nodes => [...new Set(nodes.map(node => node.getAttribute('href')))]);
  const first = await links(); assert.equal(first.length, 12);
  await page.locator('[data-page-next]').click();
  await page.waitForFunction(() => document.querySelector('.pagination .meta')?.textContent === '第 2 頁');
  const second = await links(); assert.equal(second.length, 12); assert.equal(first.some(id => second.includes(id)), false);
  await page.locator('[data-page-prev]').click();
  assert.deepEqual(await links(), first);
  await page.locator('#productSearch').fill('分頁商品 00');
  await page.waitForFunction(() => document.querySelectorAll('#productList .product-card:not(.product-card-skeleton)').length === 1);
  assert.ok((await page.locator('#productList').innerText()).includes('分頁商品 00'));

  // Revoking one locally saved credential must not hide the valid receipt.
  await page.goto(url(customer, 'order-search.html'));
  await page.evaluate(async () => {
    const { rememberAccess } = await import('./js/services/order-client.js');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('0912345678'));
    const digest = [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
    rememberAccess('revoked-lookup', 'A'.repeat(43), digest);
  });
  await page.locator('[name="phone"]').fill('0912345678');
  await page.locator('#searchForm button[type="submit"]').click();
  await page.getByText('部分訂單暫時無法查詢，其餘訂單仍正常顯示。', { exact: false }).waitFor();
  await page.locator('.orderTab[data-tab="all"]').click();
  assert.ok(await page.locator('.order-card').count() >= 1);

  // Five files fail visibly before creating any product or partial gallery.
  await adminPage.goto(url(admin, 'admin-products.html'));
  await adminPage.locator('#newProductBtn').click();
  const form = adminPage.locator('#productForm');
  for (const [key, value] of Object.entries({ name: '不得部分儲存', price: '10', spec: 'Test', deadline: future.slice(0, 16), pickupTime: future.slice(0, 16), pickupLocation: 'Synthetic' })) await form.locator(`[name="${key}"]`).fill(value);
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  await form.locator('[name="images"]').setInputFiles(Array.from({ length: 5 }, (_, index) => ({ name: `fixture-${index}.png`, mimeType: 'image/png', buffer: pixel })));
  await form.locator('button').click();
  await form.locator('.product-save-error').filter({ hasText: '最多上傳 4 張' }).waitFor();
  assert.equal((await db.collection('products').where('name', '==', '不得部分儲存').get()).size, 0);
  await adminPage.locator('#closeProductModal').click();

  // Archive is reversible and does not destroy historical image/order references.
  adminPage.once('dialog', dialog => dialog.accept());
  await adminPage.locator('.deleteProduct[data-id="paged-00"]').click();
  await adminPage.waitForFunction(() => !document.querySelector('.deleteProduct[data-id="paged-00"]') || document.querySelector('.deleteProduct[data-id="paged-00"]').closest('tr')?.innerText.includes('下架'));
  assert.equal((await db.doc('products/paged-00').get()).exists, true);
  assert.equal((await db.doc('products/paged-00').get()).data().isActive, false);
  assert.ok((await db.doc('products/paged-00').get()).data().archivedAt);

  // RC2 refunded a delivered order. Only this explicit physical-return action
  // releases its stock; the new audit must not change its financial receipt.
  const cashOrder = (await db.collection('orders').where('productId', '==', 'cash-product').get()).docs[0];
  assert.equal(cashOrder.data().stockDisposition, 'awaiting-return');
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 2);
  await adminPage.goto(url(admin, `order-detail.html?id=${cashOrder.id}&admin=1`));
  const confirmReturn = dialog => dialog.accept(dialog.type() === 'prompt' ? '實物完整退回並核對可販售' : undefined);
  adminPage.on('dialog', confirmReturn);
  await Promise.all([adminPage.waitForEvent('load'), adminPage.locator('#restockReturnBtn').click()]);
  adminPage.off('dialog', confirmReturn);
  assert.equal((await db.doc('products/cash-product').get()).data().soldCount, 0);
  assert.equal((await cashOrder.ref.get()).data().paymentStatus, '已退款');
  assert.equal((await cashOrder.ref.get()).data().stockDisposition, 'restocked');
  console.log('Repair browser flows passed: real catalog pagination/search, category escaping, partial saved-order recovery, image limits, archival and explicit physical restocking.');
}
