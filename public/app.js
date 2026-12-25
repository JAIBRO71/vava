const icons = {
  grid: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  menu: '<path d="M4 5h16v14H4zM8 9h8M8 13h5"/>',
  receipt: '<path d="M6 3l3 2 3-2 3 2 3-2v18l-3-2-3 2-3-2-3 2zM9 9h6M9 13h6"/>',
  settings: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM10 2h4l1 3 3 1 3 3-2 3 2 3-3 3-3 1-1 3h-4l-1-3-3-1-3-3 2-3-2-3 3-3 3-1z"/>',
  kitchen: '<path d="M7 14a5 5 0 1 1 2-9 4 4 0 0 1 6 0 5 5 0 1 1 2 9v6H7zM7 17h10"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 9V6l14-3v3M16 12h5v4h-5a2 2 0 0 1 0-4z"/>',
  bag: '<path d="M5 8h14l2 13H3zM9 9V6a3 3 0 0 1 6 0v3"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  edit: '<path d="M4 20l4-1 12-12-3-3L5 16zM14 7l3 3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
  print: '<path d="M6 8V3h12v5M6 17H3V9h18v8h-3M6 14h12v7H6z"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6"/>'
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const time = d => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const dateTime = d => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const today = d => new Date(d).toDateString() === new Date().toDateString();
const dateLabel = () => new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const nav = [['overview','Overview','grid'], ['menu','Menu & stock','menu'], ['billing','Billing counter','receipt'], ['kitchens','Kitchen tickets','kitchen'], ['settings','Settings','settings']];
let state = { menu: [], orders: [], kitchens: [], settings: { name: 'Campus Canteen', theme: 'forest', logo: '' } }, page = 'overview', query = '', filter = 'All', kitchenView = 'All', billingView = 'today', modal = null, toastTimer, nfcScan;
async function request(path, method = 'GET', data) {
  const response = await fetch('/api/' + path, { method, headers: { 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Something went wrong');
  return result;
}
async function refresh() {
  const data = await request('state');
  state = { ...data, settings: { name: 'Campus Canteen', theme: 'forest', logo: '', ...data.settings } };
  render();
}
function toast(message) { const el = document.querySelector('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3000); }
const kitchenName = id => state.kitchens.find(k => k.id === Number(id))?.name || 'Kitchen';
function badge(label) { const cls = { Paid: 'green', Ready: 'green', Prepared: 'green', Active: 'green', Available: 'green', Collected: 'muted', Closed: 'muted', Inactive: 'muted', Preparing: 'amber', New: 'blue', Pending: 'amber', 'Awaiting payment': 'amber' }[label] || 'muted'; return `<span class="badge ${cls}"><i></i>${esc(label)}</span>`; }
function waitingMinutes(value) { const t = new Date(value).getTime(); return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 60000)) : 0; }
function waitingLabel(value) { const m = waitingMinutes(value); return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'; }
function shell(content) {
  return `<div class="layout"><aside class="sidebar"><div class="brand"><div class="brand-mark">${state.settings.logo ? `<img src="${esc(state.settings.logo)}" alt="">` : icon('kitchen')}</div><div><strong>${esc(state.settings.name)}</strong><small>Operations console</small></div></div><div class="nav-label">WORKSPACE</div><nav>${nav.map(([id, title, glyph]) => `<button class="nav-item ${page === id ? 'active' : ''}" data-nav="${id}">${icon(glyph)}<span>${title}</span></button>`).join('')}</nav><div class="sidebar-bottom"><div class="location-mark">CC</div><div><strong>Canteen workspace</strong><small>Local demo</small></div></div></aside><main><header class="topbar"><div class="breadcrumb">Workspace <span>/</span> <b>${nav.find(n => n[0] === page)[1]}</b></div><div class="top-right"><span class="live"><i></i> Local system</span><div class="avatar">CC</div></div></header><div class="content">${content}</div></main></div>`;
}
function heading(title, sub, action = '') { return `<div class="heading"><div><div class="eyebrow">CANTEEN OPERATIONS</div><h1>${title}</h1><p>${sub}</p></div>${action}</div>`; }
function orderRows(orders, empty = 'No orders to show yet.') {
  if (!orders.length) return `<div class="empty">${esc(empty)}</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Order</th><th>Student ID</th><th>Time</th><th>Total</th><th>Payment</th><th>Status</th><th>Estimated ready</th><th></th></tr></thead><tbody>${orders.map(o => `<tr><td><b class="order-id">#${o.number}</b></td><td>${esc(o.studentId)}</td><td>${time(o.createdAt)}</td><td><b>${money(o.total)}</b></td><td>${badge(o.payment)}</td><td>${badge(o.status)}</td><td>${readyEstimate(o)}</td><td><button class="text-button" data-order="${esc(o.id)}">View</button></td></tr>`).join('')}</tbody></table></div>`;
}
function readyEstimate(o) {
  if (o.status === 'Closed') return 'Closed';
  if (o.status === 'Collected') return 'Collected';
  if (o.status === 'Ready') return 'Ready';
  if (o.status === 'Preparing' && (o.items || []).some(i => i.status === 'Prepared')) return 'Some items ready';
  if (o.estimatedReadyAt) return new Date(o.estimatedReadyAt).getTime() <= Date.now() ? 'Due soon' : time(o.estimatedReadyAt);
  return o.estimatedMinutes ? '~' + o.estimatedMinutes + ' min after ordering' : '—';
}
function overview() {
  const orders = state.orders.filter(o => today(o.createdAt)), paid = orders.filter(o => o.payment === 'Paid');
  const metrics = [
    ['Today’s orders', orders.length, 'bag', 'Orders created today', 'sage'],
    ['Paid sales', money(paid.reduce((s, o) => s + o.total, 0)), 'wallet', 'Confirmed payments', 'sand'],
    ['Awaiting pickup', orders.filter(o => o.status === 'Ready').length, 'check', 'Ready for students', 'mint']
  ];
  const staff = state.staff || [];
  return heading('Operations overview', `A live view of your canteen’s daily activity.`, `<button class="primary" data-action="new-order">${icon('plus')} New order</button>`) +
    `<div class="date-line">${icon('clock')} ${dateLabel()}</div><div class="metrics">${metrics.map(([label, value, glyph, desc, color]) => `<article class="metric"><div class="metric-top"><span>${label}</span><div class="metric-icon ${color}">${icon(glyph)}</div></div><strong>${value}</strong><small>${desc}</small></article>`).join('')}</div>` +
    `<section class="panel"><div class="panel-heading"><div><div class="eyebrow">ORDER ACTIVITY</div><h2>Recent orders today</h2></div><button class="secondary" data-nav="billing">View billing ${icon('arrow')}</button></div>${orderRows(orders.slice(0, 6), 'No orders placed today yet.')}</section>` +
    `<section class="kitchen-section"><div class="section-title"><div><div class="eyebrow">PREPARATION</div><h2>Kitchen overview</h2></div><button class="text-button" data-nav="kitchens">View tickets ${icon('arrow')}</button></div><div class="kitchen-grid">${state.kitchens.map(k => { const tickets = orders.flatMap(o => o.tickets || []).filter(t => t.kitchenId === k.id && t.status !== 'Prepared' && t.status !== 'Collected' && t.status !== 'Closed'); return `<article class="kitchen-card"><div class="kitchen-code">${k.short}</div><strong>${esc(k.name)}</strong><small>${tickets.length} open ${tickets.length === 1 ? 'ticket' : 'tickets'} today</small></article>`; }).join('')}</div></section>` +
    `<section class="panel staff-section"><div class="panel-heading"><div><div class="eyebrow">KITCHEN STAFF</div><h2>Staff work today</h2></div><span class="field-help">Billing today: ${paid.length} paid · ${orders.length} ${orders.length === 1 ? 'order' : 'orders'} placed</span></div><div class="table-wrap"><table><thead><tr><th>Staff</th><th>Kitchen</th><th>Orders worked</th><th>Dishes ready</th><th>Quantity</th><th>All time</th></tr></thead><tbody>${staff.length ? staff.map(s => { const t = s.stats?.today || { orders: 0, dishes: 0, quantity: 0 }; const a = s.stats?.allTime || { orders: 0, dishes: 0, quantity: 0 }; return `<tr><td><b>${esc(s.name)}</b>${s.active ? '' : ' <span class="badge muted"><i></i>Inactive</span>'}</td><td>${esc(kitchenName(s.kitchenId))}</td><td><b>${t.orders}</b></td><td>${t.dishes}</td><td>${t.quantity}</td><td>${a.orders} orders · ${a.dishes} dishes</td></tr>`; }).join('') : '<tr><td colspan="6"><div class="empty">No staff accounts yet.</div></td></tr>'}</tbody></table></div></section>`;
}
function menuPage() {
  const items = state.menu.filter(i => (filter === 'All' || i.kitchenId === Number(filter)) && `${i.name} ${i.category} ${i.description || ''}`.toLowerCase().includes(query.toLowerCase()));
  return heading('Menu & stock', 'Manage food items, pricing, descriptions, photos and kitchen availability.', `<button class="primary" data-action="new-item">${icon('plus')} Add item</button>`) +
    `<section class="panel"><div class="toolbar"><label class="search">${icon('search')}<input id="menu-search" placeholder="Search menu" value="${esc(query)}"></label><select id="kitchen-filter" aria-label="Filter by kitchen"><option value="All">All kitchens</option>${state.kitchens.map(k => `<option value="${k.id}" ${filter === String(k.id) ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></div><div class="table-wrap"><table><thead><tr><th>Item</th><th>Category</th><th>Kitchen</th><th>Price</th><th>Stock</th><th>Availability</th><th></th></tr></thead><tbody>${items.map(i => `<tr><td><div class="menu-item-cell"><span class="item-thumb">${photoMarkup(i.image, i.name)}</span><div><b>${esc(i.name)}</b>${i.description ? `<small class="item-description">${esc(i.description)}</small>` : ''}</div></div></td><td>${esc(i.category)}</td><td>${esc(kitchenName(i.kitchenId))}</td><td>${money(i.price)}</td><td>${i.stock}</td><td>${badge(i.stock ? 'Ready' : 'Collected').replace(i.stock ? 'Ready' : 'Collected', i.stock ? 'Available' : 'Sold out')}</td><td><div class="row-actions"><button class="text-button" data-edit="${esc(i.id)}">${icon('edit')} Edit</button><button class="text-button delete-button" data-delete="${esc(i.id)}">Delete</button></div></td></tr>`).join('')}</tbody></table>${items.length ? '' : '<div class="empty">No matching items.</div>'}</div></section>`;
}
function billingPage() {
  const allOrders = state.orders, todayOrders = allOrders.filter(o => today(o.createdAt));
  const showAll = billingView === 'all', shown = showAll ? allOrders : todayOrders;
  return heading('Billing counter', 'Orders reach kitchens immediately. Confirm cash or online payments and hand over orders as students arrive.', `<button class="secondary" data-action="payment-report">Payment report</button> <button class="primary" data-action="new-order">${icon('plus')} New order</button>`) +
    `<section class="panel"><div class="panel-heading"><div><div class="eyebrow">BILLING</div><h2>${showAll ? 'All order history' : 'Today’s orders'}</h2><small class="field-help">${showAll ? allOrders.length + ' orders across all dates' : todayOrders.length + ' ' + (todayOrders.length === 1 ? 'order' : 'orders') + ' placed today'} · older orders stay in history for billing and payment reports</small></div><div class="row-actions"><button class="${showAll ? 'secondary' : 'primary'}" data-action="billing-today">Today</button><button class="${showAll ? 'primary' : 'secondary'}" data-action="billing-all">All history</button></div></div>${orderRows(shown, showAll ? 'No orders in history yet.' : 'No orders placed today yet.')}</section>`;
}
function kitchensPage() {
  const orders = state.orders.filter(o => today(o.createdAt));
  const itemStatus = (ticket, line) => (ticket.order.items.find(oi => oi.id === line.id) || {}).status || 'New';
  const perKitchen = state.kitchens.map(k => ({
    kitchen: k,
    tickets: orders.flatMap(o => (o.tickets || []).filter(t => t.kitchenId === k.id && t.status !== 'Collected' && t.status !== 'Closed').map(t => ({ ...t, order: o })))
  }));
  const totalOpen = perKitchen.reduce((n, entry) => n + entry.tickets.length, 0);
  const summary = perKitchen.map(({ kitchen: k, tickets }) => {
    const qty = tickets.reduce((n, t) => n + (t.items || []).reduce((a, i) => a + i.quantity, 0), 0);
    const pendingQty = tickets.reduce((n, t) => n + (t.items || []).filter(i => { const st = itemStatus(t, i); return st !== 'Prepared' && st !== 'Collected'; }).reduce((a, i) => a + i.quantity, 0), 0);
    const oldest = tickets.length ? tickets.reduce((a, t) => new Date(t.order.createdAt) < new Date(a.order.createdAt) ? t : a) : null;
    return `<article class="kitchen-card open-ticket-card"><div class="open-card-head"><div class="kitchen-code">${k.short}</div><strong>${tickets.length} open ${tickets.length === 1 ? 'ticket' : 'tickets'}</strong></div><div class="open-card-name">${esc(k.name)}</div><small>${pendingQty} items still preparing · ${qty} total quantity</small><small>${oldest ? 'Oldest opened ' + time(oldest.order.createdAt) + ' · waiting ' + waitingLabel(oldest.order.createdAt) : 'All clear — no open tickets'}</small></article>`;
  }).join('');
  return heading('Kitchen tickets', `Today only (${dateLabel()}) — ${totalOpen} open ${totalOpen === 1 ? 'ticket' : 'tickets'}. Uncollected orders close automatically at the end of the day. Print a ticket and have staff scan each dish QR to mark it ready, then scan the student pickup QR at handover.`) +
    `<section class="open-summary"><div class="section-title"><div><div class="eyebrow">OPEN TICKETS</div><h2>Open tickets at a glance</h2></div><span class="field-help">Live summary by kitchen · updates every 5 seconds</span></div><div class="kitchen-grid">${summary}</div></section>` +
    `<div class="toolbar kitchen-toolbar"><label>Kitchen view <select id="ticket-kitchen-filter"><option value="All">All kitchens</option>${state.kitchens.map(k => `<option value="${k.id}" ${kitchenView === String(k.id) ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label><span class="live"><i></i> Live updates</span></div><div class="ticket-grid">${perKitchen.filter(({ kitchen }) => kitchenView === 'All' || kitchen.id === Number(kitchenView)).map(({ kitchen: k, tickets }) => {
      return `<section class="panel ticket-column"><div class="ticket-heading"><div class="kitchen-code">${k.short}</div><div><h2>${esc(k.name)}</h2><small class="ticket-kitchen-meta">${tickets.length} open ${tickets.length === 1 ? 'ticket' : 'tickets'}</small></div></div>${tickets.length ? tickets.map(t => {
        const items = t.items.map(i => {
          const st = itemStatus(t, i);
          return `<li class="ticket-item"><span>${i.quantity} × ${esc(i.name)}</span>${st === 'Prepared' || st === 'Collected' ? badge(st === 'Prepared' ? 'Ready' : 'Collected') : `<button class="text-button" data-order-id="${esc(t.order.id)}" data-item-id="${esc(i.id)}">Mark ready</button>`}</li>`;
        });
        const pendingCount = t.items.filter(i => { const st = itemStatus(t, i); return st !== 'Prepared' && st !== 'Collected'; }).length;
        const meta = [`Student ${esc(t.order.studentId)}`, `Opened ${time(t.order.createdAt)} · waiting ${waitingLabel(t.order.createdAt)}`];
        if (t.order.pickupAt) meta.push(`Pickup ${time(t.order.pickupAt)}`);
        if (t.order.payment !== 'Paid') meta.push('Payment pending');
        return `<article class="ticket"><div class="ticket-head"><b>#${t.order.number}</b>${badge(t.status)}</div><div class="ticket-meta">${meta.map(text => `<span>${text}</span>`).join('')}</div>${t.order.note ? `<div class="ticket-note">Note: ${esc(t.order.note)}</div>` : ''}<ul class="ticket-items">${items.join('')}</ul><div class="ticket-actions"><button class="secondary" data-print="${esc(t.id)}">${icon('print')} Print</button>${pendingCount > 1 ? `<button class="text-button" data-prepare="${esc(t.id)}">Mark all ready</button>` : ''}</div></article>`;
      }).join('') : `<div class="empty">No open tickets for ${esc(k.name)} today.</div>`}</section>`;
    }).join('')}</div>`;
}
function render() { applyTheme(state.settings.theme); document.querySelector('#app').innerHTML = shell(({ overview, menu: menuPage, billing: billingPage, kitchens: kitchensPage, settings: settingsPage })[page]()); previewSettings(); }
function openModal(title, content) { modal = title; document.querySelector('#modal-root').innerHTML = `<div class="overlay"><section class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="dialog-head"><h2>${esc(title)}</h2><button class="icon-button" data-action="close" aria-label="Close">${icon('close')}</button></div>${content}</section></div>`; }
function closeModal() { nfcScan?.abort(); nfcScan = null; modal = null; document.querySelector('#modal-root').innerHTML = ''; }
function deleteItemModal(id) {
  const item = state.menu.find(i => i.id === id); if (!item) return;
  openModal('Remove menu item', `<div class="detail"><p>Remove <b>${esc(item.name)}</b> from the menu?</p><p>Past orders will keep their item details.</p><div class="row-actions"><button class="secondary" data-action="close">Cancel</button><button class="danger" data-confirm-delete="${esc(id)}">Remove item</button></div></div>`);
}
function photoMarkup(image, name = '') {
  return image ? `<img src="${esc(image)}" alt="${esc(name)}">` : `<span class="photo-placeholder">${icon('kitchen')}</span>`;
}
const presetCategories = ['Breakfast', 'Meals', 'Snacks', 'Drinks'];
function categoryOptions(selected) {
  const categories = [...new Set([...presetCategories, ...state.menu.map(item => item.category), selected].filter(Boolean))];
  return `<option value="" ${selected ? '' : 'selected'} disabled>Choose category</option>` +
    categories.map(category => `<option value="${esc(category)}" ${category === selected ? 'selected' : ''}>${esc(category)}</option>`).join('');
}
function itemModal(id) {
  const i = state.menu.find(x => x.id === id) || { name: '', category: '', description: '', price: '', stock: '', kitchenId: 1 };
  openModal(id ? 'Edit menu item' : 'Add menu item', `<form id="item-form" data-id="${esc(id || '')}"><div class="editor-grid"><div class="editor-fields"><label>Item name<input name="name" required value="${esc(i.name)}"></label><label>Description<textarea name="description" maxlength="300" rows="3" placeholder="Short description for students and AI image generation">${esc(i.description || '')}</textarea></label><label>Category<select name="category" required>${categoryOptions(i.category)}</select></label><div class="form-row"><label>Price (₹)<input name="price" type="number" min="0.01" step="0.01" required value="${i.price}"></label><label>Stock quantity<input name="stock" type="text" inputmode="numeric" pattern="0|[1-9][0-9]*" placeholder="Enter quantity" required value="${i.stock}"></label></div><label>Kitchen<select name="kitchenId">${state.kitchens.map(k => `<option value="${k.id}" ${k.id === i.kitchenId ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label><label>Food photo<input id="item-photo" type="file" accept="image/jpeg,image/png,image/webp"></label><button class="secondary ai-photo-button" type="button" data-action="generate-photo">Generate AI image</button><small class="field-help">Upload a JPG, PNG or WebP, or generate an image from the item name and description (needs internet).</small><button class="text-button" type="button" data-action="remove-photo">Remove photo</button></div><div class="preview-panel"><div class="eyebrow">STUDENT APP PREVIEW</div><div class="food-preview"><div class="preview-photo" id="preview-photo">${photoMarkup(i.image, i.name)}</div><div class="preview-info"><small id="preview-category"></small><strong id="preview-name"></strong><p class="preview-description" id="preview-description"></p><div class="preview-bottom"><b id="preview-price"></b><span id="preview-stock"></span></div></div></div></div></div><input type="hidden" name="image" value="${esc(i.image || '')}"><button class="primary full" type="submit">Save item</button></form>`);
  document.querySelector('.dialog').classList.add('item-dialog');
  const stock = document.querySelector('#item-form [name="stock"]');
  stock.dataset.previous = stock.value;
  updatePreview();
}
function updatePreview() {
  const form = document.querySelector('#item-form'); if (!form) return;
  const data = new FormData(form);
  document.querySelector('#preview-photo').innerHTML = photoMarkup(data.get('image'), data.get('name'));
  document.querySelector('#preview-name').textContent = data.get('name') || 'Food item name';
  document.querySelector('#preview-category').textContent = data.get('category') || 'Category';
  document.querySelector('#preview-description').textContent = data.get('description') || '';
  document.querySelector('#preview-price').textContent = data.get('price') ? money(data.get('price')) : '₹—';
  document.querySelector('#preview-stock').textContent = Number(data.get('stock')) > 0 ? 'Available' : 'Sold out';
}
async function compressImageDataUrl(src, max = 800) {
  const img = new Image(); img.src = src; await img.decode();
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  let quality = 0.82, image = canvas.toDataURL('image/jpeg', quality);
  while (image.length > 650000 && quality > 0.4) { quality = Math.max(0.35, quality - 0.12); image = canvas.toDataURL('image/jpeg', quality); }
  if (image.length > 650000) throw new Error('This image is too large. Try a simpler image.');
  return image;
}
async function loadPhoto(file, form) {
  if (!file) return;
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a photo smaller than 10 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = await compressImageDataUrl(url);
    if (!form.isConnected) return;
    form.elements.image.value = image; updatePreview();
  } finally { URL.revokeObjectURL(url); }
}
async function generatePhoto(button) {
  const form = document.querySelector('#item-form'); if (!form) return;
  const name = String(form.elements.name.value || '').trim();
  if (!name) { toast('Enter an item name first.'); form.elements.name.focus(); return; }
  const description = String(form.elements.description.value || '').trim();
  const category = String(form.elements.category.value || '').trim();
  const original = button.textContent;
  button.disabled = true; button.textContent = 'Generating…';
  try {
    const result = await request('menu/generate-image', 'POST', { name, description, category });
    const image = await compressImageDataUrl(result.image);
    if (!form.isConnected) return;
    form.elements.image.value = image;
    updatePreview();
    toast('AI food image generated. Save the item to keep it.');
  } catch (err) { toast(err.message); }
  finally { if (button.isConnected) { button.disabled = false; button.textContent = original; } }
}
function newOrderModal() {
  openModal('Create order', `<form id="order-form"><label>Student ID<input name="studentId" required autocomplete="off" placeholder="Scan card or enter ID"></label><div class="scan-actions"><button class="secondary" type="button" data-action="barcode-scan">Barcode reader</button><button class="secondary" type="button" data-action="nfc-scan">Read NFC</button></div><small class="field-help" id="scan-help">Focus the ID field and scan with a keyboard-mode reader, or type the ID.</small><label>Order note (optional)<input name="note" maxlength="200" placeholder="e.g. less spicy, no onion"></label><div class="order-select"><b>Items</b>${state.menu.filter(i => i.stock > 0).map(i => `<label class="quantity-line"><span>${esc(i.name)} <small>${money(i.price)}</small></span><input aria-label="Quantity for ${esc(i.name)}" type="number" name="${esc(i.id)}" min="0" max="${i.stock}" step="1" value="0"></label>`).join('')}</div><button class="primary full" type="submit">Place order — send to kitchen</button></form>`);
}
async function startNfcScan() {
  const form = document.querySelector('#order-form');
  const help = document.querySelector('#scan-help');
  if (!form || !help) return;
  if (!('NDEFReader' in window)) {
    help.textContent = 'Browser NFC is unavailable here. Use a keyboard-mode NFC reader in the Student ID field, or type the ID.';
    form.elements.studentId.focus(); return;
  }
  nfcScan?.abort();
  const controller = new AbortController(); nfcScan = controller;
  try {
    const reader = new NDEFReader();
    reader.addEventListener('reading', event => {
      const record = [...event.message.records].find(r => r.recordType === 'text');
      if (!record) { help.textContent = 'This card has no readable text ID. Enter the ID manually.'; controller.abort(); return; }
      const id = new TextDecoder(record.encoding || 'utf-8').decode(record.data).trim();
      if (!id || id.length > 40) { help.textContent = 'This card does not contain a valid student ID.'; controller.abort(); return; }
      form.elements.studentId.value = id; help.textContent = 'Student ID read from NFC card.';
      controller.abort(); nfcScan = null; form.elements.studentId.focus();
    }, { once: true });
    reader.addEventListener('readingerror', () => { help.textContent = 'Could not read the card. Try again or enter the ID.'; });
    await reader.scan({ signal: controller.signal });
    help.textContent = 'Hold a compatible NFC card near the reader.';
  } catch {
    if (!controller.signal.aborted) help.textContent = 'NFC could not start. Use the ID field or a keyboard-mode reader.';
    controller.abort(); nfcScan = null;
  }
}
function reportDay(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
function paymentReportModal() {
  const today = reportDay(new Date());
  openModal('Payment report', `<form id="report-form"><p class="field-help">Choose the payment dates to export or print.</p><div class="form-row"><label>From<input name="from" type="date" required value="${today}"></label><label>To<input name="to" type="date" required value="${today}"></label></div><div class="ticket-actions"><button class="primary" type="submit" name="format" value="csv">Download Excel CSV</button><button class="secondary" type="submit" name="format" value="print">Print report</button></div></form>`);
}
function exportPaymentReport(from, to, format) {
  if (from > to) return toast('The end date must be after the start date.');
  const orders = state.orders.filter(o => {
    const day = reportDay(o.paidAt || o.createdAt);
    return o.payment === 'Paid' && day >= from && day <= to;
  }).sort((a, b) => new Date(a.paidAt || a.createdAt) - new Date(b.paidAt || b.createdAt));
  if (!orders.length) return toast('No paid orders in this date range.');
  const total = orders.reduce((sum, o) => sum + Number(o.total), 0);
  const rows = orders.map(o => {
    const date = new Date(o.paidAt || o.createdAt);
    return [reportDay(date), date.toLocaleTimeString(), o.number, o.studentId, o.transactionId || '', o.paymentMethod || 'Cash', Number(o.total).toFixed(2)];
  });
  if (format === 'print') {
    printContent(`<h2>CAMPUS CANTEEN</h2><p>PAYMENT REPORT · ${esc(from)} to ${esc(to)}</p><table><thead><tr>${['Date','Time','Order','Student','Transaction ID','Method','Amount (INR)'].map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table><h2>Total: ${money(total)}</h2><p>Prepared by __________________</p>`, true);
    return;
  }
  const csvCell = value => {
    let text = String(value ?? '');
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const csv = [['Payment date','Time','Order number','Student ID','Transaction ID','Payment method','Amount (INR)'], ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'canteen-payments-' + from + '-to-' + to + '.csv';
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Payment report downloaded.');
}
const palettes = {
  forest: { label: 'Forest', forest: '#183c32', accent: '#d9f28a', bg: '#f5f6f1' },
  ocean: { label: 'Ocean', forest: '#16466a', accent: '#a6e7f5', bg: '#f1f6fa' },
  plum: { label: 'Plum', forest: '#57345e', accent: '#efd1f7', bg: '#f7f2f8' },
  terracotta: { label: 'Terracotta', forest: '#743d2c', accent: '#ffd3a6', bg: '#faf4ef' },
  mono: { label: 'Black & white', forest: '#242424', accent: '#e5e5e5', bg: '#f5f5f5' },
  spring: { label: 'Spring', forest: '#41633c', accent: '#f6c5db', bg: '#f4f8ef' },
  summer: { label: 'Summer', forest: '#146477', accent: '#ffe18a', bg: '#eff9fa' },
  autumn: { label: 'Autumn', forest: '#804323', accent: '#f8bc70', bg: '#fbf4eb' },
  winter: { label: 'Winter', forest: '#344b75', accent: '#c9e7ff', bg: '#f1f5fb' }
};
function themePalette(theme, packs = state.settings.packs || []) {
  const pack = packs.find(p => p.id === theme);
  return pack ? { label: pack.name, forest: pack.primary, accent: pack.accent, bg: '#f5f6f1' } : palettes[theme] || palettes.forest;
}
function applyTheme(theme, mode = state.settings.dashboardMode || state.settings.mode || 'light', packs = state.settings.packs || []) {
  const p = themePalette(theme, packs);
  const root = document.documentElement.style;
  root.setProperty('--forest', p.forest); root.setProperty('--accent', p.accent);
  root.setProperty('--on-accent', readableOn(p.accent)); root.setProperty('--on-primary', readableOn(p.forest));
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = mode;
  const background = mode === 'dark' ? '#16181c' : p.bg;
  root.setProperty('--bg', background);
  document.documentElement.style.backgroundColor = background;
  document.body.style.backgroundColor = background;
}
function readableOn(hex) {
  const [r,g,b] = [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 145 ? '#171717' : '#ffffff';
}
function settingsPage() {
  const s = state.settings;
  const packs = s.packs || [];
  const staff = state.staff || [];
  return heading('Settings', 'Customize branding, seasonal themes, staff accounts, and the dashboard display mode.') +
    `<section class="panel settings-panel"><form id="settings-form"><label>Canteen name<input name="name" maxlength="60" required value="${esc(s.name)}"></label><label>Dashboard display mode<select name="dashboardMode"><option value="light" ${(s.dashboardMode || s.mode) !== 'dark' ? 'selected' : ''}>Light</option><option value="dark" ${(s.dashboardMode || s.mode) === 'dark' ? 'selected' : ''}>Dark</option></select></label><label>Theme pack<select name="theme">${[...Object.entries(palettes).map(([id,p]) => ({ id, name: p.label })), ...packs].map(p => `<option value="${esc(p.id)}" ${p.id === s.theme ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label><label>Logo image<input id="settings-logo" type="file" accept="image/png,image/jpeg,image/webp"></label><small class="field-help">PNG, JPG or WebP. A square image works best.</small><input type="hidden" name="logo" value="${esc(s.logo)}"><div class="settings-preview"><div class="brand-mark" id="settings-mark"></div><strong id="settings-name"></strong></div><button type="button" class="text-button" data-action="remove-logo">Remove logo</button><div class="pack-editor"><h3>Custom seasonal packs</h3><div id="pack-list">${packs.map(packRow).join('')}</div><button type="button" class="secondary" data-action="add-pack">Add theme pack</button></div><button class="primary" type="submit">Save settings</button></form></section>` +
    `<section class="panel staff-panel"><div class="panel-heading"><div><div class="eyebrow">KITCHEN STAFF</div><h2>Staff accounts</h2></div><button class="primary" data-action="new-staff">${icon('plus')} Add staff</button></div><p class="field-help staff-help">Staff sign in to the separate staff app with their Staff ID and PIN. They can only mark ready dishes assigned to their kitchen, and any active staff account can scan a student pickup QR or tap Mark handed over for a paid, ready order. Each dish scan is recorded as work for that account.</p><div class="table-wrap"><table><thead><tr><th>Staff</th><th>Staff ID</th><th>Kitchen</th><th>Status</th><th>Today</th><th>All time</th><th></th></tr></thead><tbody>${staff.length ? staff.map(st => { const t = st.stats?.today || { orders: 0, dishes: 0, quantity: 0 }; const a = st.stats?.allTime || { orders: 0, dishes: 0, quantity: 0 }; return `<tr><td><b>${esc(st.name)}</b></td><td>${esc(st.staffId)}</td><td>${esc(kitchenName(st.kitchenId))}</td><td>${badge(st.active ? 'Active' : 'Inactive')}</td><td>${t.orders} orders · ${t.dishes} dishes</td><td>${a.orders} orders · ${a.dishes} dishes</td><td><button class="text-button" data-edit-staff="${esc(st.id)}">${icon('edit')} Edit</button></td></tr>`; }).join('') : '<tr><td colspan="7"><div class="empty">No staff accounts yet.</div></td></tr>'}</tbody></table></div></section>`;
}
function staffModal(id) {
  const staff = state.staff?.find(s => s.id === id);
  const value = { name: '', staffId: '', kitchenId: state.kitchens[0]?.id || 1, active: true, ...(staff || {}) };
  openModal(staff ? 'Edit staff account' : 'Add staff account', `<form id="staff-form" data-id="${esc(staff?.id || '')}">
    <label>Full name<input name="name" maxlength="60" required value="${esc(value.name)}" placeholder="e.g. Priya Nair"></label>
    <label>Staff ID<input name="staffId" maxlength="20" required value="${esc(value.staffId)}" placeholder="e.g. STF105" autocapitalize="characters" autocomplete="off"></label>
    <div class="form-row"><label>Assigned kitchen<select name="kitchenId">${state.kitchens.map(k => `<option value="${k.id}" ${k.id === Number(value.kitchenId) ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>${staff ? `<label>Account status<select name="active"><option value="true" ${value.active ? 'selected' : ''}>Active</option><option value="false" ${!value.active ? 'selected' : ''}>Inactive</option></select></label>` : ''}</div>
    <label>${staff ? 'New PIN (optional)' : 'PIN'}<input name="pin" type="text" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" ${staff ? '' : 'required'} placeholder="${staff ? 'Leave blank to keep current PIN' : '4 to 6 digits'}" autocomplete="off"></label>
    <small class="field-help">${staff ? 'Enter a new 4-6 digit PIN to reset it. Changing the PIN or deactivating signs this staff member out everywhere.' : 'The staff member uses this Staff ID and PIN to sign in to the staff app. PIN must be 4-6 digits.'}</small>
    <button class="primary full" type="submit">${staff ? 'Save staff account' : 'Add staff account'}</button>
  </form>`);
}
function packRow(p) {
  return `<div class="pack-row" data-pack-id="${esc(p.id)}"><label>Pack name<input data-pack-name maxlength="40" required value="${esc(p.name)}"></label><label>Primary<input data-pack-primary type="color" value="${esc(p.primary)}"></label><label>Accent<input data-pack-accent type="color" value="${esc(p.accent)}"></label><button class="text-button" type="button" data-action="remove-pack">Remove</button></div>`;
}
function readPacks() {
  return [...document.querySelectorAll('.pack-row')].map(row => ({ id: row.dataset.packId, name: row.querySelector('[data-pack-name]').value.trim(), primary: row.querySelector('[data-pack-primary]').value, accent: row.querySelector('[data-pack-accent]').value }));
}
function updatePackOptions() {
  const select = document.querySelector('#settings-form [name="theme"]'); if (!select) return;
  const selected = select.value;
  [...select.options].filter(o => o.value.startsWith('pack-')).forEach(o => o.remove());
  readPacks().forEach(p => select.add(new Option(p.name || 'Untitled pack', p.id)));
  if ([...select.options].some(o => o.value === selected)) select.value = selected;
}
function previewSettings() {
  const form = document.querySelector('#settings-form'); if (!form) return;
  const packs = readPacks();
  const p = themePalette(form.elements.theme.value, packs);
  applyTheme(form.elements.theme.value, form.elements.dashboardMode.value, packs);
  const mark = document.querySelector('#settings-mark');
  mark.style.backgroundColor = p.accent;
  mark.innerHTML = form.elements.logo.value ? `<img src="${esc(form.elements.logo.value)}" alt="">` : icon('kitchen');
  document.querySelector('#settings-name').textContent = form.elements.name.value || 'Canteen name';
}
async function loadLogo(file, form) {
  if (!file) return;
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a JPG, PNG or WebP smaller than 10 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const scale = Math.min(1, 256 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    if (form.isConnected) { form.elements.logo.value = canvas.toDataURL('image/png'); previewSettings(); }
  } finally { URL.revokeObjectURL(url); }
}
function orderModal(id) {
  const o = state.orders.find(x => x.id === id); if (!o) return;
  const payBlock = o.payment === 'Paid'
    ? `<button class="secondary full" data-receipt="${esc(o.id)}">${icon('print')} Print paid receipt</button>`
    : o.status === 'Closed' ? '' : `<p class="field-help">Kitchen tickets are already preparing — the student can pay online in the app, or confirm cash when they arrive.</p><button class="primary full" data-pay="${esc(o.id)}">Confirm cash received</button>`;
  const paymentMethod = o.payment === 'Paid' && o.paymentMethod ? `<p>Method <b>${esc(o.paymentMethod)}${o.paymentChannel ? ' · ' + esc(o.paymentChannel) : ''}${o.paymentDetail ? ' · ' + esc(o.paymentDetail) : ''}${o.paymentGateway ? ' · ' + esc(o.paymentGateway) : ''}</b></p>` : '';
  const collectedBy = o.collectedByName ? `<p>Handed over by <b>${esc(o.collectedByName)}</b>${o.collectedByStaffCode ? ' (' + esc(o.collectedByStaffCode) + ')' : ''}${o.collectedAt ? ' · ' + dateTime(o.collectedAt) : ''}</p>` : '';
  openModal(`Order #${o.number}`, `<div class="detail"><p>Student <b>${esc(o.studentId)}</b></p><p>Payment ${badge(o.payment)}</p>${paymentMethod}${o.transactionId ? `<p>Transaction ID <b>${esc(o.transactionId)}</b></p>` : ''}<p>Status ${badge(o.status)}</p>${o.pickupAt ? `<p>Pickup time <b>${time(o.pickupAt)}</b></p>` : ''}<p>Estimated ready <b>${readyEstimate(o)}</b></p>${o.note ? `<div class="order-note">Note: ${esc(o.note)}</div>` : ''}<ul>${o.items.map(i => `<li>${i.quantity} × ${esc(i.name)} <b>${money(i.price * i.quantity)}</b>${i.status ? ' ' + badge(i.status === 'Prepared' ? 'Ready' : i.status) : ''}</li>`).join('')}</ul><div class="total">Total <b>${money(o.total)}</b></div>${collectedBy}${o.status === 'Closed' ? `<p class="field-help">Closed automatically at the end of the day${o.closedAt ? ' (' + dateTime(o.closedAt) + ')' : ''}. It stays in order history and billing records.</p>` : ''}${payBlock}${o.status === 'Ready' && o.payment === 'Paid' ? `<button class="primary full" data-confirm-pickup="${esc(o.id)}">Mark handed over</button>` : ''}${(o.tickets || []).length ? `<button class="secondary full" data-nav="kitchens" data-action="close-nav">View kitchen tickets</button>` : ''}</div>`);
}
function confirmPickupModal(id) {
  const o = state.orders.find(x => x.id === id); if (!o) return;
  openModal('Confirm pickup', `<div class="detail"><p>Order <b>#${o.number}</b></p><p>Student <b>${esc(o.studentId)}</b></p><p>Total <b>${money(o.total)}</b></p><p>Payment <b>${esc(o.payment)}${o.paymentMethod ? ' · ' + esc(o.paymentMethod) : ''}</b></p><div class="order-note">Hand over all items to the student and mark Order #${o.number} as collected?</div><div class="ticket-actions"><button class="secondary" data-action="close">Cancel</button><button class="primary" data-collect="${esc(o.id)}">Confirm pickup</button></div></div>`);
}
async function printContent(content, report = false) {
  const root = document.querySelector('#print-root');
  root.innerHTML = `<div class="${report ? 'print-report' : 'print-slip'}">${content}</div>`;
  await Promise.all([...root.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  window.print();
}
window.addEventListener('afterprint', () => { document.querySelector('#print-root').innerHTML = ''; });
async function printReceipt(id) {
  const order = state.orders.find(o => o.id === id && o.payment === 'Paid'); if (!order) return;
  await printContent(`<h2>CAMPUS CANTEEN</h2><p>PAID RECEIPT</p><h2>#${order.number}</h2><p>${esc(order.studentId)} · ${time(order.createdAt)}</p><hr><ul>${order.items.map(i => `<li>${i.quantity} × ${esc(i.name)} — ${money(i.quantity * i.price)}</li>`).join('')}</ul><hr><h2>Total ${money(order.total)}</h2><p>Payment received${order.paymentMethod ? ' · ' + esc(order.paymentMethod) : ''}${order.paymentChannel === 'Online' ? ' (online)' : ''}</p>${order.paymentDetail ? `<p>${esc(order.paymentDetail)}</p>` : ''}${order.transactionId ? `<p>Transaction ID: ${esc(order.transactionId)}</p>` : ''}`);
}
async function printTicket(id) {
  const order = state.orders.find(o => (o.tickets || []).some(t => t.id === id)); if (!order) return;
  const ticket = order.tickets.find(t => t.id === id);
  let qr = '';
  try {
    const response = await fetch('/api/ticket-qr/' + encodeURIComponent(ticket.id));
    if (response.ok) qr = (await response.text()).replace('<svg ', '<svg class="ticket-qr" ');
  } catch {}
  if (!qr) qr = `<img class="ticket-qr" src="/api/ticket-qr/${esc(ticket.id)}" alt="Pickup QR">`;
  const itemRows = await Promise.all(ticket.items.map(async item => {
    let itemQr = '';
    try {
      const response = await fetch('/api/item-qr/' + encodeURIComponent(order.id) + '/' + encodeURIComponent(item.id));
      if (response.ok) itemQr = (await response.text()).replace('<svg ', '<svg class="item-qr" ');
    } catch {}
    if (!itemQr) itemQr = `<img class="item-qr" src="/api/item-qr/${esc(order.id)}/${esc(item.id)}" alt="Dish ready QR">`;
    return `<li class="ticket-print-item"><div><b>${item.quantity} × ${esc(item.name)}</b><small class="ticket-item-hint">Staff: scan to mark ready</small></div><div class="ticket-item-qr">${itemQr}</div></li>`;
  }));
  await printContent(`<p>${esc(dateTime(order.createdAt))}</p><h2>Order #${order.number}</h2>${order.pickupAt ? `<p>Pickup: ${esc(time(order.pickupAt))}</p>` : ''}${order.note ? `<p class="ticket-note-print">Note: ${esc(order.note)}</p>` : ''}<ul class="ticket-print-items">${itemRows.join('')}</ul><p class="ticket-qr-caption">Student pickup QR — staff scan to hand over after payment</p>${qr}`);
}
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.nav) { page = b.dataset.nav; query = ''; filter = 'All'; billingView = 'today'; closeModal(); render(); return; }
    if (b.dataset.action === 'billing-today') { billingView = 'today'; render(); }
    if (b.dataset.action === 'billing-all') { billingView = 'all'; render(); }
    if (b.dataset.action === 'close') closeModal();
    if (b.dataset.action === 'new-item') itemModal();
    if (b.dataset.action === 'remove-logo') { const form = document.querySelector('#settings-form'); form.elements.logo.value = ''; form.querySelector('#settings-logo').value = ''; previewSettings(); }
    if (b.dataset.action === 'add-pack') {
      if (readPacks().length >= 8) return toast('You can add up to 8 packs.');
      const id = 'pack-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      document.querySelector('#pack-list').insertAdjacentHTML('beforeend', packRow({ id, name: 'Seasonal pack', primary: '#344b75', accent: '#c9e7ff' }));
      updatePackOptions(); previewSettings();
    }
    if (b.dataset.action === 'remove-pack') { b.closest('.pack-row').remove(); updatePackOptions(); previewSettings(); }
    if (b.dataset.action === 'new-staff') staffModal();
    if (b.dataset.editStaff) staffModal(b.dataset.editStaff);
    if (b.dataset.action === 'new-order') newOrderModal();
    if (b.dataset.action === 'payment-report') paymentReportModal();
    if (b.dataset.action === 'barcode-scan') {
      document.querySelector('#order-form [name="studentId"]').focus();
      document.querySelector('#scan-help').textContent = 'Scan the barcode now. The reader should type the ID into the field.';
    }
    if (b.dataset.action === 'nfc-scan') await startNfcScan();
    if (b.dataset.action === 'remove-photo') {
      const form = document.querySelector('#item-form');
      if (form) { form.elements.image.value = ''; form.querySelector('#item-photo').value = ''; updatePreview(); }
    }
    if (b.dataset.action === 'generate-photo') await generatePhoto(b);
    if (b.dataset.edit) itemModal(b.dataset.edit);
    if (b.dataset.delete) deleteItemModal(b.dataset.delete);
    if (b.dataset.confirmDelete) { await request(`menu/${b.dataset.confirmDelete}`, 'DELETE'); closeModal(); await refresh(); toast('Item removed from the menu.'); }
    if (b.dataset.order) orderModal(b.dataset.order);
    if (b.dataset.pay) { await request(`orders/${b.dataset.pay}/pay`, 'POST'); await refresh(); orderModal(b.dataset.pay); toast('Payment confirmed.'); }
    if (b.dataset.itemId && b.dataset.orderId) { await request(`orders/${b.dataset.orderId}/items/${b.dataset.itemId}/prepare`, 'POST'); await refresh(); toast('Item marked ready.'); }
    if (b.dataset.prepare) { await request(`tickets/${b.dataset.prepare}/prepare`, 'POST'); await refresh(); toast('Ticket items marked ready.'); }
    if (b.dataset.confirmPickup) confirmPickupModal(b.dataset.confirmPickup);
    if (b.dataset.collect) { await request(`orders/${b.dataset.collect}/collect`, 'POST'); await refresh(); closeModal(); toast('Order handed over and marked collected.'); }
    if (b.dataset.print) await printTicket(b.dataset.print);
    if (b.dataset.receipt) await printReceipt(b.dataset.receipt);
  } catch (err) { toast(err.message); }
});
document.addEventListener('submit', async e => {
  const form = e.target;
  if (form.id === 'settings-form') { e.preventDefault(); try { await request('settings', 'PUT', { ...Object.fromEntries(new FormData(form)), packs: readPacks() }); await refresh(); toast('Settings saved.'); } catch (err) { toast(err.message); } return; }
  if (form.id === 'report-form') {
    e.preventDefault();
    const data = new FormData(form);
    exportPaymentReport(String(data.get('from')), String(data.get('to')), e.submitter?.value || 'csv');
    return;
  }
  if (form.id === 'staff-form') {
    e.preventDefault();
    try {
      const data = Object.fromEntries(new FormData(form));
      const id = form.dataset.id;
      const payload = { name: String(data.name || '').trim(), staffId: String(data.staffId || '').trim(), kitchenId: Number(data.kitchenId), active: id ? data.active === 'true' : true };
      const pin = String(data.pin || '').trim();
      if (pin) payload.pin = pin;
      await request('staff' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', payload);
      closeModal(); await refresh();
      toast(id ? 'Staff account updated.' : 'Staff account added.');
    } catch (err) { toast(err.message); }
    return;
  }
  if (!['item-form','order-form'].includes(form.id)) return; e.preventDefault();
  try {
    const data = Object.fromEntries(new FormData(form));
    if (form.id === 'item-form') { const id = form.dataset.id; await request('menu' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', data); closeModal(); await refresh(); toast('Menu item saved.'); }
    else { const items = state.menu.map(i => ({ id: i.id, quantity: Number(data[i.id] || 0) })).filter(i => i.quantity > 0); if (!items.length) return toast('Select at least one item.'); const order = await request('orders', 'POST', { studentId: data.studentId, items, note: data.note }); await refresh(); orderModal(order.id); toast('Order created.'); }
  } catch (err) { toast(err.message); }
});
document.addEventListener('change', async e => {
  if (e.target.id === 'settings-logo') { try { await loadLogo(e.target.files[0], e.target.form); } catch (err) { toast(err.message); } }
  if (e.target.closest('#settings-form')) { if (e.target.matches('[data-pack-name]')) updatePackOptions(); previewSettings(); }
  if (e.target.closest('#item-form')) updatePreview();
  if (e.target.id === 'kitchen-filter') { filter = e.target.value; render(); }
  if (e.target.id === 'ticket-kitchen-filter') { kitchenView = e.target.value; render(); }
  if (e.target.id === 'item-photo') {
    try { await loadPhoto(e.target.files[0], e.target.form); }
    catch (err) { e.target.value = ''; toast(err.message); }
  }
});
document.addEventListener('input', e => {
  if (e.target.closest('#settings-form')) previewSettings();
  if (e.target.matches('#item-form [name="stock"]')) {
    const field = e.target;
    if (!/^\d*$/.test(field.value)) field.value = field.dataset.previous || '';
    else field.value = field.value.replace(/^0+(?=\d)/, '');
    field.dataset.previous = field.value;
  }
  if (e.target.closest('#item-form')) updatePreview();
  if (e.target.id === 'menu-search') { query = e.target.value; const pos = e.target.selectionStart; render(); const input = document.querySelector('#menu-search'); input.focus(); input.setSelectionRange(pos, pos); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
  if (e.key === 'Enter' && e.target.matches('#order-form [name="studentId"]')) {
    e.preventDefault(); document.querySelector('#scan-help').textContent = 'Student ID entered. Add the order items below.';
    document.querySelector('#order-form .quantity-line input')?.focus();
  }
});
refresh().catch(err => { document.querySelector('#app').innerHTML = `<div class="empty">Could not load the workspace. ${esc(err.message)}</div>`; });
setInterval(() => { if (page === 'kitchens' && !modal) refresh().catch(() => {}); }, 5000);
