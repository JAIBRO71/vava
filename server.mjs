import http from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toQR } from 'toqr';

const root = path.dirname(fileURLToPath(import.meta.url));
const testStudents = JSON.parse(await readFile(path.join(root, 'fixtures', 'students.json'), 'utf8'));
const dataDir = process.env.CANTEEN_DATA_DIR || path.join(root, 'data');
const dbFile = path.join(dataDir, 'canteen.json');
const kitchens = [
  { id: 1, name: 'South Indian', short: 'SI' },
  { id: 2, name: 'Chinese', short: 'CH' },
  { id: 3, name: 'Snacks', short: 'SN' },
  { id: 4, name: 'Beverages', short: 'BV' }
];
const defaultSettings = { name: 'Campus Canteen', theme: 'forest', logo: '', mode: 'light', packs: [] };
function settingsView() {
  const s = db.settings || {};
  const dashboardMode = s.dashboardMode || s.mode || 'light';
  return { ...defaultSettings, ...s, mode: dashboardMode, dashboardMode };
}
const themes = ['forest', 'ocean', 'plum', 'terracotta', 'mono', 'spring', 'summer', 'autumn', 'winter'];
function seed() {
  const menu = [
    ['Masala Dosa', 45, 45, 1, 'Breakfast'], ['Idli Plate', 30, 60, 1, 'Breakfast'],
    ['Hakka Noodles', 65, 32, 2, 'Meals'], ['Fried Rice', 70, 28, 2, 'Meals'],
    ['Veg Sandwich', 40, 35, 3, 'Snacks'], ['Samosa', 15, 80, 3, 'Snacks'],
    ['Filter Coffee', 20, 70, 4, 'Drinks'], ['Masala Chai', 15, 90, 4, 'Drinks']
  ].map(([name, price, stock, kitchenId, category], i) => ({ id: `item-${i + 1}`, name, price, stock, kitchenId, category }));
  const now = Date.now();
  const samples = [
    [1048, 'STU1024', [[0, 2], [6, 1]], 'Paid', 'Preparing', 2],
    [1047, 'STU1081', [[2, 1], [4, 1]], 'Paid', 'Ready', 7],
    [1046, 'STU1036', [[1, 2]], 'Pending', 'Preparing', 10],
    [1045, 'STU1102', [[3, 1], [7, 2]], 'Paid', 'Preparing', 14],
    [1044, 'STU1055', [[5, 3]], 'Paid', 'Collected', 20]
  ];
  const orders = samples.map(([number, studentId, lines, payment, status, minutes]) => {
    const itemStatus = status === 'Collected' ? 'Collected' : status === 'Ready' ? 'Prepared' : 'New';
    const items = lines.map(([index, quantity]) => ({ ...menu[index], quantity, status: itemStatus }));
    return { id: randomUUID(), number, studentId, items, total: items.reduce((a, i) => a + i.price * i.quantity, 0), payment, status, createdAt: new Date(now - minutes * 60000).toISOString(), tickets: makeTickets(items, status) };
  });
  return { menu, orders, nextNumber: 1049 };
}
function makeTickets(items, status = 'New') {
  const ticketStatus = status === 'Collected' ? 'Collected' : status === 'Ready' ? 'Prepared' : status === 'Preparing' ? 'Preparing' : 'New';
  return [...new Set(items.map(i => i.kitchenId))].map(kitchenId => ({ id: randomUUID(), kitchenId, status: ticketStatus, items: items.filter(i => i.kitchenId === kitchenId) }));
}
function syncOrderStatus(order) {
  if (!order.tickets?.length) return order.status;
  for (const ticket of order.tickets) {
    const ids = new Set((ticket.items || []).map(i => i.id));
    const items = (order.items || []).filter(i => ids.has(i.id));
    if (items.length && items.every(i => i.status === 'Collected')) ticket.status = 'Collected';
    else if (items.length && items.every(i => i.status === 'Prepared' || i.status === 'Collected')) ticket.status = 'Prepared';
    else if (items.some(i => i.status === 'Prepared' || i.status === 'Collected')) ticket.status = 'Preparing';
    else if (ticket.status !== 'Preparing') ticket.status = 'New';
  }
  const items = order.items || [];
  if (items.length && items.every(i => i.status === 'Collected')) {
    order.status = 'Collected';
    order.collectedAt = order.collectedAt || new Date().toISOString();
  } else if (items.length && items.every(i => i.status === 'Prepared' || i.status === 'Collected')) {
    order.status = 'Ready';
  } else {
    order.status = 'Preparing';
  }
  return order.status;
}
function estimateMinutes(items) {
  const kitchenIds = [...new Set(items.map(i => i.kitchenId))];
  return Math.max(5, ...kitchenIds.map(id => {
    const queued = db.orders.flatMap(o => o.tickets || []).filter(t => t.kitchenId === id && t.status !== 'Prepared' && t.status !== 'Collected')
      .reduce((sum, t) => sum + t.items.reduce((n, i) => n + i.quantity, 0), 0);
    const quantity = items.filter(i => i.kitchenId === id).reduce((n, i) => n + i.quantity, 0);
    return 5 + 2 * (queued + quantity);
  }));
}
await mkdir(dataDir, { recursive: true });
let db;
try { db = JSON.parse(await readFile(dbFile, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; db = seed(); await writeFile(dbFile, JSON.stringify(db, null, 2)); }
for (const order of db.orders || []) {
  for (const item of order.items || []) {
    if (item.status) continue;
    const ticket = (order.tickets || []).find(t => (t.items || []).some(ti => ti.id === item.id)) || (order.tickets || []).find(t => t.kitchenId === item.kitchenId);
    const legacy = ticket?.status;
    item.status = order.status === 'Collected' || legacy === 'Collected' ? 'Collected'
      : order.status === 'Ready' || legacy === 'Prepared' ? 'Prepared' : 'New';
  }
  if ((order.items || []).length && !order.tickets?.length) {
    order.tickets = makeTickets(order.items, order.status === 'Collected' ? 'Collected' : order.status === 'Ready' ? 'Prepared' : 'Preparing');
  }
  if (order.payment !== 'Paid' && order.status === 'Awaiting payment') order.status = 'Preparing';
  if (order.tickets?.length) syncOrderStatus(order);
}
let saving = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(db, null, 2);
  saving = saving.then(async () => { await writeFile(dbFile + '.tmp', snapshot); await rename(dbFile + '.tmp', dbFile); });
  return saving;
}
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function localDay(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
async function body(req) {
  let input = '';
  for await (const chunk of req) { input += chunk; if (input.length > 700000) fail('Request too large', 413); }
  try { return JSON.parse(input || '{}'); } catch { fail('Invalid request'); }
}
function menuFields(data) {
  const name = String(data.name || '').trim();
  const category = String(data.category || '').trim();
  const price = Number(data.price), stock = Number(data.stock), kitchenId = Number(data.kitchenId);
  if (!name || !category || !Number.isFinite(price) || price <= 0 || !/^(0|[1-9]\d*)$/.test(String(data.stock ?? '')) || !Number.isSafeInteger(stock) || stock < 0 || !kitchens.some(k => k.id === kitchenId)) fail('Enter a name, category, positive price, valid stock and kitchen.');
  const image = String(data.image || '');
  if (image && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 650000)) fail('Choose a smaller JPG, PNG or WebP image.');
  return { name: name.slice(0, 80), category: category.slice(0, 40), price: Math.round(price * 100) / 100, stock, kitchenId, image };
}
async function api(req, url) {
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[1] === 'settings' && req.method === 'GET') return settingsView();
  if (parts[1] === 'settings' && req.method === 'PUT') {
    const data = await body(req);
    const name = String(data.name || '').trim();
    const logo = String(data.logo || '');
    const dashboardMode = data.dashboardMode || data.mode || 'light';
    const packs = Array.isArray(data.packs) ? data.packs : [];
    if (packs.length > 8 || packs.some(p => !p || typeof p.id !== 'string' || !/^pack-[a-z0-9-]+$/.test(p.id) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 40 || !/^#[0-9a-f]{6}$/i.test(p.primary) || !/^#[0-9a-f]{6}$/i.test(p.accent)) || new Set(packs.map(p => p.id)).size !== packs.length) fail('Check the seasonal theme packs.');
    if (!name || name.length > 60 || !['light', 'dark'].includes(dashboardMode) || (!themes.includes(data.theme) && !packs.some(p => p.id === data.theme))) fail('Enter a name and choose valid display mode and theme.');
    if (logo && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > 650000)) fail('Choose a smaller JPG, PNG or WebP logo.');
    db.settings = { name, theme: data.theme, logo, mode: dashboardMode, dashboardMode, packs: packs.map(p => ({ id: p.id, name: p.name.trim(), primary: p.primary, accent: p.accent })) };
    await save(); return db.settings;
  }
  if (req.method === 'POST' && parts[1] === 'demo-students' && parts[2] === 'lookup') {
    const data = await body(req);
    const student = testStudents.find(s => s.id === String(data.studentId || '').trim().toUpperCase());
    if (!student) fail('Student ID was not found in the test directory.', 404);
    return student;
  }
  if (parts[1] === 'students' && parts[2] && parts[3] === 'preferences') {
    const studentId = String(parts[2]).trim().toUpperCase().slice(0, 40);
    if (!studentId) fail('Student ID is required.');
    const defaults = { mode: 'system', reduceMotion: false };
    if (req.method === 'GET') {
      const stored = db.studentPreferences?.[studentId] || {};
      const mode = stored.mode === 'canteen' ? 'system' : (stored.mode || defaults.mode);
      return { mode, reduceMotion: Boolean(stored.reduceMotion) };
    }
    if (req.method === 'PUT') {
      const data = await body(req);
      const rawMode = data.mode ?? 'system';
      const mode = rawMode === 'canteen' ? 'system' : rawMode;
      const reduceMotion = Boolean(data.reduceMotion);
      if (!['system', 'light', 'dark'].includes(mode)) fail('Choose a valid display mode.');
      if (!db.studentPreferences) db.studentPreferences = {};
      db.studentPreferences[studentId] = { mode, reduceMotion };
      await save();
      return db.studentPreferences[studentId];
    }
  }
  if (req.method === 'GET' && parts[1] === 'students' && parts[2] && parts[3] === 'orders') {
    const studentId = String(parts[2]).trim().toUpperCase().slice(0, 40);
    if (!studentId) fail('Student ID is required.');
    const from = (url.searchParams.get('from') || '').trim();
    const to = (url.searchParams.get('to') || '').trim();
    const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00'));
    if (from && !isDay(from)) fail('Enter a valid start date (YYYY-MM-DD).');
    if (to && !isDay(to)) fail('Enter a valid end date (YYYY-MM-DD).');
    if (from && to && from > to) fail('The start date must be on or before the end date.');
    const orders = db.orders
      .filter(o => String(o.studentId || '').trim().toUpperCase() === studentId)
      .filter(o => {
        const day = localDay(o.paidAt || o.createdAt);
        if (!day) return false;
        if (from && day < from) return false;
        if (to && day > to) return false;
        return true;
      })
      .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime());
    const paid = orders.filter(o => o.payment === 'Paid');
    const pending = orders.filter(o => o.payment !== 'Paid');
    const round2 = n => Math.round(n * 100) / 100;
    return {
      studentId,
      from: from || null,
      to: to || null,
      orders,
      summary: {
        totalSpent: round2(paid.reduce((sum, o) => sum + Number(o.total || 0), 0)),
        pendingTotal: round2(pending.reduce((sum, o) => sum + Number(o.total || 0), 0)),
        paidCount: paid.length,
        pendingCount: pending.length,
        itemCount: paid.reduce((sum, o) => sum + (o.items || []).reduce((n, i) => n + Number(i.quantity || 0), 0), 0)
      }
    };
  }
  if (req.method === 'GET' && parts[1] === 'menu' && !parts[2]) return { menu: db.menu.filter(i => !i.archived) };
  if (req.method === 'GET' && parts[1] === 'orders' && parts[2] && !parts[3]) {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    return order;
  }
  if (req.method === 'GET' && parts[1] === 'state') return { ...db, settings: settingsView(), menu: db.menu.filter(i => !i.archived), kitchens };
  if (parts[1] === 'menu' && req.method === 'POST' && !parts[2]) {
    const item = { id: randomUUID(), ...menuFields(await body(req)) }; db.menu.push(item); await save(); return item;
  }
  if (parts[1] === 'menu' && req.method === 'PUT' && parts[2]) {
    const item = db.menu.find(i => i.id === parts[2] && !i.archived); if (!item) fail('Item not found', 404);
    Object.assign(item, menuFields(await body(req))); await save(); return item;
  }
  if (parts[1] === 'menu' && req.method === 'DELETE' && parts[2]) {
    const item = db.menu.find(i => i.id === parts[2] && !i.archived); if (!item) fail('Item not found', 404);
    item.archived = true; await save(); return { removed: true };
  }
  if (parts[1] === 'orders' && req.method === 'POST' && !parts[2]) {
    const data = await body(req), studentId = String(data.studentId || '').trim();
    if (!studentId || !Array.isArray(data.items) || !data.items.length) fail('Student ID and items are required.');
    const quantities = new Map();
    for (const line of data.items) { const q = Number(line.quantity); if (!Number.isInteger(q) || q < 1) fail('Invalid quantity'); quantities.set(line.id, (quantities.get(line.id) || 0) + q); }
    const items = [...quantities].map(([id, quantity]) => { const item = db.menu.find(i => i.id === id && !i.archived); if (!item || item.stock < quantity) fail('An item is unavailable or has insufficient stock.'); return { ...item, quantity, status: 'New' }; });
    for (const line of items) db.menu.find(i => i.id === line.id).stock -= line.quantity;
    const now = new Date(), estimatedMinutes = estimateMinutes(items);
    const order = { id: randomUUID(), number: db.nextNumber++, studentId: studentId.slice(0, 40), items, total: items.reduce((a, i) => a + i.price * i.quantity, 0), payment: 'Pending', status: 'Preparing', createdAt: now.toISOString(), estimatedMinutes, estimatedReadyAt: new Date(now.getTime() + estimatedMinutes * 60000).toISOString(), stockReserved: true, tickets: makeTickets(items) };
    db.orders.unshift(order); await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'pay' && req.method === 'POST') {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (order.payment === 'Paid') return order;
    if (!order.stockReserved) {
      for (const line of order.items) { const item = db.menu.find(i => i.id === line.id && !i.archived); if (!item || item.stock < line.quantity) fail(`${line.name} is no longer available in the requested quantity.`); }
      for (const line of order.items) db.menu.find(i => i.id === line.id).stock -= line.quantity;
      order.stockReserved = true;
    }
    for (const line of order.items) if (!line.status) line.status = 'New';
    if (!order.tickets?.length) order.tickets = makeTickets(order.items, 'Preparing');
    if (!order.estimatedMinutes) order.estimatedMinutes = estimateMinutes(order.items);
    if (!order.estimatedReadyAt) order.estimatedReadyAt = new Date(Date.now() + order.estimatedMinutes * 60000).toISOString();
    order.payment = 'Paid'; order.paidAt = new Date().toISOString(); order.transactionId = 'TXN-' + randomUUID(); order.paymentMethod = 'Cash';
    syncOrderStatus(order);
    await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'items' && parts[5] === 'prepare' && req.method === 'POST') {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    const item = (order.items || []).find(i => i.id === parts[4]); if (!item) fail('Order item not found', 404);
    if (item.status === 'Collected') fail('This item has already been collected.');
    item.status = 'Prepared'; item.preparedAt = item.preparedAt || new Date().toISOString();
    syncOrderStatus(order); await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'items' && parts[5] === 'collect' && req.method === 'POST') {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    const item = (order.items || []).find(i => i.id === parts[4]); if (!item) fail('Order item not found', 404);
    if (order.payment !== 'Paid') fail('Confirm cash payment at the billing counter before handing over items.');
    if (item.status === 'Collected') return order;
    if (item.status !== 'Prepared') fail('This item is not ready for pickup yet.');
    item.status = 'Collected'; item.collectedAt = new Date().toISOString();
    syncOrderStatus(order); await save(); return order;
  }
  if (parts[1] === 'tickets' && parts[3] === 'prepare' && req.method === 'POST') {
    const order = db.orders.find(o => o.tickets.some(t => t.id === parts[2])); if (!order) fail('Ticket not found', 404);
    const ticket = order.tickets.find(t => t.id === parts[2]);
    if (ticket.status === 'Collected') fail('This ticket has already been collected.');
    const ids = new Set(ticket.items.map(i => i.id));
    const stamp = new Date().toISOString();
    for (const item of order.items) if (ids.has(item.id) && item.status !== 'Collected') { item.status = 'Prepared'; item.preparedAt = item.preparedAt || stamp; }
    syncOrderStatus(order); await save(); return order;
  }
  if (parts[1] === 'tickets' && parts[3] === 'collect' && req.method === 'POST') {
    const order = db.orders.find(o => o.tickets.some(t => t.id === parts[2])); if (!order) fail('Ticket not found', 404);
    const ticket = order.tickets.find(t => t.id === parts[2]);
    if (order.payment !== 'Paid') fail('Confirm cash payment at the billing counter before handing over items.');
    if (ticket.status === 'Collected') return order;
    if (ticket.status !== 'Prepared') fail('This ticket is not ready for pickup yet.');
    const ids = new Set(ticket.items.map(i => i.id));
    const stamp = new Date().toISOString();
    for (const item of order.items) if (ids.has(item.id) && item.status === 'Prepared') { item.status = 'Collected'; item.collectedAt = stamp; }
    syncOrderStatus(order); await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'collect' && req.method === 'POST') {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (order.payment !== 'Paid') fail('Confirm cash payment at the billing counter before handing over items.');
    if (!order.tickets?.length) fail('Only kitchen orders can be collected.');
    if ((order.items || []).some(i => i.status !== 'Prepared' && i.status !== 'Collected')) fail('All items must be prepared first.');
    const stamp = new Date().toISOString();
    for (const item of order.items) if (item.status === 'Prepared') { item.status = 'Collected'; item.collectedAt = stamp; }
    syncOrderStatus(order); await save(); return order;
  }
  fail('Not found', 404);
}
const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };
function qrSvg(payload) {
  const cells = toQR(payload);
  const size = Math.sqrt(cells.length);
  let shape = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (cells[y * size + x]) shape += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
  const box = size + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${box * 8}" height="${box * 8}" viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges"><path fill="white" d="M0 0h${box}v${box}H0z"/><path fill="black" d="${shape}"/></svg>`;
}
function receiptQr(order) {
  return qrSvg('canteen-pickup:' + order.id);
}
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/receipt-qr/') && req.method === 'GET') {
      const order = db.orders.find(o => o.id === url.pathname.split('/').at(-1) && o.payment === 'Paid');
      if (!order) fail('Paid receipt not found', 404);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); res.end(receiptQr(order)); return;
    }
    if (url.pathname.startsWith('/api/ticket-qr/') && req.method === 'GET') {
      const ticketId = url.pathname.split('/').at(-1);
      const order = db.orders.find(o => (o.tickets || []).some(t => t.id === ticketId));
      const ticket = order?.tickets.find(t => t.id === ticketId);
      if (!ticket) fail('Kitchen ticket not found', 404);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); res.end(receiptQr(order)); return;
    }
    if (url.pathname.startsWith('/api/item-qr/') && req.method === 'GET') {
      const parts = url.pathname.split('/');
      const orderId = decodeURIComponent(parts[3] || ''), itemId = decodeURIComponent(parts[4] || '');
      const order = db.orders.find(o => o.id === orderId);
      const item = order?.items?.find(i => i.id === itemId);
      if (!item) fail('Order item not found', 404);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); res.end(qrSvg('canteen-ready:' + orderId + ':' + itemId)); return;
    }
    if (url.pathname.startsWith('/api/')) {
      const result = await api(req, url); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result)); return;
    }
    const file = files[url.pathname]; if (!file) fail('Not found', 404);
    const content = await readFile(path.join(root, 'public', file[0])); res.writeHead(200, { 'Content-Type': file[1] }); res.end(content);
  } catch (e) { res.writeHead(e.status || 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); }
}).listen(Number(process.env.PORT ?? 3000), process.env.HOST || '127.0.0.1', function () {
  console.log(`Canteen Operations running at http://localhost:${this.address().port}`);
});
