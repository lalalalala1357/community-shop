import './commerce-status.js';
import './shop-shell.js';
import { readCart, updateCart, submitCart, pendingCart, recoverCart } from '../services/cart-client.js';
import { retailCall, escape as e, moneyMinor } from '../services/retail-api.js';
import { currentStore, shopHref, loadProfile } from '../services/site-context.js';
import { privateOrderHref } from '../services/order-client.js';
import { initStoreInfo } from './store-info.js';

const root = document.querySelector('#cartPage');
let quote, confirmInput, busy = false;
function checkoutStage(review) {
  const layout = root.querySelector('.checkout-layout'); if (!layout) return;
  layout.classList.toggle('is-review', review);
  root.querySelector('.checkout-main').hidden = review;
  root.querySelector('#cartBack').hidden = !review;
  root.querySelectorAll('[data-edit-only]').forEach(node => { node.hidden = review; });
  const hint = document.querySelector('.checkout-heading > p'); if (hint) hint.textContent = review ? '核對取貨人、金額與取貨資訊，確認後再送出。' : '先填姓名與手機，下一步確認金額，再送出預訂。';
  document.querySelector('#checkoutHeading')?.replaceChildren(document.createTextNode(review ? '確認預訂' : '購物車與取貨資料'));
}
let draft = {}, latestMessage = "";
function message(value) {
  latestMessage = value;
  const notice = document.querySelector('#cartMessage');
  if (notice) { notice.textContent = value; if (value) notice.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
function invalidateQuote() {
  quote = confirmInput = null;
  const target = root.querySelector('#cartQuote'); if (target) target.innerHTML = '';
  const button = root.querySelector('#cartSubmit'); if (button) button.textContent = '下一步：確認取貨與金額';
  checkoutStage(false);
  document.querySelectorAll('[data-checkout-step]').forEach(node => node.classList.toggle('active', node.dataset.checkoutStep === '1'));
}
async function render() {
  quote = confirmInput = null;
  document.querySelectorAll('[data-checkout-step]').forEach(node => node.classList.toggle('active', node.dataset.checkoutStep === '1'));
  const lines = readCart(), pending = pendingCart();
  if (!lines.length && !pending) { root.innerHTML = `<div class="empty card"><h2>還沒挑選商品</h2><p>把喜歡的商品放進購物車，就能一起預訂。</p><a class="btn" href="${shopHref('products.html')}">去逛商品</a></div>`; return; }
  const subtotal = lines.reduce((sum, line) => sum + Math.round(line.price * 100) * line.quantity, 0);
  root.innerHTML = `<div id="cartMessage" class="notice danger" role="alert">${e(latestMessage)}</div>
    ${pending ? '<div class="notice">上一筆預訂結果尚未確認，請先確認，避免重複下單。<button class="btn secondary" type="button" id="recoverCart">確認原預訂結果</button></div>' : ''}
    <div class="checkout-layout"><section class="checkout-main" aria-label="購買商品與聯絡資料">
      <div><div class="section-head"><h2>購買商品 <span class="meta">${lines.length} 項</span></h2><a class="section-more" href="${shopHref('products.html')}">繼續逛</a></div>
      <div class="card cart-items">${lines.map(line => `<article class="cart-item"><div><h3>${e(line.name)}</h3><p>單價 ${moneyMinor(Math.round(line.price * 100))}</p></div><strong>${moneyMinor(Math.round(line.price * 100) * line.quantity)}</strong><div class="cart-item-actions"><div class="quantity-control"><button type="button" data-cart-step="${e(line.productId)}" data-delta="-1" aria-label="減少 ${e(line.name)} 的數量" ${line.quantity <= 1 ? 'disabled' : ''}>−</button><input aria-label="${e(line.name)} 數量" type="number" min="1" max="999" data-cart-quantity="${e(line.productId)}" value="${line.quantity}"><button type="button" data-cart-step="${e(line.productId)}" data-delta="1" aria-label="增加 ${e(line.name)} 的數量" ${line.quantity >= 999 ? 'disabled' : ''}>＋</button></div><button class="text-button" data-cart-remove="${e(line.productId)}" type="button" aria-label="移除 ${e(line.name)}">移除</button></div></article>`).join('')}</div></div>
      <form id="cartCheckout" class="card card-body form retail-form">
        <div><h2>誰來取貨？</h2><span class="guest-note">不用註冊，也能預訂</span></div>
        <label>取貨人姓名<input name="customerName" maxlength="80" autocomplete="name" placeholder="怎麼稱呼你？" required></label>
        <label>聯絡手機<input name="phone" type="tel" inputmode="tel" autocomplete="tel" pattern="09[0-9]{8}" placeholder="09 開頭，共 10 碼" required></label>
        <details class="checkout-optional"><summary>備註、LINE 或優惠碼（選填）</summary>
          <label>LINE ID<input name="lineId" maxlength="100" autocomplete="off"></label>
          <label>給店家的備註<textarea name="note" maxlength="1000" placeholder="有需要店家留意的事，可以寫在這裡"></textarea></label>
          <label>優惠碼<input name="couponCode" maxlength="40" autocomplete="off"></label>
        </details>
        <label class="retail-check"><input name="agree" type="checkbox" required><span>我已閱讀<a href="${shopHref('store.html')}" target="_blank" rel="noopener">取貨、取消與個資說明</a></span></label>
      </form>
    </section><aside class="card card-body checkout-summary" aria-label="確認預訂">
      <h2 data-edit-only>先確認，再送出</h2><p class="checkout-help" data-edit-only>${lines.reduce((sum, line) => sum + line.quantity, 0)} 件商品・到店付現金</p>
      <div class="summary-total" data-edit-only><span>商品預估合計</span><strong>${moneyMinor(subtotal)}</strong></div>
      <p class="checkout-help" data-edit-only>下一步會讓你確認金額與取貨資訊，還不會送出訂單。不同批次的商品請分開預訂。</p>
      <div id="cartQuote" aria-live="polite" tabindex="-1"></div>
      <button class="btn" type="submit" form="cartCheckout" id="cartSubmit" ${pending || !lines.length ? 'disabled' : ''}>下一步：確認取貨與金額</button><button class="text-button checkout-back" type="button" id="cartBack" hidden>← 修改商品或取貨資料</button>
      <p class="checkout-help" style="margin:12px 0 0">不需要填信用卡，也不會線上扣款。</p>
    </aside></div>`;
  function changeQuantity(productId, quantity) {
    if (busy) return;
    try { updateCart(productId, quantity); render(); } catch (error) { message(error.message); render(); }
  }
  root.querySelectorAll('[data-cart-quantity]').forEach(input => input.addEventListener('change', () => changeQuantity(input.dataset.cartQuantity, Number(input.value))));
  root.querySelectorAll('[data-cart-step]').forEach(button => button.addEventListener('click', () => {
    const line = readCart().find(line => line.productId === button.dataset.cartStep);
    if (line) changeQuantity(line.productId, line.quantity + Number(button.dataset.delta));
  }));
  root.querySelectorAll('[data-cart-remove]').forEach(button => button.addEventListener('click', () => changeQuantity(button.dataset.cartRemove, 0)));
  root.querySelector('#recoverCart')?.addEventListener('click', async event => {
    event.target.disabled = true;
    try { const result = await recoverCart(); location.href = shopHref(privateOrderHref(result.orderId, result.accessToken)); }
    catch (error) { message(error.message); event.target.disabled = false; }
  });
  const form = root.querySelector('#cartCheckout');
  checkoutStage(false);
  root.querySelector('#cartBack').addEventListener('click', () => { invalidateQuote(); form.querySelector('[name="customerName"]').focus(); });
  for (const [key, value] of Object.entries(draft)) { const input = form.elements.namedItem(key); if (input) { if (input.type === 'checkbox') input.checked = value === 'on'; else input.value = value; } }
  form.addEventListener('input', () => { draft = Object.fromEntries(new FormData(form)); invalidateQuote(); });
  form.addEventListener('invalid', event => { event.target.closest('details')?.setAttribute('open', ''); }, true);
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (busy || pendingCart()) return;
    const button = root.querySelector('#cartSubmit'); busy = true; button.disabled = true;
    const controls = [...root.querySelectorAll('[data-cart-quantity], [data-cart-step], [data-cart-remove]')];
    const disabledBefore = controls.map(node => node.disabled); controls.forEach(node => { node.disabled = true; });
    const fields = [...form.querySelectorAll('input,textarea')];
    const values = Object.fromEntries(new FormData(form));
    fields.forEach(input => { input.disabled = true; });
    try {
      message('');
      const profile = await loadProfile();
      if (!profile.configured) throw new Error('店家資訊尚未設定完成，請先聯絡店家確認');
      const data = { ...values, agree: undefined, storeId: currentStore(), lines: readCart().map(line => ({ productId: line.productId, quantity: line.quantity })), couponCode: (values.couponCode || '').toUpperCase() };
      const fingerprint = JSON.stringify(data);
      if (confirmInput !== fingerprint) {
        button.textContent = '正在確認金額…';
        quote = await retailCall('cart.quote', data); confirmInput = fingerprint;
        const target = root.querySelector('#cartQuote');
        target.innerHTML = `<h3>資料對了，就可以送出</h3><p>取貨人：${e(values.customerName)}<br>手機：${e(values.phone)}</p>${quote.items.map(item => `<div class="quote-line"><span>${e(item.name)} ${e(item.variantLabel)} × ${item.quantity}</span><strong>${moneyMinor(item.totalMinor)}</strong></div>`).join('')}<p class="checkout-help">商品合計 ${moneyMinor(quote.subtotalMinor)}・優惠 ${moneyMinor(quote.discountMinor)}</p><div class="summary-total"><span>到店付現金</span><strong>${moneyMinor(quote.totalMinor)}</strong></div><div class="quote-pickup"><strong>取貨地點</strong>${e(quote.pickupLocation || profile.pickupLocation)}<strong style="margin-top:10px">取貨時間</strong>${e(quote.pickupTime ? new Date(quote.pickupTime).toLocaleString('zh-TW') : '依店家通知')}</div>`;
        button.textContent = '確認送出預訂';
        checkoutStage(true);
        document.querySelectorAll('[data-checkout-step]').forEach(node => node.classList.toggle('active', node.dataset.checkoutStep === '2'));
        target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'center', behavior: 'smooth' }); return;
      }
      button.textContent = '正在送出預訂…';
      const result = await submitCart({ ...data, expectedTotalMinor: quote.totalMinor, lines: quote.items.map(item => ({ productId: item.productId, quantity: item.quantity, expectedPriceMinor: item.unitPriceMinor })) });
      location.href = shopHref(`order-success.html?id=${encodeURIComponent(result.orderId)}#key=${encodeURIComponent(result.accessToken)}`);
    } catch (error) { message(error.message || '預訂失敗，請保留原內容後再試'); button.textContent = confirmInput ? '確認送出預訂' : '下一步：確認取貨與金額'; }
    finally {
      busy = false; button.disabled = !!pendingCart();
      controls.forEach((node, index) => { node.disabled = disabledBefore[index]; }); fields.forEach(input => { input.disabled = false; });
      if (pendingCart() && !root.querySelector('#recoverCart')) render();
    }
  });
}
initStoreInfo();
render().catch(error => { root.textContent = error.message; });
