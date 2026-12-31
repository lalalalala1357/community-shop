import { retailCall } from '../services/retail-api.js';
import { storeConfig } from '../store-config.js';
import { loadProfile, currentStore, setStore } from '../services/site-context.js';
const resolved = { ...storeConfig };

const escape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
function contactHref() {
  try {
    const url = new URL(resolved.contactUrl);
    return ['https:', 'tel:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
export function shoppingPolicyNotice() {
  const policies = [resolved.pickupPolicy, resolved.paymentPolicy, resolved.changeAndCancellationPolicy].filter(Boolean);
  if (!resolved.pickupPolicy || !resolved.changeAndCancellationPolicy) policies.push('取貨與取消規則尚待店家確認，預訂前請向店家確認。');
  return `<div class="notice store-policy-notice">${policies.length ? policies.map(escape).join('<br>') : '購物政策尚待設定，預訂前請向店家確認付款、取貨與取消規則。'} <a href="store.html">店家資訊</a></div>`;
}
function renderStoreInfo() {
  document.querySelectorAll('.brand').forEach(brand => { brand.textContent = resolved.name; });
  const shell = document.querySelector('.app-shell');
  if (shell) {
    const footer = document.querySelector('.store-footer') || document.createElement('footer');
    footer.className = 'store-footer container';
    footer.innerHTML = `<strong>${escape(resolved.name)}</strong><a href="store.html">取貨地點與店家資訊</a><a href="account.html">會員登入（選用）</a>${contactHref() ? `<a href="${escape(contactHref())}" rel="noopener noreferrer">${escape(resolved.contactLabel || '聯絡店家')}</a>` : ''}`;
    shell.insertBefore(footer, document.querySelector('.bottom-nav'));
  }
  const root = document.querySelector('#storeInformation');
  if (!root) return;
  const entries = [['營業時間', resolved.openingHours], ['取貨地點', resolved.pickupLocation], ['取貨說明', resolved.pickupPolicy], ['付款說明', resolved.paymentPolicy], ['修改與取消', resolved.changeAndCancellationPolicy], ['隱私與個資告知', resolved.privacyNotice]];
  root.innerHTML = `<h1>${escape(resolved.name)}</h1>${contactHref() ? `<p><a href="${escape(contactHref())}">${escape(resolved.contactLabel || '聯絡店家')}</a></p>` : ''}${entries.filter(([, value]) => value).map(([title, value]) => `<section class="store-info-section"><h2>${title}</h2><p>${escape(value)}</p></section>`).join('')}${entries.some(([, value]) => !value) ? '<p class="notice">部分營業資訊與購物政策尚待店家確認。</p>' : ''}${resolved.faqs.length ? `<section class="store-info-section"><h2>常見問題</h2>${resolved.faqs.map(item => `<details><summary>${escape(item.question)}</summary><p>${escape(item.answer)}</p></details>`).join('')}</section>` : ''}`;
}

export function initStoreInfo() {
  renderStoreInfo();
  retailCall('public.stores').then(result => {
    if (result.items.length < 2 || document.querySelector('#storeSelector')) return;
    const node = document.createElement('label'); node.id = 'storeSelector'; node.className = 'container store-selector';
    node.innerHTML = `目前門市<select aria-label="切換門市">${result.items.map(item => `<option value="${escape(item.id)}" ${item.id === currentStore() ? 'selected' : ''}>${escape(item.name)}</option>`).join('')}</select>`;
    node.querySelector('select').addEventListener('change', event => setStore(event.target.value));
    document.querySelector('header')?.after(node);
  }).catch(() => {});
  loadProfile().then(profile => {
    if (!profile.name) return;
    for (const key of Object.keys(storeConfig)) if (profile[key] !== undefined) resolved[key] = profile[key];
    renderStoreInfo();
    document.querySelectorAll('.store-policy-notice').forEach(node => { const wrapper = document.createElement('div'); wrapper.innerHTML = shoppingPolicyNotice(); node.replaceWith(wrapper.firstElementChild); });
  }).catch(() => {});
}
