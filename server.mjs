import http from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toQR } from 'toqr';

const root = path.dirname(fileURLToPath(import.meta.url));
if (process.env.CANTEEN_SKIP_ENV_FILE !== '1') {
  try {
    const envFile = await readFile(path.join(root, '.env.local'), 'utf8');
    for (const line of envFile.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const index = trimmed.indexOf('=');
      if (index <= 0) continue;
      const key = trimmed.slice(0, index).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
      let value = trimmed.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[key] = value;
    }
  } catch {}
}
const testStudents = JSON.parse(await readFile(path.join(root, 'fixtures', 'students.json'), 'utf8'));
const dataDir = process.env.CANTEEN_DATA_DIR || path.join(root, 'data');
const dbFile = path.join(dataDir, 'canteen.json');
const stripeSecretKey = String(process.env.STRIPE_SECRET_KEY || '').trim();
const stripeWebhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
const stripeApiBase = String(process.env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/+$/, '');
const stripeCurrency = String(process.env.STRIPE_CURRENCY || 'inr').trim().toLowerCase();
const stripeEnabled = Boolean(stripeSecretKey);
const stripeTestMode = stripeEnabled && stripeSecretKey.startsWith('sk_test_');
function paymentsConfig() {
  return { provider: stripeEnabled ? 'stripe' : 'demo', stripeEnabled, currency: stripeCurrency.toUpperCase(), testMode: stripeTestMode, webhookConfigured: Boolean(stripeWebhookSecret) };
}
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
function hashPin(pin, salt = randomBytes(16).toString('hex')) {
  return { pinSalt: salt, pinHash: scryptSync(String(pin), salt, 32).toString('hex') };
}
function verifyPin(staff, pin) {
  if (!staff?.pinHash || !staff?.pinSalt) return false;
  const actual = scryptSync(String(pin), staff.pinSalt, 32);
  const expected = Buffer.from(staff.pinHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
const DEMO_STUDENT_PASSWORD = 'student123';
function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { passwordSalt: salt, passwordHash: scryptSync(String(password), salt, 32).toString('hex') };
}
function verifyPassword(account, password) {
  if (!account?.passwordHash || !account?.passwordSalt) return false;
  const actual = scryptSync(String(password), account.passwordSalt, 32);
  const expected = Buffer.from(account.passwordHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function seedStaff() {
  const now = new Date().toISOString();
  return [
    ['Priya Nair', 'STF101', 1, '1111'],
    ['Rahul Verma', 'STF102', 2, '2222'],
    ['Anita Das', 'STF103', 3, '3333'],
    ['Vikram Singh', 'STF104', 4, '4444']
  ].map(([name, staffId, kitchenId, pin]) => ({ id: randomUUID(), name, staffId, kitchenId, active: true, createdAt: now, ...hashPin(pin) }));
}
function staffPublic(staff) {
  return { id: staff.id, name: staff.name, staffId: staff.staffId, kitchenId: staff.kitchenId, active: staff.active !== false, createdAt: staff.createdAt };
}
const menuDescriptions = {
  'Masala Dosa': 'Crisp golden dosa with spiced potato filling, served with coconut chutney and sambar.',
  'Idli Plate': 'Soft steamed rice cakes served hot with sambar and chutney.',
  'Hakka Noodles': 'Wok-tossed noodles with crunchy vegetables and house sauces.',
  'Fried Rice': 'Fragrant fried rice with vegetables and spring onion.',
  'Veg Sandwich': 'Toasted sandwich packed with fresh vegetables and mint chutney.',
  'Samosa': 'Two crisp pastry triangles filled with spiced potato and peas.',
  'Filter Coffee': 'South Indian filter coffee brewed strong and served frothy.',
  'Masala Chai': 'Hot tea simmered with ginger, cardamom and spices.'
};
function seed() {
  const menu = [
    ['Masala Dosa', 45, 45, 1, 'Breakfast'],
    ['Idli Plate', 30, 60, 1, 'Breakfast'],
    ['Hakka Noodles', 65, 32, 2, 'Meals'],
    ['Fried Rice', 70, 28, 2, 'Meals'],
    ['Veg Sandwich', 40, 35, 3, 'Snacks'],
    ['Samosa', 15, 80, 3, 'Snacks'],
    ['Filter Coffee', 20, 70, 4, 'Drinks'],
    ['Masala Chai', 15, 90, 4, 'Drinks']
  ].map(([name, price, stock, kitchenId, category], i) => ({ id: `item-${i + 1}`, name, price, stock, kitchenId, category, description: menuDescriptions[name] || '' }));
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
  return { menu, orders, nextNumber: 1049, staff: seedStaff(), staffSessions: {}, studentAccounts: {}, studentSessions: {} };
}
function makeTickets(items, status = 'New') {
  const ticketStatus = status === 'Collected' ? 'Collected' : status === 'Ready' ? 'Prepared' : status === 'Preparing' ? 'Preparing' : 'New';
  return [...new Set(items.map(i => i.kitchenId))].map(kitchenId => ({ id: randomUUID(), kitchenId, status: ticketStatus, items: items.filter(i => i.kitchenId === kitchenId) }));
}
function syncOrderStatus(order) {
  if (order.status === 'Closed') return 'Closed';
  if (!order.tickets?.length) return order.status;
  for (const ticket of order.tickets) {
    if (ticket.status === 'Closed') continue;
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
function staffStats(staffId) {
  const todayKey = localDay(new Date());
  const entries = [];
  for (const order of db.orders || []) {
    for (const item of order.items || []) {
      if (item.preparedBy !== staffId || !item.preparedAt) continue;
      entries.push({ orderId: order.id, orderNumber: order.number, itemId: item.id, itemName: item.name, quantity: Number(item.quantity) || 0, preparedAt: item.preparedAt, kitchenId: item.kitchenId });
    }
  }
  const summarize = list => ({ orders: new Set(list.map(e => e.orderId)).size, dishes: list.length, quantity: list.reduce((n, e) => n + e.quantity, 0) });
  const todayEntries = entries.filter(e => localDay(e.preparedAt) === todayKey).sort((a, b) => new Date(b.preparedAt) - new Date(a.preparedAt));
  return { today: { ...summarize(todayEntries), recent: todayEntries.slice(0, 20) }, allTime: summarize(entries) };
}
function staffView() {
  return (db.staff || []).map(s => ({ ...staffPublic(s), stats: staffStats(s.id) }));
}
function minuteOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}
function circularMinuteDistance(a, b) {
  const diff = Math.abs(a - b);
  return Math.min(diff, 1440 - diff);
}
function historicalPrepMinutes(kitchenId, now) {
  const nowMs = now.getTime();
  const cutoff = nowMs - 30 * 24 * 60 * 60 * 1000;
  const nowMinute = minuteOfDay(now);
  const similar = [], recent = [];
  for (const order of db.orders || []) {
    const created = Date.parse(order.createdAt);
    if (!Number.isFinite(created) || created < cutoff || created > nowMs) continue;
    for (const ticket of order.tickets || []) {
      if (ticket.kitchenId !== kitchenId) continue;
      const ids = new Set((ticket.items || []).map(i => i.id));
      const ticketItems = (order.items || []).filter(i => ids.has(i.id));
      if (!ticketItems.length) continue;
      const times = ticketItems.map(i => Date.parse(i.preparedAt || ''));
      if (times.some(t => !Number.isFinite(t))) continue;
      const duration = (Math.max(...times) - created) / 60000;
      if (!Number.isFinite(duration) || duration <= 0 || duration > 240) continue;
      recent.push(duration);
      if (circularMinuteDistance(minuteOfDay(new Date(created)), nowMinute) <= 60) similar.push(duration);
    }
  }
  const average = list => Math.round((list.reduce((sum, n) => sum + n, 0) / list.length) * 10) / 10;
  if (similar.length) return Math.max(1, Math.round(average(similar)));
  if (recent.length) return Math.max(1, Math.round(average(recent)));
  return null;
}
function estimateMinutes(items) {
  const kitchenIds = [...new Set(items.map(i => i.kitchenId))];
  const now = new Date();
  return Math.max(1, ...kitchenIds.map(id => {
    const historical = historicalPrepMinutes(id, now);
    if (historical) return historical;
    const queued = db.orders.flatMap(o => o.tickets || []).filter(t => t.kitchenId === id && t.status !== 'Prepared' && t.status !== 'Collected' && t.status !== 'Closed')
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
if (!Array.isArray(db.staff)) { db.staff = seedStaff(); await save(); }
if (!db.staffSessions || typeof db.staffSessions !== 'object' || Array.isArray(db.staffSessions)) { db.staffSessions = {}; await save(); }
{
  let changed = false;
  if (!db.studentAccounts || typeof db.studentAccounts !== 'object' || Array.isArray(db.studentAccounts)) { db.studentAccounts = {}; changed = true; }
  if (!db.studentSessions || typeof db.studentSessions !== 'object' || Array.isArray(db.studentSessions)) { db.studentSessions = {}; changed = true; }
  for (const student of testStudents) {
    if (!db.studentAccounts[student.id]) {
      db.studentAccounts[student.id] = { ...hashPassword(DEMO_STUDENT_PASSWORD), updatedAt: new Date().toISOString() };
      changed = true;
    }
  }
  if (changed) await save();
}
{
  let changed = false;
  for (const item of db.menu || []) {
    if (typeof item.description === 'string') continue;
    item.description = menuDescriptions[item.name] || '';
    changed = true;
  }
  if (changed) await save();
}
await closeEndOfDayOrders();
function bearerToken(req) {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}
function currentStaff(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const session = db.staffSessions?.[token];
  if (!session) return null;
  const staff = (db.staff || []).find(s => s.id === session.staffId && s.active !== false);
  return staff ? { staff, token } : null;
}
function currentStudent(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const session = db.studentSessions?.[token];
  if (!session) return null;
  const student = testStudents.find(s => s.id === session.studentId);
  return student ? { student, token } : null;
}
function kitchenNameById(id) { return kitchens.find(k => k.id === id)?.name || 'another kitchen'; }
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function collectionStaff(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const staffAuth = currentStaff(req);
  if (staffAuth) return staffAuth.staff;
  if (db.studentSessions?.[token]) fail('Only canteen staff can mark orders as collected.', 403);
  fail('Session ended. Sign in again.', 401);
}
function stampCollected(order, items, staff, stamp) {
  for (const item of items) {
    if (item.status !== 'Prepared') continue;
    item.status = 'Collected'; item.collectedAt = stamp;
    if (staff) { item.collectedBy = staff.id; item.collectedByStaffCode = staff.staffId; item.collectedByName = staff.name; }
  }
  const status = syncOrderStatus(order);
  if (staff && status === 'Collected') {
    order.collectedBy = staff.id; order.collectedByStaffCode = staff.staffId; order.collectedByName = staff.name;
    order.collectedAt = order.collectedAt || stamp;
  }
  return status;
}
function collectOrder(order, staff = null) {
  if (order.status === 'Closed') fail('This order closed at the end of the day.');
  if (order.payment !== 'Paid') fail('Order payment is pending. Pay online in the student app or confirm cash at the billing counter before handing over items.');
  if (!order.tickets?.length) fail('Only kitchen orders can be collected.');
  if ((order.items || []).some(i => i.status !== 'Prepared' && i.status !== 'Collected')) fail('All items must be prepared first.');
  if (order.status === 'Collected') return order;
  stampCollected(order, order.items || [], staff, new Date().toISOString());
  return order;
}
function settleOrder(order, { method, channel = 'Counter', detail = '', transactionId = '' }) {
  if (!order.stockReserved) {
    for (const line of order.items) { const item = db.menu.find(i => i.id === line.id && !i.archived); if (!item || item.stock < line.quantity) fail(`${line.name} is no longer available in the requested quantity.`); }
    for (const line of order.items) db.menu.find(i => i.id === line.id).stock -= line.quantity;
    order.stockReserved = true;
  }
  for (const line of order.items) if (!line.status) line.status = 'New';
  if (!order.tickets?.length) order.tickets = makeTickets(order.items, 'Preparing');
  if (!order.estimatedMinutes) order.estimatedMinutes = estimateMinutes(order.items);
  if (!order.estimatedReadyAt) order.estimatedReadyAt = new Date(Date.now() + order.estimatedMinutes * 60000).toISOString();
  order.payment = 'Paid';
  order.paidAt = new Date().toISOString();
  order.transactionId = transactionId || ((channel === 'Online' ? 'ONL-' : 'TXN-') + randomUUID());
  order.paymentMethod = method;
  order.paymentChannel = channel;
  if (detail) order.paymentDetail = detail; else delete order.paymentDetail;
  syncOrderStatus(order);
  return order;
}
function stripeReturnBase(req) {
  const configured = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (configured) return configured;
  const host = String(req.headers.host || `localhost:${process.env.PORT || 3000}`);
  return `http://${host}`;
}
async function stripeRequest(endpoint, { method = 'POST', params, idempotencyKey } = {}) {
  if (!stripeEnabled) fail('Stripe is not configured on the canteen server.', 503);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    const headers = { Authorization: `Bearer ${stripeSecretKey}`, Accept: 'application/json' };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    let url = `${stripeApiBase}${endpoint}`;
    const init = { method, headers, signal: controller.signal };
    if (params) {
      const encoded = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) encoded.append(key, String(value));
      if (method === 'GET') url += (url.includes('?') ? '&' : '?') + encoded.toString();
      else { headers['Content-Type'] = 'application/x-www-form-urlencoded'; init.body = encoded.toString(); }
    }
    response = await fetch(url, init);
  } catch {
    fail('Could not reach Stripe. Check the internet connection and try again, or pay at the counter.', 502);
  } finally {
    clearTimeout(timeout);
  }
  let data = null;
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const message = String(data?.error?.message || 'Stripe request failed.').slice(0, 300);
    fail(`Stripe could not complete the request: ${message}`, 502);
  }
  return data;
}
function stripePaymentSummary(session) {
  const paymentIntent = session?.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const charge = paymentIntent?.latest_charge && typeof paymentIntent.latest_charge === 'object' ? paymentIntent.latest_charge : null;
  const details = charge?.payment_method_details && typeof charge.payment_method_details === 'object' ? charge.payment_method_details : {};
  const type = String(details.type || paymentIntent?.payment_method_types?.[0] || session?.payment_method_types?.[0] || '').toLowerCase();
  let method = 'Stripe', detail = 'Stripe Checkout';
  if (type === 'card') {
    const brand = String(details.card?.brand || '').trim();
    const last4 = String(details.card?.last4 || '').trim();
    method = 'Card';
    detail = `${brand ? brand[0].toUpperCase() + brand.slice(1) : 'Card'}${last4 ? ' •••• ' + last4 : ''}`;
  } else if (type === 'upi') {
    method = 'UPI'; detail = String(details.upi?.vpa || '').trim() || 'UPI via Stripe';
  } else if (type === 'netbanking') {
    method = 'Net Banking'; detail = String(details.netbanking?.bank || '').trim() || 'Net banking via Stripe';
  }
  const transactionId = String(paymentIntent?.id || (typeof session?.payment_intent === 'string' ? session.payment_intent : '') || session?.id || '');
  return { method, detail, transactionId };
}
function applyStripePayment(order, session) {
  if (order.payment === 'Paid') return order;
  const summary = stripePaymentSummary(session);
  settleOrder(order, { method: summary.method, channel: 'Online', detail: summary.detail, transactionId: summary.transactionId });
  order.paymentGateway = 'Stripe';
  return order;
}
async function createStripeCheckoutSession(req, order) {
  const amount = Math.round(Number(order.total) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) fail('Order total is invalid for online payment.');
  const base = stripeReturnBase(req);
  const summary = (order.items || []).map(item => `${item.quantity} × ${item.name}`).join(', ').slice(0, 450) || 'Campus Canteen order';
  const session = await stripeRequest('/v1/checkout/sessions', {
    params: {
      mode: 'payment',
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': stripeCurrency,
      'line_items[0][price_data][unit_amount]': amount,
      'line_items[0][price_data][product_data][name]': `Campus Canteen order #${order.number}`,
      'line_items[0][price_data][product_data][description]': summary,
      success_url: `${base}/api/payments/stripe/return?session_id={CHECKOUT_SESSION_ID}&result=success`,
      cancel_url: `${base}/api/payments/stripe/return?result=cancelled`,
      client_reference_id: order.id,
      'metadata[orderId]': order.id,
      'metadata[studentId]': order.studentId,
      'payment_intent_data[metadata][orderId]': order.id
    }
  });
  if (!session?.id || !session?.url) fail('Stripe did not return a checkout page. Try again.', 502);
  return session;
}
async function retrieveStripeSession(sessionId) {
  const session = await stripeRequest(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
    params: { 'expand[0]': 'payment_intent.latest_charge' }
  });
  if (!session?.id) fail('Stripe Checkout session not found.', 502);
  return session;
}
async function verifyStripeSessionForOrder(order, studentId, sessionId) {
  const session = await retrieveStripeSession(sessionId);
  if (session.status === 'expired') fail('This Stripe Checkout session expired. Start payment again.');
  if (session.payment_status !== 'paid') fail('Payment is not complete yet. Finish Stripe Checkout and try again.', 402);
  const sessionOrderId = String(session.metadata?.orderId || session.client_reference_id || '');
  if (sessionOrderId !== order.id) fail('This payment does not belong to this order.', 400);
  const sessionStudentId = String(session.metadata?.studentId || '').trim().toUpperCase();
  if (sessionStudentId && sessionStudentId !== studentId) fail('This payment belongs to another student.', 403);
  const expectedAmount = Math.round(Number(order.total) * 100);
  if (Number(session.amount_total) !== expectedAmount) fail('The paid amount does not match this order.', 400);
  if (String(session.currency || '').toLowerCase() !== stripeCurrency) fail('The paid currency does not match this order.', 400);
  return session;
}
async function rawBody(req, limit = 700000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) fail('Request too large', 413);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}
function verifyStripeSignature(payload, header, secret, tolerance = 300) {
  if (!header || !secret) return false;
  let timestamp = '';
  const signatures = [];
  for (const part of String(header).split(',')) {
    const item = part.trim(), index = item.indexOf('=');
    if (index <= 0) continue;
    const key = item.slice(0, index), value = item.slice(index + 1);
    if (key === 't') timestamp = value;
    else if (key === 'v1') signatures.push(value);
  }
  if (!/^\d+$/.test(timestamp) || !signatures.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > tolerance) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  return signatures.some(signature => {
    try {
      const actual = Buffer.from(signature, 'hex');
      return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer);
    } catch { return false; }
  });
}
async function stripeWebhook(req) {
  if (!stripeEnabled) fail('Stripe is not configured on the canteen server.', 503);
  if (!stripeWebhookSecret) fail('Stripe webhook secret is not configured on the canteen server.', 503);
  const raw = await rawBody(req);
  if (!verifyStripeSignature(raw, req.headers['stripe-signature'], stripeWebhookSecret)) fail('Invalid Stripe webhook signature.', 400);
  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { fail('Invalid webhook payload.'); }
  const type = String(event?.type || '');
  const object = event?.data?.object || {};
  if (type !== 'checkout.session.completed' && type !== 'checkout.session.async_payment_succeeded') return { received: true, settled: false };
  if (type === 'checkout.session.completed' && object.payment_status !== 'paid') return { received: true, settled: false };
  const sessionId = String(object.id || '');
  if (!/^cs_(test|live)_[A-Za-z0-9_]+$/.test(sessionId)) return { received: true, settled: false };
  const session = await retrieveStripeSession(sessionId);
  if (session.payment_status !== 'paid') return { received: true, settled: false };
  const orderId = String(session.metadata?.orderId || session.client_reference_id || '');
  const order = db.orders.find(o => o.id === orderId);
  if (!order || order.payment === 'Paid') return { received: true, settled: false };
  const expectedAmount = Math.round(Number(order.total) * 100);
  if (Number(session.amount_total) !== expectedAmount || String(session.currency || '').toLowerCase() !== stripeCurrency) return { received: true, settled: false };
  applyStripePayment(order, session);
  await save();
  return { received: true, settled: true, orderId: order.id };
}
function localDay(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
async function closeEndOfDayOrders() {
  const todayKey = localDay(new Date());
  const stamp = new Date().toISOString();
  let changed = false;
  for (const order of db.orders || []) {
    const createdDay = localDay(order.createdAt);
    if (!createdDay || createdDay >= todayKey) continue;
    const orderOpen = order.status !== 'Collected' && order.status !== 'Closed';
    const ticketsOpen = (order.tickets || []).some(t => t.status !== 'Collected' && t.status !== 'Closed');
    if (!orderOpen && !ticketsOpen) continue;
    if (orderOpen) { order.status = 'Closed'; order.closedAt = order.closedAt || stamp; order.closeReason = 'End of day'; changed = true; }
    for (const ticket of order.tickets || []) {
      if (ticket.status === 'Collected' || ticket.status === 'Closed') continue;
      ticket.status = 'Closed'; changed = true;
    }
  }
  if (changed) await save();
  return changed;
}
async function body(req) {
  let input = '';
  for await (const chunk of req) { input += chunk; if (input.length > 700000) fail('Request too large', 413); }
  try { return JSON.parse(input || '{}'); } catch { fail('Invalid request'); }
}
function menuFields(data) {
  const name = String(data.name || '').trim();
  const category = String(data.category || '').trim();
  const description = String(data.description || '').trim();
  const price = Number(data.price), stock = Number(data.stock), kitchenId = Number(data.kitchenId);
  if (!name || !category || !Number.isFinite(price) || price <= 0 || !/^(0|[1-9]\d*)$/.test(String(data.stock ?? '')) || !Number.isSafeInteger(stock) || stock < 0 || !kitchens.some(k => k.id === kitchenId)) fail('Enter a name, category, positive price, valid stock and kitchen.');
  if (description.length > 300) fail('Description must be 300 characters or less.');
  const image = String(data.image || '');
  if (image && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 650000)) fail('Choose a smaller JPG, PNG or WebP image.');
  return { name: name.slice(0, 80), category: category.slice(0, 40), description, price: Math.round(price * 100) / 100, stock, kitchenId, image };
}
const imageApiBase = (process.env.CANTEEN_IMAGE_API || 'https://image.pollinations.ai/prompt').replace(/\/+$/, '');
async function generateMenuImage({ name, description, category }) {
  const parts = [`Professional appetizing food photograph of ${name}`];
  if (description) parts.push(description);
  if (category) parts.push(`${category} dish`);
  parts.push('freshly served on a plate, natural lighting, shallow depth of field, realistic, no text, no watermark, no people');
  const prompt = parts.join('. ').replace(/\s+/g, ' ').trim().slice(0, 500);
  const url = `${imageApiBase}/${encodeURIComponent(prompt)}?width=800&height=600&nologo=true&seed=${Math.floor(Math.random() * 1000000)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  let response, buffer;
  try {
    response = await fetch(url, { signal: controller.signal, headers: { Accept: 'image/jpeg,image/png,image/webp,image/*' } });
    if (!response.ok) fail('The AI image generator is unavailable right now. Try again or upload a photo.', 502);
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) fail('The AI image generator did not return a usable image. Try again or upload a photo.', 502);
    buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) fail('The AI image generator returned an empty image. Try again or upload a photo.', 502);
    if (buffer.length > 5 * 1024 * 1024) fail('The generated image was too large. Try again or upload a photo.', 502);
    return { image: `data:${type};base64,${buffer.toString('base64')}`, prompt };
  } catch (e) {
    if (e.status) throw e;
    fail('Could not generate an image. Check the internet connection and try again, or upload a photo.', 502);
  } finally {
    clearTimeout(timeout);
  }
}
async function api(req, url) {
  await closeEndOfDayOrders();
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[1] === 'payments' && parts[2] === 'config' && req.method === 'GET') return paymentsConfig();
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
  if (parts[1] === 'students' && parts[2] === 'login' && req.method === 'POST') {
    const data = await body(req);
    const studentId = String(data.studentId || '').trim().toUpperCase();
    const password = String(data.password ?? '');
    const student = testStudents.find(s => s.id === studentId);
    if (!student || !verifyPassword(db.studentAccounts?.[studentId], password)) fail('Invalid Student ID or password.', 401);
    const token = randomUUID();
    db.studentSessions[token] = { studentId: student.id, createdAt: new Date().toISOString() };
    await save();
    return { token, student };
  }
  if (parts[1] === 'students' && parts[2] === 'me' && !parts[3] && req.method === 'GET') {
    const auth = currentStudent(req);
    if (!auth) fail('Student session ended. Sign in again.', 401);
    return { student: auth.student };
  }
  if (parts[1] === 'students' && parts[2] === 'me' && parts[3] === 'password' && req.method === 'PUT') {
    const auth = currentStudent(req);
    if (!auth) fail('Student session ended. Sign in again.', 401);
    const data = await body(req);
    const currentPassword = String(data.currentPassword ?? '');
    const newPassword = String(data.newPassword ?? '');
    if (!verifyPassword(db.studentAccounts?.[auth.student.id], currentPassword)) fail('Current password is incorrect.', 400);
    if (newPassword.length < 6 || newPassword.length > 100) fail('New password must be 6 to 100 characters.');
    if (newPassword === currentPassword) fail('Choose a different new password.');
    db.studentAccounts[auth.student.id] = { ...hashPassword(newPassword), updatedAt: new Date().toISOString() };
    for (const [token, session] of Object.entries(db.studentSessions || {})) {
      if (session.studentId === auth.student.id && token !== auth.token) delete db.studentSessions[token];
    }
    await save();
    return { ok: true };
  }
  if (parts[1] === 'students' && parts[2] === 'logout' && req.method === 'POST') {
    const token = bearerToken(req);
    if (token && db.studentSessions?.[token]) { delete db.studentSessions[token]; await save(); }
    return { ok: true };
  }
  if (parts[1] === 'staff' && parts[2] === 'login' && req.method === 'POST') {
    const data = await body(req);
    const staffId = String(data.staffId || '').trim().toUpperCase();
    const pin = String(data.pin || '').trim();
    const staff = (db.staff || []).find(s => s.staffId === staffId);
    if (!staff || !/^\d{4,6}$/.test(pin) || !verifyPin(staff, pin)) fail('Invalid Staff ID or PIN.', 401);
    if (staff.active === false) fail('This staff account is deactivated. Ask the canteen manager.', 403);
    const token = randomUUID();
    db.staffSessions[token] = { staffId: staff.id, createdAt: new Date().toISOString() };
    await save();
    return { token, staff: staffPublic(staff), stats: staffStats(staff.id) };
  }
  if (parts[1] === 'staff' && parts[2] === 'me' && req.method === 'GET') {
    const auth = currentStaff(req);
    if (!auth) fail('Staff session ended. Sign in again.', 401);
    return { staff: staffPublic(auth.staff), stats: staffStats(auth.staff.id) };
  }
  if (parts[1] === 'staff' && parts[2] === 'logout' && req.method === 'POST') {
    const token = bearerToken(req);
    if (token && db.staffSessions?.[token]) { delete db.staffSessions[token]; await save(); }
    return { ok: true };
  }
  if (parts[1] === 'staff' && parts[2] === 'orders' && parts[4] === 'collect' && req.method === 'POST') {
    const auth = currentStaff(req);
    if (!auth) fail('Staff session ended. Sign in again.', 401);
    const order = db.orders.find(o => o.id === parts[3]); if (!order) fail('Order not found', 404);
    if (order.status === 'Collected') return order;
    collectOrder(order, auth.staff);
    await save();
    return order;
  }
  if (parts[1] === 'staff' && parts[2] === 'tickets' && req.method === 'GET') {
    const auth = currentStaff(req);
    if (!auth) fail('Staff session ended. Sign in again.', 401);
    const todayKey = localDay(new Date());
    const tickets = [];
    for (const order of db.orders || []) {
      if (localDay(order.createdAt) !== todayKey) continue;
      for (const ticket of order.tickets || []) {
        if (ticket.kitchenId !== auth.staff.kitchenId) continue;
        if (ticket.status === 'Collected' || ticket.status === 'Closed') continue;
        const ids = new Set((ticket.items || []).map(i => i.id));
        const items = (order.items || []).filter(i => ids.has(i.id)).map(i => ({ id: i.id, name: i.name, quantity: i.quantity, status: i.status || 'New', preparedAt: i.preparedAt || null }));
        if (!items.length) continue;
        const canHandOver = order.payment === 'Paid' && (order.items || []).length > 0 && (order.items || []).every(i => i.status === 'Prepared' || i.status === 'Collected');
        tickets.push({
          id: ticket.id, orderId: order.id, orderNumber: order.number, studentId: order.studentId,
          status: ticket.status, payment: order.payment, createdAt: order.createdAt,
          estimatedReadyAt: order.estimatedReadyAt || null, pickupAt: order.pickupAt || null, note: order.note || '', canHandOver, items
        });
      }
    }
    tickets.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return { kitchenId: auth.staff.kitchenId, tickets };
  }
  if (req.method === 'GET' && parts[1] === 'staff' && !parts[2]) return staffView();
  if (req.method === 'POST' && parts[1] === 'staff' && !parts[2]) {
    const data = await body(req);
    const name = String(data.name || '').trim();
    const staffId = String(data.staffId || '').trim().toUpperCase();
    const kitchenId = Number(data.kitchenId);
    const pin = String(data.pin || '').trim();
    if (name.length < 2 || name.length > 60) fail('Enter the staff member name.');
    if (!/^[A-Z0-9-]{3,20}$/.test(staffId)) fail('Staff ID must be 3-20 letters, numbers or dashes.');
    if ((db.staff || []).some(s => s.staffId === staffId)) fail('That Staff ID already exists.');
    if (!kitchens.some(k => k.id === kitchenId)) fail('Choose a valid kitchen.');
    if (!/^\d{4,6}$/.test(pin)) fail('PIN must be 4 to 6 digits.');
    const staff = { id: randomUUID(), name, staffId, kitchenId, active: true, createdAt: new Date().toISOString(), ...hashPin(pin) };
    if (!db.staff) db.staff = [];
    db.staff.push(staff); await save();
    return { ...staffPublic(staff), stats: staffStats(staff.id) };
  }
  if (req.method === 'PUT' && parts[1] === 'staff' && parts[2] && !parts[3]) {
    const data = await body(req);
    const staff = (db.staff || []).find(s => s.id === parts[2]); if (!staff) fail('Staff account not found', 404);
    const name = data.name === undefined ? staff.name : String(data.name || '').trim();
    const staffId = data.staffId === undefined ? staff.staffId : String(data.staffId || '').trim().toUpperCase();
    const kitchenId = data.kitchenId === undefined ? staff.kitchenId : Number(data.kitchenId);
    const active = data.active === undefined ? staff.active !== false : Boolean(data.active);
    const pin = data.pin === undefined || data.pin === null ? '' : String(data.pin).trim();
    if (name.length < 2 || name.length > 60) fail('Enter the staff member name.');
    if (!/^[A-Z0-9-]{3,20}$/.test(staffId)) fail('Staff ID must be 3-20 letters, numbers or dashes.');
    if ((db.staff || []).some(s => s.id !== staff.id && s.staffId === staffId)) fail('That Staff ID already exists.');
    if (!kitchens.some(k => k.id === kitchenId)) fail('Choose a valid kitchen.');
    if (pin && !/^\d{4,6}$/.test(pin)) fail('PIN must be 4 to 6 digits.');
    staff.name = name; staff.staffId = staffId; staff.kitchenId = kitchenId; staff.active = active;
    if (pin) Object.assign(staff, hashPin(pin));
    if (!active || pin) {
      for (const [token, session] of Object.entries(db.staffSessions || {})) if (session.staffId === staff.id) delete db.staffSessions[token];
    }
    await save();
    return { ...staffPublic(staff), stats: staffStats(staff.id) };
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
  if (parts[1] === 'menu' && parts[2] === 'generate-image' && req.method === 'POST') {
    const data = await body(req);
    const name = String(data.name || '').trim();
    const description = String(data.description || '').trim();
    const category = String(data.category || '').trim();
    if (!name) fail('Enter an item name first.');
    if (name.length > 80) fail('Item name must be 80 characters or less.');
    if (description.length > 300) fail('Description must be 300 characters or less.');
    return generateMenuImage({ name, description, category: category.slice(0, 40) });
  }
  if (req.method === 'GET' && parts[1] === 'menu' && !parts[2]) return { menu: db.menu.filter(i => !i.archived) };
  if (req.method === 'GET' && parts[1] === 'orders' && parts[2] && !parts[3]) {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    return order;
  }
  if (req.method === 'GET' && parts[1] === 'state') {
    const { staff, staffSessions, studentAccounts, studentSessions, ...rest } = db;
    return { ...rest, staff: staffView(), settings: settingsView(), menu: db.menu.filter(i => !i.archived), kitchens };
  }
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
    const note = String(data.note || '').trim();
    if (note.length > 200) fail('Order notes must be 200 characters or fewer.');
    let pickupAt = null;
    if (data.pickupAt !== undefined && data.pickupAt !== null && data.pickupAt !== '') {
      const parsed = new Date(data.pickupAt);
      if (Number.isNaN(parsed.getTime())) fail('Choose a valid pickup time.');
      const nowMs = Date.now();
      if (parsed.getTime() < nowMs - 60000) fail('Choose a pickup time in the future.');
      if (parsed.getTime() > nowMs + 24 * 60 * 60 * 1000) fail('Pickup time must be within the next 24 hours.');
      pickupAt = parsed.toISOString();
    }
    const quantities = new Map();
    for (const line of data.items) { const q = Number(line.quantity); if (!Number.isInteger(q) || q < 1) fail('Invalid quantity'); quantities.set(line.id, (quantities.get(line.id) || 0) + q); }
    const items = [...quantities].map(([id, quantity]) => { const item = db.menu.find(i => i.id === id && !i.archived); if (!item || item.stock < quantity) fail('An item is unavailable or has insufficient stock.'); return { ...item, quantity, status: 'New' }; });
    for (const line of items) db.menu.find(i => i.id === line.id).stock -= line.quantity;
    const now = new Date(), estimatedMinutes = estimateMinutes(items);
    const order = { id: randomUUID(), number: db.nextNumber++, studentId: studentId.slice(0, 40), items, total: items.reduce((a, i) => a + i.price * i.quantity, 0), payment: 'Pending', status: 'Preparing', createdAt: now.toISOString(), estimatedMinutes, estimatedReadyAt: new Date(now.getTime() + estimatedMinutes * 60000).toISOString(), stockReserved: true, tickets: makeTickets(items), ...(note ? { note } : {}), ...(pickupAt ? { pickupAt } : {}) };
    db.orders.unshift(order); await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'pay' && req.method === 'POST') {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (order.payment === 'Paid') return order;
    if (order.status === 'Closed') fail('This order closed at the end of the day.');
    settleOrder(order, { method: 'Cash', channel: 'Counter' });
    await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'pay-online' && parts[4] === 'stripe' && !parts[5] && req.method === 'POST') {
    const auth = currentStudent(req);
    if (!auth) fail('Student session ended. Sign in again.', 401);
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (String(order.studentId || '').trim().toUpperCase() !== auth.student.id) fail('This order belongs to another student.', 403);
    if (!stripeEnabled) fail('Stripe is not configured on the canteen server. Add STRIPE_SECRET_KEY and restart the server.', 503);
    if (order.payment === 'Paid') return { alreadyPaid: true, order };
    if (order.status === 'Closed') fail('This order closed at the end of the day.');
    const session = await createStripeCheckoutSession(req, order);
    return { provider: 'stripe', sessionId: session.id, url: session.url, orderId: order.id, testMode: stripeTestMode };
  }
  if (parts[1] === 'orders' && parts[3] === 'pay-online' && parts[4] === 'stripe' && parts[5] === 'verify' && req.method === 'POST') {
    const auth = currentStudent(req);
    if (!auth) fail('Student session ended. Sign in again.', 401);
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (String(order.studentId || '').trim().toUpperCase() !== auth.student.id) fail('This order belongs to another student.', 403);
    if (!stripeEnabled) fail('Stripe is not configured on the canteen server. Add STRIPE_SECRET_KEY and restart the server.', 503);
    if (order.payment === 'Paid') return order;
    if (order.status === 'Closed') fail('This order closed at the end of the day.');
    const data = await body(req);
    const sessionId = String(data.sessionId || '').trim();
    if (!/^cs_(test|live)_[A-Za-z0-9_]+$/.test(sessionId)) fail('Choose a valid Stripe Checkout session.');
    const session = await verifyStripeSessionForOrder(order, auth.student.id, sessionId);
    applyStripePayment(order, session);
    await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'pay-online' && !parts[4] && req.method === 'POST') {
    const auth = currentStudent(req);
    if (!auth) fail('Student session ended. Sign in again.', 401);
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (String(order.studentId || '').trim().toUpperCase() !== auth.student.id) fail('This order belongs to another student.', 403);
    if (order.payment === 'Paid') return order;
    if (order.status === 'Closed') fail('This order closed at the end of the day.');
    if (stripeEnabled) fail('Pay online through Stripe Checkout in the student app.', 400);
    const data = await body(req);
    const method = String(data.method || '').trim().toLowerCase().replace(/[\s_-]/g, '');
    let paymentMethod, detail;
    if (method === 'upi') {
      const upiId = String(data.upiId || '').trim();
      if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(upiId) || upiId.length > 100) fail('Enter a valid UPI ID like name@bank.');
      paymentMethod = 'UPI'; detail = upiId;
    } else if (method === 'card') {
      const digits = String(data.cardNumber || '').replace(/[\s-]/g, '');
      const cardName = String(data.cardName || '').trim();
      const expiry = String(data.expiry || '').trim();
      const cvv = String(data.cvv || '').trim();
      if (!/^\d{13,19}$/.test(digits)) fail('Enter a valid card number (13-19 digits).');
      if (cardName.length < 2 || cardName.length > 60) fail('Enter the name on the card.');
      const exp = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(expiry);
      if (!exp) fail('Enter card expiry as MM/YY.');
      const expYear = 2000 + Number(exp[2]), expMonth = Number(exp[1]), now = new Date();
      if (expYear < now.getFullYear() || (expYear === now.getFullYear() && expMonth < now.getMonth() + 1)) fail('This card has expired.');
      if (!/^\d{3,4}$/.test(cvv)) fail('Enter the 3 or 4 digit CVV.');
      paymentMethod = 'Card'; detail = '•••• ' + digits.slice(-4);
    } else if (method === 'netbanking') {
      const bank = String(data.bank || '').trim();
      if (bank.length < 2 || bank.length > 60) fail('Choose a bank for net banking.');
      paymentMethod = 'Net Banking'; detail = bank;
    } else fail('Choose UPI, card or net banking.');
    settleOrder(order, { method: paymentMethod, channel: 'Online', detail });
    await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'items' && parts[5] === 'prepare' && req.method === 'POST') {
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    const item = (order.items || []).find(i => i.id === parts[4]); if (!item) fail('Order item not found', 404);
    if (order.status === 'Closed') fail('This order closed at the end of the day.');
    if (item.status === 'Collected') fail('This item has already been collected.');
    const token = bearerToken(req);
    const auth = token ? currentStaff(req) : null;
    if (token && !auth) fail('Staff session ended. Sign in again.', 401);
    if (auth && auth.staff.kitchenId !== item.kitchenId) fail(`This dish belongs to ${kitchenNameById(item.kitchenId)}. You are assigned to ${kitchenNameById(auth.staff.kitchenId)}.`, 403);
    if (item.status !== 'Prepared') {
      item.status = 'Prepared'; item.preparedAt = new Date().toISOString();
      if (auth) { item.preparedBy = auth.staff.id; item.preparedByStaffCode = auth.staff.staffId; item.preparedByName = auth.staff.name; }
    }
    syncOrderStatus(order); await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'items' && parts[5] === 'collect' && req.method === 'POST') {
    const staff = collectionStaff(req);
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    const item = (order.items || []).find(i => i.id === parts[4]); if (!item) fail('Order item not found', 404);
    if (order.status === 'Closed') fail('This order closed at the end of the day.');
    if (order.payment !== 'Paid') fail('Order payment is pending. Pay online in the student app or confirm cash at the billing counter before handing over items.');
    if (item.status === 'Collected') return order;
    if (item.status !== 'Prepared') fail('This item is not ready for pickup yet.');
    const stamp = new Date().toISOString();
    stampCollected(order, [item], staff, stamp);
    await save(); return order;
  }
  if (parts[1] === 'tickets' && parts[3] === 'prepare' && req.method === 'POST') {
    const order = db.orders.find(o => o.tickets.some(t => t.id === parts[2])); if (!order) fail('Ticket not found', 404);
    const ticket = order.tickets.find(t => t.id === parts[2]);
    if (order.status === 'Closed' || ticket.status === 'Closed') fail('This order closed at the end of the day.');
    if (ticket.status === 'Collected') fail('This ticket has already been collected.');
    const ids = new Set(ticket.items.map(i => i.id));
    const stamp = new Date().toISOString();
    for (const item of order.items) if (ids.has(item.id) && item.status !== 'Collected') { item.status = 'Prepared'; item.preparedAt = item.preparedAt || stamp; }
    syncOrderStatus(order); await save(); return order;
  }
  if (parts[1] === 'tickets' && parts[3] === 'collect' && req.method === 'POST') {
    const staff = collectionStaff(req);
    const order = db.orders.find(o => o.tickets.some(t => t.id === parts[2])); if (!order) fail('Ticket not found', 404);
    const ticket = order.tickets.find(t => t.id === parts[2]);
    if (order.status === 'Closed' || ticket.status === 'Closed') fail('This order closed at the end of the day.');
    if (order.payment !== 'Paid') fail('Order payment is pending. Pay online in the student app or confirm cash at the billing counter before handing over items.');
    if (ticket.status === 'Collected') return order;
    if (ticket.status !== 'Prepared') fail('This ticket is not ready for pickup yet.');
    const ids = new Set(ticket.items.map(i => i.id));
    const stamp = new Date().toISOString();
    stampCollected(order, (order.items || []).filter(i => ids.has(i.id)), staff, stamp);
    await save(); return order;
  }
  if (parts[1] === 'orders' && parts[3] === 'collect' && req.method === 'POST') {
    const staff = collectionStaff(req);
    const order = db.orders.find(o => o.id === parts[2]); if (!order) fail('Order not found', 404);
    if (order.status === 'Collected') return order;
    collectOrder(order, staff);
    await save(); return order;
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
    if (url.pathname === '/api/payments/stripe/return' && req.method === 'GET') {
      const cancelled = url.searchParams.get('result') === 'cancelled';
      const title = cancelled ? 'Payment cancelled' : 'Payment received';
      const message = cancelled ? 'No payment was taken. Return to the Canteen app to try again or pay at the counter.' : 'Return to the Canteen app to see your order status. You can close this page.';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;padding:32px;font-family:system-ui,sans-serif;background:#f5f6f1;color:#183c32;display:grid;place-items:center;min-height:80vh;text-align:center}h1{font-size:26px;margin:0 0 12px}p{margin:0;line-height:1.5;color:#54655b}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`);
      return;
    }
    if (url.pathname === '/api/stripe/webhook' && req.method === 'POST') {
      const result = await stripeWebhook(req);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
      return;
    }
    if (url.pathname.startsWith('/api/receipt-qr/') && req.method === 'GET') {
      const order = db.orders.find(o => o.id === url.pathname.split('/').at(-1) && o.payment === 'Paid');
      if (!order) fail('Paid receipt not found', 404);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); res.end(receiptQr(order)); return;
    }
    if (url.pathname.startsWith('/api/pickup-qr/') && req.method === 'GET') {
      const order = db.orders.find(o => o.id === url.pathname.split('/').at(-1));
      if (!order) fail('Order not found', 404);
      const cells = Array.from(toQR('canteen-pickup:' + order.id));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ orderId: order.id, size: Math.sqrt(cells.length), cells })); return;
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
      const result = await api(req, url); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(result)); return;
    }
    const file = files[url.pathname]; if (!file) fail('Not found', 404);
    const content = await readFile(path.join(root, 'public', file[0])); res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-store' }); res.end(content);
  } catch (e) { res.writeHead(e.status || 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); }
}).listen(Number(process.env.PORT ?? 3000), process.env.HOST || '127.0.0.1', function () {
  console.log(`Canteen Operations running at http://localhost:${this.address().port}`);
});
setInterval(() => { closeEndOfDayOrders().catch(() => {}); }, 60000).unref?.();
