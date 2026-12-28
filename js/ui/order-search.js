import { querySavedOrders } from '../services/order-client.js';

export async function initOrderSearchPage({ normalizeOrder, findOrder, card, sortOrders, activeStatuses, historyStatuses, escape, copyText }) {
  const form = document.querySelector('#searchForm'), results = document.querySelector('#searchResults');
  const submit = form.querySelector('button[type="submit"], .btn');
  const sort = document.querySelector('#orderSearchSort');
  let orders = [], failures = [], nextOffset = null, phone = '', tab = 'all', direction = 'latest', generation = 0, busy = false;
  function searching(value) {
    busy = value; submit.disabled = value; submit.textContent = value ? '查詢中...' : '查詢訂單'; form.setAttribute('aria-busy', String(value));
  }
  function render() {
    const titles = { all: '全部訂單', active: '進行中訂單', history: '歷史訂單' };
    const list = sortOrders(orders.filter(order => tab === 'active' ? activeStatuses.includes(order.status) : tab === 'history' ? historyStatuses.includes(order.status) : true), direction);
    document.querySelectorAll('.orderTab').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
    results.innerHTML = `<div class="section-head"><h2>${titles[tab]}</h2><p>已載入 ${orders.length} 筆</p></div>
      ${failures.length ? `<div class="notice" role="status">部分訂單暫時無法查詢，其餘訂單仍正常顯示。<ul>${failures.map(row => `<li>${escape(row.orderId)}：${escape(row.message)}</li>`).join('')}</ul><button class="btn secondary inline" type="button" data-retry-orders>重新查詢</button></div>` : ''}
      <div class="grid">${list.length ? list.map(card).join('') : `<div class="empty card">${orders.length ? `目前沒有${titles[tab]}` : failures.length ? '請核對查詢碼，或向店家確認身分後取得新查詢碼。' : '查無訂單'}</div>`}</div>
      ${nextOffset !== null ? '<button class="btn secondary" type="button" data-more-orders>載入更多訂單</button>' : ''}`;
    results.querySelectorAll('.copyOrderCardId').forEach(button => button.addEventListener('click', async () => {
      try { await copyText(button.dataset.orderId || ''); button.textContent = '已複製'; } catch { button.textContent = '複製失敗，請手動保存'; }
    }));
    results.querySelector('[data-retry-orders]')?.addEventListener('click', () => form.requestSubmit());
    results.querySelector('[data-more-orders]')?.addEventListener('click', () => loadSaved(false));
  }
  async function loadSaved(reset) {
    if (busy) return;
    const token = ++generation;
    searching(true);
    const more = results.querySelector('[data-more-orders]'); if (more) more.disabled = true;
    try {
      const page = await querySavedOrders(phone, { offset: reset ? 0 : nextOffset });
      if (token !== generation) return;
      const combined = [...(reset ? [] : orders), ...page.orders.map(normalizeOrder)];
      orders = [...new Map(combined.map(order => [order.orderId, order])).values()];
      failures = [...(reset ? [] : failures), ...page.failures]; nextOffset = page.nextOffset;
      if (reset) tab = orders.some(order => activeStatuses.includes(order.status)) ? 'active' : 'all';
      render();
    } catch (error) {
      if (token === generation) {
        if (reset) results.innerHTML = `<div class="notice">${escape(error.message || '查詢失敗，請稍後重試')}</div>`;
        else { const notice = document.createElement('p'); notice.className = 'notice'; notice.textContent = error.message; results.append(notice); if (more) more.disabled = false; }
      }
    } finally { if (token === generation) searching(false); }
  }
  document.querySelectorAll('.orderTab').forEach(button => button.addEventListener('click', () => { tab = button.dataset.tab; render(); }));
  sort?.addEventListener('change', () => { direction = sort.value; render(); });
  const modeButtons = [...form.querySelectorAll('[data-search-mode]')];
  function switchMode(mode) {
    for (const name of ['phone', 'orderId', 'accessCode']) {
      const input = form.elements.namedItem(name), visible = mode === 'phone' ? name === 'phone' : name !== 'phone';
      input.closest('.field').hidden = !visible; input.disabled = !visible;
    }
    modeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.searchMode === mode)));
  }
  modeButtons.forEach(button => button.addEventListener('click', () => switchMode(button.dataset.searchMode)));
  if (modeButtons.length) switchMode('phone');
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (busy) return;
    const data = new FormData(form), id = String(data.get('orderId') || '').trim();
    phone = String(data.get('phone') || '').trim();
    if (!id && !phone) { results.textContent = '請輸入手機號碼或訂單編號。'; return; }
    if (!id) { orders = []; failures = []; nextOffset = null; await loadSaved(true); return; }
    const token = ++generation; searching(true); results.textContent = '訂單查詢中...';
    try {
      const order = await findOrder(id, String(data.get('accessCode') || '').trim() || undefined);
      if (token !== generation) return;
      orders = order ? [order] : []; failures = []; nextOffset = null;
      tab = orders.some(order => activeStatuses.includes(order.status)) ? 'active' : 'all'; render();
    } catch (error) { if (token === generation) results.innerHTML = `<div class="notice">查詢失敗：${escape(error.message || '請稍後再試')}</div>`; }
    finally { if (token === generation) searching(false); }
  });
}
