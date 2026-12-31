import { readCart } from '../services/cart-client.js';
import { shopHref } from '../services/site-context.js';

const paths = {
  shop: '<path d="m3 9 2-5h14l2 5M4 10v10h16V10M9 20v-6h6v6M3 9c0 3 4 3 4 0 0 3 5 3 5 0 0 3 5 3 5 0 0 3 4 3 4 0"/>',
  cart: '<path d="M3 4h2l3 12h11l2-8H6M9 20h.01M18 20h.01"/>',
  order: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const links = [['products.html', '逛商品', 'shop'], ['cart.html', '購物車', 'cart'], ['order-search.html', '我的訂單', 'order']];
export function updateShopNavigation() {
  if (!document.body.classList.contains('customer-ui')) return;
  let count = 0;
  try { count = readCart().reduce((total, line) => total + line.quantity, 0); } catch {}
  document.querySelectorAll('[data-cart-count]').forEach(badge => {
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.hidden = !count;
  });
}
if (!document.body.dataset.page?.startsWith('admin') && document.body.dataset.page !== 'login' && !document.querySelector('#retailWorkspace')) {
  document.body.classList.add('customer-ui');
  const file = location.pathname.split('/').pop() || 'index.html';
  const active = file === 'index.html' || file === 'product.html' ? 'products.html' : file.startsWith('order-') ? 'order-search.html' : file;
  const markup = links.map(([path, label, name]) => `<a href="${shopHref(path)}" ${active === path ? 'class="active" aria-current="page"' : ''} ${name === 'cart' ? 'data-cart-link' : ''}>${icon(name)}<span>${label}</span>${name === 'cart' ? '<span class="cart-count" data-cart-count hidden></span>' : ''}</a>`).join('');
  document.querySelector('header .nav')?.replaceChildren();
  const topNav = document.querySelector('header .nav');
  if (topNav) { topNav.innerHTML = markup; topNav.setAttribute('aria-label', '購物導覽'); }
  let bottom = document.querySelector('.bottom-nav');
  if (!bottom) { bottom = document.createElement('nav'); bottom.className = 'bottom-nav'; (document.querySelector('.app-shell') || document.body).append(bottom); }
  if (bottom) { bottom.innerHTML = markup; bottom.setAttribute('aria-label', '手機購物導覽'); }
  const skip = document.createElement('a'); skip.className = 'skip-link'; skip.href = '#mainContent'; skip.textContent = '跳到主要內容';
  const main = document.querySelector('main'); if (main) { main.id ||= 'mainContent'; document.body.prepend(skip); }
  updateShopNavigation();
  document.addEventListener('shop:cart-changed', updateShopNavigation);
}
