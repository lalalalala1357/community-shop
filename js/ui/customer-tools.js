import { updateShopNavigation } from './shop-shell.js';
import { auth, db, doc, getDoc } from '../firebase.js';
import { retailCall, safeMutation, escape as e, moneyMinor } from '../services/retail-api.js';
import { addCart, readCart } from '../services/cart-client.js';
import { currentStore, shopHref, loadProfile } from '../services/site-context.js';
import { accessFor } from '../services/order-client.js';

function feedback(message) {
  let node = document.querySelector('#customerToolsNotice');
  if (!node) { node = document.createElement('p'); node.id = 'customerToolsNotice'; node.className = 'notice'; node.setAttribute('role', 'status'); document.querySelector('main')?.prepend(node); }
  node.textContent = message;
}
function addNavigation() { updateShopNavigation(); }
function cartFeedback() {
  document.querySelector('#cartAddedToast')?.remove();
  const count = readCart().reduce((sum, line) => sum + line.quantity, 0);
  const node = document.createElement('div'); node.id = 'cartAddedToast'; node.className = 'customer-toast simple-cart-added'; node.setAttribute('role', 'status');
  node.innerHTML = `<button type="button" class="added-close" aria-label="關閉加入成功提示">×</button><strong>已加入購物車，共 ${count} 件</strong><div><a href="${shopHref('products.html')}" class="added-continue">繼續挑商品</a><a href="${shopHref('cart.html')}" class="added-checkout">去預訂 →</a></div>`;
  node.querySelector('button').addEventListener('click', () => { node.remove(); document.querySelector('#addProductToCart')?.focus(); });
  document.body.append(node);
}
async function productTools(product) {
  const root = document.querySelector('#productDetail'); if (!root || root.querySelector('#productExtras')) return;
  const tools = document.createElement('section'); tools.id = 'productExtras'; tools.className = 'card card-body retail-stack';
  tools.innerHTML = '<div id="variantOptions"></div>';
  root.querySelector('.product-other-tools .product-small-tools')?.insertAdjacentHTML('beforeend', '<button class="text-button" id="favoriteProduct" type="button">收藏商品（需會員）</button>');
  root.querySelector('.product-buy-quantity')?.after(tools);
  if (!tools.isConnected) root.append(tools);
  const quantity = root.querySelector('#cartProductQuantity');
  function updateQuantity() {
    if (!quantity) return;
    const count = Number(quantity.value);
    const buy = document.querySelector('#addProductToCart'); if (buy) buy.textContent = Number.isSafeInteger(count) && count > 1 ? `加入購物車（${count} 份）` : '加入購物車';
    const total = document.querySelector('.simple-product-action .mobile-action-summary strong'); if (total && quantity.checkValidity()) total.textContent = `小計 ${moneyMinor(Math.round(product.price * 100) * count)}`;
    root.querySelectorAll('[data-product-step]').forEach(button => { button.disabled = Number(button.dataset.productStep) < 0 ? Number(quantity.value) <= 1 : Number(quantity.value) >= Number(quantity.max); });
  }
  root.querySelectorAll('[data-product-step]').forEach(button => button.addEventListener('click', () => { if (!quantity.checkValidity()) quantity.value = '1'; quantity.value = String(Math.max(1, Math.min(Number(quantity.max), Number(quantity.value) + Number(button.dataset.productStep)))); updateQuantity(); }));
  quantity?.addEventListener('input', updateQuantity);
  root.querySelector('#addProductToCart')?.addEventListener('click', () => {
    try { if (product.isActive === false || product.archivedAt) throw new Error('此商品目前未上架'); if (quantity && !quantity.reportValidity()) return; addCart(product, Number(quantity?.value || 1)); addNavigation(); cartFeedback(); }
    catch (error) { feedback(error.message); }
  });
  root.querySelector('#favoriteProduct')?.addEventListener('click', async () => {
    if (!auth.currentUser) { location.href = shopHref('account.html'); return; }
    try { await retailCall('account.favorite', { storeId: currentStore(), productId: product.id }); feedback('已收藏，可至會員中心查看。'); } catch (error) { feedback(error.message); }
  });
  try {
    const variants = await retailCall('public.variants', { storeId: currentStore(), parentProductId: product.parentProductId || product.id });
    tools.querySelector('#variantOptions').innerHTML = variants.items.length ? `<h3>其他規格</h3><div class="pill-row">${variants.items.map(item => `<a class="btn secondary inline" href="${shopHref(`product.html?id=${encodeURIComponent(item.id)}`)}">${e(item.variantLabel || item.name)} ${moneyMinor(Math.round(item.price * 100))}</a>`).join('')}</div>` : '';
  } catch { /* Core product details remain usable when optional variants are unavailable. */ }
}
async function orderTools(order) {
  const root = document.querySelector('#orderDetail, #orderSuccess'); if (!root || root.querySelector('#orderExtras')) return;
  const box = document.createElement('section'); box.id = 'orderExtras'; box.className = 'card card-body retail-stack';
  box.innerHTML = `${order.items ? `<h2>商品明細</h2>${order.items.map(item => `<div class="retail-list-item"><strong>${e(item.name)} ${e(item.variantLabel)}</strong><span>預訂 ${item.quantity}／已交付 ${item.deliveredQuantity}／已退款 ${item.refundedQuantity}</span><span>${moneyMinor(item.totalMinor)}</span></div>`).join('')}` : ''}
    <p class="checkout-help">到店付現金；有問題可聯絡店家協助。</p>
    ${['已下單', '可取貨'].includes(order.status) ? `<details class="customer-change-tools"><summary>需要修改或取消預訂？</summary><form id="orderChangeRequest" class="form retail-form"><h2>申請取消或修改</h2><p>送出後須由店家核准；不會立即取消或退款。</p><label>申請類型<select name="type"><option value="cancel">申請取消整筆訂單</option><option value="change">申請修改資料</option></select></label>${order.orderKind !== 'cart' ? '<label>希望修改的數量（選填）<input name="quantity" type="number" min="1" max="999"></label>' : ''}<label>希望修改的備註（選填）<textarea name="note" maxlength="1000"></textarea></label><label>申請原因<textarea name="reason" maxlength="1000" required></textarea></label><button class="btn secondary" type="submit">送出申請</button></form></details>` : ''}<div id="orderRequestHistory"></div>`;
  root.append(box);
  const proof = { orderId: order.orderId, accessToken: accessFor(order.orderId), storeId: order.storeId || currentStore() };
  async function refresh() {
    try {
      const result = await retailCall('request.listOwn', proof);
      box.querySelector('#orderRequestHistory').innerHTML = result.items.length ? `<h3>申請紀錄</h3>${result.items.map(item => `<p>${item.type === 'cancel' ? '取消' : '修改'}：${e(({ pending: '待店家處理', approved: '已核准', rejected: '未核准' })[item.status] || item.status)} ${e(item.decisionReason || '')}</p>`).join('')}` : '';
    } catch (error) { box.querySelector('#orderRequestHistory').textContent = error.message; }
  }
  box.querySelector('#orderChangeRequest')?.addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button'); button.disabled = true;
    try {
      const fields = Object.fromEntries(new FormData(form)), patch = {};
      if (fields.type === 'change') { if (fields.quantity) patch.quantity = Number(fields.quantity); if (fields.note) patch.note = fields.note; if (!Object.keys(patch).length) throw new Error('請填寫希望修改的數量或備註'); }
      await safeMutation('request.create', { ...proof, type: fields.type, reason: fields.reason, patch }, `order-request:${order.orderId}`);
      feedback('申請已送出，請等待店家核對。'); await refresh();
    } catch (error) { feedback(error.message); } finally { button.disabled = false; }
  });
  await refresh();
}
document.addEventListener('shop:product-loaded', event => productTools(event.detail));
document.addEventListener('shop:order-loaded', event => orderTools(event.detail));
document.addEventListener('shop:cart-changed', addNavigation);
addNavigation();
