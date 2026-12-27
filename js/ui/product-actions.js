const root = document.querySelector('#productDetail');
if (root) {
  const mobile = matchMedia('(max-width: 767px)');
  const modals = new Map();
  let portal, marker;
  const resize = new ResizeObserver(() => {
    if (portal) document.documentElement.style.setProperty('--product-actions-height', `${Math.ceil(portal.getBoundingClientRect().height)}px`);
  });
  function update() {
    for (const modal of root.querySelectorAll('#orderModal, #imageLightboxModal')) {
      modals.get(modal.id)?.remove();
      modals.set(modal.id, modal);
      document.body.append(modal);
    }
    if (!mobile.matches) {
      if (portal && marker?.isConnected) marker.replaceWith(portal);
      resize.disconnect();
      portal = marker = null;
      document.documentElement.style.removeProperty('--product-actions-height');
      return;
    }
    const row = root.querySelector('.product-action-row');
    if (!row) return;
    if (portal && portal !== row) { resize.unobserve(portal); portal.remove(); marker?.remove(); }
    marker = document.createComment('Product actions desktop position');
    row.replaceWith(marker);
    document.body.append(row);
    portal = row;
    resize.observe(row);
  }
  new MutationObserver(update).observe(root, { childList: true, subtree: true });
  mobile.addEventListener('change', update);
  update();
}
