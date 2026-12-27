import './commerce-status.js';
import { readCart, updateCart, submitCart, pendingCart, recoverCart } from '../services/cart-client.js';
import { retailCall, escape as e, moneyMinor } from '../services/retail-api.js';
import { currentStore, shopHref, loadProfile } from '../services/site-context.js';
import { privateOrderHref } from '../services/order-client.js';
import { initStoreInfo } from './store-info.js';

const root = document.querySelector('#cartPage');
let quote, quoteInput, confirmInput;
let draft = {};
const message = value => { const notice = document.querySelector('#cartMessage'); if (notice) notice.textContent = value; };
async function render() {
  quote = quoteInput = confirmInput = null;
  const lines = readCart(), pending = pendingCart();
  if (!lines.length && !pending) { root.innerHTML = `<div class="empty card"><h2>購物車目前是空的</h2><a class="btn" href="${shopHref('products.html')}">繼續挑選商品</a></div>`; return; }
  root.innerHTML = `<p class="notice">預訂不需線上付款，請到店取貨時支付現金。不同門市或取貨批次請分開預訂。</p>
    <div id="cartMessage" class="notice" role="status"></div>
    ${pending ? '<div class="notice">上一筆預訂結果尚未確認。<button class="btn secondary" type="button" id="recoverCart">確認原預訂結果</button></div>' : ''}
    <div class="retail-stack">${lines.map(line => `<article class="card card-body cart-line"><div><strong>${e(line.name)}</strong><p>單價參考 ${moneyMinor(Math.round(line.price * 100))}</p></div><label>數量<input type="number" min="1" max="999" data-cart-quantity="${e(line.productId)}" value="${line.quantity}"></label><button class="btn secondary" data-cart-remove="${e(line.productId)}" type="button">移除</button></article>`).join('')}</div>
    <form id="cartCheckout" class="card card-body form retail-form">
      <h2>預訂資料</h2>
      <label>姓名<input name="customerName" maxlength="80" autocomplete="name" required></label>
      <label>手機<input name="phone" inputmode="tel" autocomplete="tel" pattern="09[0-9]{8}" placeholder="09 開頭十碼" required></label>
      <label>LINE ID（選填）<input name="lineId" maxlength="100"></label>
      <label>備註（選填）<textarea name="note" maxlength="1000"></textarea></label>
      <label>優惠碼（選填）<input name="couponCode" maxlength="40" autocomplete="off"></label>
      <label class="retail-check"><input name="agree" type="checkbox" required>我已閱讀<a href="${shopHref('store.html')}" target="_blank" rel="noopener">店家取貨、取消及個資說明</a></label>
      <div id="cartQuote" aria-live="polite"></div><button class="btn" type="submit" id="cartSubmit">確認預訂內容</button>
    </form>`;
  root.querySelectorAll('[data-cart-quantity]').forEach(input => input.addEventListener('change', () => { try { updateCart(input.dataset.cartQuantity, Number(input.value)); render(); } catch (error) { message(error.message); } }));
  root.querySelectorAll('[data-cart-remove]').forEach(button => button.addEventListener('click', () => { updateCart(button.dataset.cartRemove, 0); render(); }));
  root.querySelector('#recoverCart')?.addEventListener('click', async event => { event.target.disabled = true; try { const result = await recoverCart(); location.href = shopHref(privateOrderHref(result.orderId, result.accessToken)); } catch (error) { message(error.message); event.target.disabled = false; } });
  const form = root.querySelector('#cartCheckout');
  for (const [key,value] of Object.entries(draft)) { const input = form.elements.namedItem(key); if (input) { if(input.type === 'checkbox') input.checked = value === 'on'; else input.value = value; } }
  form.addEventListener('input', () => { draft = Object.fromEntries(new FormData(form)); confirmInput = null; root.querySelector('#cartSubmit').textContent = '確認預訂內容'; });
  form.addEventListener('submit', async event => {
    event.preventDefault(); const button = root.querySelector('#cartSubmit'); button.disabled = true;
    try {
      const profile = await loadProfile();
      if (!profile.configured) throw new Error('店家資訊尚未設定完成，請先聯絡店家確認');
      const values = Object.fromEntries(new FormData(form));
      const data = { ...values, agree: undefined, storeId: currentStore(), lines: readCart().map(line => ({ productId: line.productId, quantity: line.quantity })), couponCode: values.couponCode.toUpperCase() };
      const fingerprint = JSON.stringify(data);
      if (confirmInput !== fingerprint) {
        quote = await retailCall('cart.quote', data); quoteInput = fingerprint; confirmInput = fingerprint;
        root.querySelector('#cartQuote').innerHTML = `<h3>請再次確認</h3>${quote.items.map(item => `<p>${e(item.name)} ${e(item.variantLabel)} × ${item.quantity}：${moneyMinor(item.totalMinor)}</p>`).join('')}<p>商品合計 ${moneyMinor(quote.subtotalMinor)}／優惠 ${moneyMinor(quote.discountMinor)}</p><strong class="price">到店應付現金 ${moneyMinor(quote.totalMinor)}</strong><p>取貨：${e(quote.pickupLocation || profile.pickupLocation)} ${e(quote.pickupTime ? new Date(quote.pickupTime).toLocaleString('zh-TW') : '')}</p>`;
        button.textContent = '確認送出現金預訂'; return;
      }
      const result = await submitCart({ ...data, expectedTotalMinor: quote.totalMinor, lines: quote.items.map(item => ({ productId: item.productId, quantity: item.quantity, expectedPriceMinor: item.unitPriceMinor })) });
      location.href = shopHref(`order-success.html?id=${encodeURIComponent(result.orderId)}#key=${encodeURIComponent(result.accessToken)}`);
    } catch (error) { message(error.message || '預訂失敗，請保留原內容後再試'); }
    finally { button.disabled = false; }
  });
}
initStoreInfo();
render().catch(error => { root.textContent = error.message; });
