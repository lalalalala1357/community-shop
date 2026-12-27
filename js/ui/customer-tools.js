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
function addNavigation() {
  const nav = document.querySelector('.header .nav, header .nav, .nav');
  if (nav && !document.querySelector('[data-cart-link]')) {
    const cart = document.createElement('a'); cart.href = shopHref('cart.html'); cart.dataset.cartLink = 'true'; cart.textContent = '購物車'; nav.append(cart);
    const account = document.createElement('a'); account.href = shopHref('account.html'); account.textContent = '會員'; nav.append(account);
  }
  try { document.querySelectorAll('[data-cart-link]').forEach(link => { link.textContent = `購物車 ${readCart().reduce((sum, line) => sum + line.quantity, 0) || ''}`.trim(); }); } catch {}
}
async function productTools(product) {
  const root = document.querySelector('#productDetail'); if (!root || root.querySelector('#productExtras')) return;
  const tools = document.createElement('section'); tools.id = 'productExtras'; tools.className = 'card card-body retail-stack';
  tools.innerHTML = '<h2>一起挑選</h2><p>同一取貨批次的商品可放入購物車一起預訂，付款仍為到店現金。</p><div class="pill-row"><button class="btn secondary" id="addProductToCart" type="button">加入購物車</button><button class="btn secondary" id="favoriteProduct" type="button">收藏商品</button></div><div id="variantOptions"></div>';
  root.append(tools);
  tools.querySelector('#addProductToCart').addEventListener('click', () => {
    try { if (product.isActive === false || product.archivedAt) throw new Error('此商品目前未上架'); addCart(product, Number(document.querySelector('#orderQuantity')?.value || 1)); addNavigation(); feedback('已加入購物車，可繼續挑選同批次商品。'); }
    catch (error) { feedback(error.message); }
  });
  tools.querySelector('#favoriteProduct').addEventListener('click', async () => {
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
    <p>付款方式：到店現金。退款與實物回庫由店家分別核對。</p>
    ${['已下單', '可取貨'].includes(order.status) ? `<form id="orderChangeRequest" class="form retail-form"><h2>申請取消或修改</h2><p>送出後須由店家核准；不會立即取消或退款。</p><label>申請類型<select name="type"><option value="cancel">申請取消整筆訂單</option><option value="change">申請修改資料</option></select></label>${order.orderKind !== 'cart' ? '<label>希望修改的數量（選填）<input name="quantity" type="number" min="1" max="999"></label>' : ''}<label>希望修改的備註（選填）<textarea name="note" maxlength="1000"></textarea></label><label>申請原因<textarea name="reason" maxlength="1000" required></textarea></label><button class="btn secondary" type="submit">送出申請</button></form>` : ''}<div id="orderRequestHistory"></div>`;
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
