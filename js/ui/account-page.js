import './commerce-status.js';
import './shop-shell.js';
import { auth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut } from '../firebase.js';
import { retailCall, escape as e, moneyMinor, safeMutation } from '../services/retail-api.js';
import { currentStore, loadProfile, shopHref } from '../services/site-context.js';
import { forgetSavedAccess } from '../services/order-client.js';
import { initStoreInfo } from './store-info.js';

const root = document.querySelector('#accountPage');
let generation = 0;
function notice(value) { const node = document.querySelector('#accountNotice'); if (node) node.textContent = value; }
async function submit(form, callback) {
  form.addEventListener('submit', async event => {
    event.preventDefault(); const button = form.querySelector('button[type="submit"], button'); button.disabled = true;
    try { await callback(Object.fromEntries(new FormData(form))); } catch (error) { notice(error.message || '操作失敗，請稍後再試'); }
    finally { button.disabled = false; }
  });
}
async function render(user) {
  const token = ++generation;
  if (!user) {
    root.innerHTML = `<p id="accountNotice" class="notice" role="status"></p><div class="retail-two">
      <form id="accountLogin" class="form card card-body retail-form"><h2>會員登入</h2><label>電子郵件<input name="email" type="email" autocomplete="username" required></label><label>密碼<input name="password" type="password" autocomplete="current-password" required></label><button class="btn" type="submit">登入</button><button class="btn secondary" id="accountReset" type="button">寄送密碼重設信</button></form>
      <form id="accountRegister" class="form card card-body retail-form"><h2>建立會員帳號</h2><p>會員可跨裝置查詢已歸戶的訂單。仍可使用原有訂單查詢碼。</p><label>電子郵件<input name="email" type="email" autocomplete="email" required></label><label>密碼<input name="password" type="password" minlength="8" autocomplete="new-password" required></label><label class="retail-check"><input name="agree" type="checkbox" required>我已閱讀<a href="${shopHref('store.html')}" target="_blank" rel="noopener">店家個資告知</a></label><button class="btn" type="submit">建立帳號</button></form></div>`;
    const login = root.querySelector('#accountLogin'), register = root.querySelector('#accountRegister');
    submit(login, async data => { await signInWithEmailAndPassword(auth, data.email, data.password); });
    submit(register, async data => {
      const profile = await loadProfile();
      if (!profile.privacyNotice) throw new Error('店家個資告知尚未設定，請聯絡店家');
      await createUserWithEmailAndPassword(auth, data.email, data.password);
    });
    root.querySelector('#accountReset').addEventListener('click', async event => {
      event.target.disabled = true;
      try { const email = login.querySelector('[name="email"]').value.trim(); if (!email) throw new Error('請先填寫登入電子郵件'); await sendPasswordResetEmail(auth, email); notice('若此帳號可重設密碼，請查收電子郵件。'); }
      catch (error) { notice(error.message); } finally { event.target.disabled = false; }
    });
    return;
  }
  root.innerHTML = '<p class="notice">會員資料讀取中…</p>';
  try {
    const profile = await retailCall('account.profile', { storeId: currentStore() });
    if (token !== generation) return;
    root.innerHTML = `<p id="accountNotice" class="notice" role="status"></p><section class="card card-body"><div class="section-head"><div><h2>我的會員中心</h2><p>${e(user.email || '')}</p></div><button class="btn secondary" id="accountLogout" type="button">登出並清除此裝置查詢紀錄</button></div><p>付款方式：到店現金。登出不會刪除訂單。</p>${!user.emailVerified ? '<button class="btn secondary" type="button" id="accountVerify">寄送信箱驗證信</button>' : '<span class="status status-green">信箱已驗證</span>'}</section>
      <div class="retail-two"><form id="memberProfile" class="form card card-body retail-form"><h2>聯絡資料</h2><label>姓名<input name="name" maxlength="80" value="${e(profile.name || '')}" required></label><label>手機<input name="phone" inputmode="tel" value="${e(profile.phone || '')}"></label><label>LINE ID<input name="lineId" maxlength="100" value="${e(profile.lineId || '')}"></label><label class="retail-check"><input type="checkbox" name="acceptPrivacy" required>同意店家依<a href="${shopHref('store.html')}">個資告知</a>處理資料</label><button class="btn" type="submit">儲存聯絡資料</button></form>
      <form id="linkMemberOrder" class="form card card-body retail-form"><h2>將舊訂單加入帳號</h2><p>需持有正確查詢碼，不能只靠輸入手機號碼認領。</p><label>訂單編號<input name="orderId" required></label><label>訂單查詢碼<input name="accessToken" autocomplete="off" required></label><button class="btn secondary" type="submit">核對並歸戶</button></form></div>
      <section class="card card-body"><h2>我的訂單</h2><div id="memberOrders" class="retail-stack"></div><button class="btn secondary" id="memberMoreOrders" type="button" hidden>載入更多訂單</button></section>
      <section class="card card-body"><h2>收藏商品</h2><div id="memberFavorites" class="retail-stack"></div></section>
      <form id="privacyRequest" class="form card card-body retail-form"><h2>個資處理申請</h2><p>店家會核對申請；交易與收退款紀錄依店家保存規則處理，不會因送出申請就自動刪除。</p><label>申請說明<textarea name="reason" maxlength="1000" required></textarea></label><button class="btn secondary" type="submit">送出申請</button></form>`;
    submit(root.querySelector('#memberProfile'), async data => { await retailCall('account.save', { ...data, storeId: currentStore(), acceptPrivacy: data.acceptPrivacy === 'on' }); notice('聯絡資料已儲存。'); });
    submit(root.querySelector('#linkMemberOrder'), async data => { await retailCall('account.linkOrder', { ...data, storeId: currentStore() }); notice('訂單已加入帳號。'); await orders(true); });
    submit(root.querySelector('#privacyRequest'), async data => { await retailCall('account.privacyRequest', { ...data, storeId: currentStore() }); notice('已收到個資處理申請，待店家核對。'); });
    root.querySelector('#accountLogout').addEventListener('click', async () => { try { forgetSavedAccess(); await signOut(auth); } catch (error) { notice(error.message); } });
    root.querySelector('#accountVerify')?.addEventListener('click', async event => { event.target.disabled = true; try { await sendEmailVerification(auth.currentUser); notice('驗證信已送出，完成後請重新登入。'); } catch (error) { notice(error.message); event.target.disabled = false; } });
    let cursor = null, loaded = [];
    async function orders(reset = false) {
      const button = root.querySelector('#memberMoreOrders'); button.disabled = true;
      try {
        const page = await retailCall('account.orders', { storeId: currentStore(), cursor: reset ? null : cursor });
        if (token !== generation) return;
        loaded = [...(reset ? [] : loaded), ...page.items]; cursor = page.cursor;
        root.querySelector('#memberOrders').innerHTML = loaded.length ? loaded.map(order => `<a class="retail-list-item" href="${shopHref(`order-detail.html?id=${encodeURIComponent(order.orderId)}&member=1`)}"><strong>${e(order.orderId)}</strong><span>${e(order.productName)}／${e(order.status)}／${moneyMinor(Math.round(order.totalAmount * 100))}</span></a>`).join('') : '<p>目前沒有歸戶訂單。可使用上方查詢碼核對舊訂單。</p>';
        button.hidden = !cursor;
      } catch (error) { notice(error.message); } finally { button.disabled = false; }
    }
    root.querySelector('#memberMoreOrders').addEventListener('click', () => orders());
    await orders(true);
    const favorites = await retailCall('account.favorites', { storeId: currentStore() });
    if (token !== generation) return;
    root.querySelector('#memberFavorites').innerHTML = favorites.items.length ? favorites.items.map(item => `<div class="retail-list-item"><a href="${shopHref(`product.html?id=${encodeURIComponent(item.productId)}`)}">${e(item.name)}</a><button class="btn secondary inline" type="button" data-unfavorite="${e(item.productId)}">取消收藏</button></div>`).join('') : '<p>尚未收藏商品，可在商品詳細頁加入。</p>';
    root.querySelectorAll('[data-unfavorite]').forEach(button => button.addEventListener('click', async () => { try { await retailCall('account.favorite', { storeId: currentStore(), productId: button.dataset.unfavorite, enabled: false }); button.closest('.retail-list-item').remove(); } catch (error) { notice(error.message); } }));
  } catch (error) { if (token === generation) root.textContent = error.message || '會員資料讀取失敗'; }
}
initStoreInfo();
onAuthStateChanged(auth, user => render(user));
