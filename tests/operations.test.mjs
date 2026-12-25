import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const offlineImageApi = 'http://127.0.0.1:1';
const cleanPaymentEnv = {
  CANTEEN_SKIP_ENV_FILE: '1',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  STRIPE_API_BASE: '',
  STRIPE_CURRENCY: '',
  PUBLIC_BASE_URL: ''
};
async function startServer(directory, env = {}) {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ...cleanPaymentEnv, PORT: '0', CANTEEN_DATA_DIR: directory, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += String(chunk); });
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timed out ' + stderr)), 10000);
      server.stdout.on('data', chunk => {
        const match = String(chunk).match(/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
      server.on('error', reject);
      server.on('exit', code => { if (code) reject(new Error('Server exited: ' + code + ' ' + stderr)); });
    });
    const call = async (route, method = 'GET', data, token) => {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetch(`http://127.0.0.1:${port}/api/${route}`, {
        method, headers, ...(data ? { body: JSON.stringify(data) } : {})
      });
      const result = await response.json();
      return { status: response.status, result };
    };
    return {
      server, port, call,
      stop: async () => { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
    };
  } catch (error) {
    server.kill();
    throw error;
  }
}

test('menu, cash payment and separate kitchen tickets', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'canteen-test-'));
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ...cleanPaymentEnv, PORT: '0', CANTEEN_DATA_DIR: directory, CANTEEN_IMAGE_API: offlineImageApi },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timed out')), 10000);
      server.stdout.on('data', chunk => {
        const match = String(chunk).match(/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
      server.on('error', reject);
      server.on('exit', code => { if (code) reject(new Error('Server exited: ' + code)); });
    });
    const call = async (route, method = 'GET', data, token) => {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetch(`http://127.0.0.1:${port}/api/${route}`, {
        method, headers, ...(data ? { body: JSON.stringify(data) } : {})
      });
      const result = await response.json();
      return { status: response.status, result };
    };
    const initial = (await call('state')).result;
    assert.equal('studentAccounts' in initial, false);
    assert.equal('studentSessions' in initial, false);
    assert.ok(initial.menu.every(i => typeof i.description === 'string' && i.description.length > 0));
    assert.deepEqual((await call('payments/config')).result, { provider: 'demo', stripeEnabled: false, currency: 'INR', testMode: false, webhookConfigured: false });
    const settings = await call('settings', 'PUT', { name: 'Test Canteen', theme: 'pack-winter', mode: 'dark', logo: '', packs: [{ id: 'pack-winter', name: 'Winter festival', primary: '#344b75', accent: '#c9e7ff' }] });
    assert.equal(settings.status, 200);
    assert.equal((await call('settings')).result.mode, 'dark');
    assert.equal((await call('state')).result.settings.packs[0].name, 'Winter festival');
    const separateModes = await call('settings', 'PUT', { name: 'Test Canteen', theme: 'mono', dashboardMode: 'light', logo: '', packs: [] });
    assert.equal(separateModes.status, 200);
    assert.equal((await call('settings')).result.dashboardMode, 'light');
    assert.equal((await call('state')).result.settings.dashboardMode, 'light');
    assert.equal((await call('settings')).result.theme, 'mono');
    assert.deepEqual((await call('students/stu1024/preferences')).result, { mode: 'system', reduceMotion: false });
    const savedPref = await call('students/stu1024/preferences', 'PUT', { mode: 'dark', theme: 'ocean', reduceMotion: true });
    assert.equal(savedPref.status, 200);
    assert.deepEqual((await call('students/STU1024/preferences')).result, { mode: 'dark', reduceMotion: true });
    assert.deepEqual((await call('students/STU1081/preferences')).result, { mode: 'system', reduceMotion: false });
    assert.equal((await call('settings')).result.dashboardMode, 'light');
    assert.equal((await call('settings')).result.theme, 'mono');
    assert.equal((await call('students/STU1024/preferences', 'PUT', { mode: 'invalid' })).status, 400);
    assert.equal((await call('students/login', 'POST', { studentId: 'stu1024', password: 'wrong' })).status, 401);
    assert.equal((await call('students/login', 'POST', { studentId: 'UNKNOWN', password: 'student123' })).status, 401);
    const studentLogin = await call('students/login', 'POST', { studentId: 'stu1024', password: 'student123' });
    assert.equal(studentLogin.status, 200);
    assert.equal(studentLogin.result.student.name, 'Aarav Sharma');
    const studentToken = studentLogin.result.token;
    assert.equal((await call('students/me', 'GET', undefined, studentToken)).result.student.id, 'STU1024');
    assert.equal((await call('students/me')).status, 401);
    const secondStudentLogin = await call('students/login', 'POST', { studentId: 'STU1024', password: 'student123' });
    assert.equal(secondStudentLogin.status, 200);
    assert.equal((await call('students/me/password', 'PUT', { currentPassword: 'wrong', newPassword: 'newpass123' }, studentToken)).status, 400);
    assert.equal((await call('students/me/password', 'PUT', { currentPassword: 'student123', newPassword: '123' }, studentToken)).status, 400);
    assert.equal((await call('students/me/password', 'PUT', { currentPassword: 'student123', newPassword: 'student123' }, studentToken)).status, 400);
    assert.equal((await call('students/me/password', 'PUT', { currentPassword: 'student123', newPassword: 'newpass123' }, studentToken)).status, 200);
    assert.equal((await call('students/me', 'GET', undefined, secondStudentLogin.result.token)).status, 401);
    assert.equal((await call('students/me', 'GET', undefined, studentToken)).status, 200);
    assert.equal((await call('students/login', 'POST', { studentId: 'STU1024', password: 'student123' })).status, 401);
    assert.equal((await call('students/login', 'POST', { studentId: 'STU1024', password: 'newpass123' })).status, 200);
    assert.equal((await call('students/logout', 'POST', undefined, studentToken)).status, 200);
    assert.equal((await call('students/me', 'GET', undefined, studentToken)).status, 401);
    assert.equal((await call('menu')).result.menu.length, initial.menu.length);
    const first = initial.menu.find(i => i.kitchenId === 1);
    const second = initial.menu.find(i => i.kitchenId === 2);
    const created = await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 2 }, { id: second.id, quantity: 1 }] });
    assert.equal(created.status, 200);
    assert.equal(created.result.payment, 'Pending');
    assert.equal(created.result.status, 'Preparing');
    assert.equal((await call('orders/' + created.result.id)).result.number, created.result.number);
    assert.equal(created.result.tickets.length, 2);
    assert.deepEqual(created.result.items.map(i => i.status), ['New', 'New']);
    assert.ok(created.result.estimatedMinutes >= 5);
    assert.ok(Number.isFinite(Date.parse(created.result.estimatedReadyAt)));
    assert.equal((await call('state')).result.menu.find(i => i.id === first.id).stock, first.stock - 2);
    const beforePayPrepare = await call(`tickets/${created.result.tickets[0].id}/prepare`, 'POST');
    assert.equal(beforePayPrepare.status, 200);
    assert.equal(beforePayPrepare.result.status, 'Preparing');
    assert.deepEqual(beforePayPrepare.result.items.map(i => i.status), ['Prepared', 'New']);
    assert.equal((await call(`orders/${created.result.id}/items/${first.id}/collect`, 'POST')).status, 400);
    assert.equal((await call(`tickets/${created.result.tickets[0].id}/collect`, 'POST')).status, 400);
    assert.equal((await call(`orders/${created.result.id}/collect`, 'POST')).status, 400);
    const paid = (await call(`orders/${created.result.id}/pay`, 'POST')).result;
    assert.equal(paid.payment, 'Paid');
    assert.equal(paid.status, 'Preparing');
    assert.equal(paid.items[0].status, 'Prepared');
    assert.deepEqual(paid.tickets.map(t => t.status), ['Prepared', 'New']);
    assert.ok(paid.estimatedMinutes >= 5);
    assert.ok(Number.isFinite(Date.parse(paid.estimatedReadyAt)));
    assert.match(paid.transactionId, /^TXN-[0-9a-f-]{36}$/);
    const qr = await fetch(`http://127.0.0.1:${port}/api/receipt-qr/${paid.id}`);
    assert.equal(qr.status, 200);
    const qrSvg = await qr.text();
    assert.match(qrSvg, /<svg[^>]*width="\d+"[^>]*height="\d+"/);
    assert.match(qrSvg, /<path fill="black"/);
    const pickupQrResponse = await fetch(`http://127.0.0.1:${port}/api/pickup-qr/${paid.id}`);
    assert.equal(pickupQrResponse.status, 200);
    const pickupQr = await pickupQrResponse.json();
    assert.equal(pickupQr.orderId, paid.id);
    assert.ok(Number.isInteger(pickupQr.size) && pickupQr.size > 0);
    assert.equal(pickupQr.cells.length, pickupQr.size * pickupQr.size);
    assert.ok(pickupQr.cells.every(cell => cell === 0 || cell === 1));
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/pickup-qr/missing`)).status, 404);
    const ticketQr = await fetch(`http://127.0.0.1:${port}/api/ticket-qr/${paid.tickets[0].id}`);
    assert.equal(ticketQr.status, 200);
    assert.equal(await ticketQr.text(), qrSvg);
    const secondTicketQr = await fetch(`http://127.0.0.1:${port}/api/ticket-qr/${paid.tickets[1].id}`);
    assert.equal(secondTicketQr.status, 200);
    assert.equal(await secondTicketQr.text(), qrSvg);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/ticket-qr/missing`)).status, 404);
    const firstItemQr = await fetch(`http://127.0.0.1:${port}/api/item-qr/${paid.id}/${first.id}`);
    assert.equal(firstItemQr.status, 200);
    const firstItemQrSvg = await firstItemQr.text();
    assert.match(firstItemQrSvg, /<svg[^>]*width="\d+"[^>]*height="\d+"/);
    assert.notEqual(firstItemQrSvg, qrSvg);
    const secondItemQr = await fetch(`http://127.0.0.1:${port}/api/item-qr/${paid.id}/${second.id}`);
    assert.equal(secondItemQr.status, 200);
    const secondItemQrSvg = await secondItemQr.text();
    assert.notEqual(secondItemQrSvg, firstItemQrSvg);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/item-qr/${paid.id}/missing`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/item-qr/missing/${first.id}`)).status, 404);
    assert.deepEqual(paid.tickets.map(t => t.kitchenId), [1, 2]);
    const after = (await call('state')).result;
    assert.equal(after.menu.find(i => i.id === first.id).stock, first.stock - 2);
    await call(`orders/${created.result.id}/pay`, 'POST');
    assert.equal((await call('state')).result.menu.find(i => i.id === first.id).stock, first.stock - 2);
    const firstPrepared = await call(`tickets/${paid.tickets[0].id}/prepare`, 'POST');
    assert.equal(firstPrepared.result.status, 'Preparing');
    assert.equal((await call(`tickets/${paid.tickets[1].id}/collect`, 'POST')).status, 400);
    assert.equal((await call(`orders/${paid.id}/collect`, 'POST')).status, 400);
    const studentCollectToken = (await call('students/login', 'POST', { studentId: 'STU1024', password: 'newpass123' })).result.token;
    const studentCollectDenied = await call(`orders/${paid.id}/collect`, 'POST', undefined, studentCollectToken);
    assert.equal(studentCollectDenied.status, 403);
    assert.match(studentCollectDenied.result.error, /staff/i);
    assert.equal((await call(`tickets/${paid.tickets[0].id}/collect`, 'POST', undefined, studentCollectToken)).status, 403);
    assert.equal((await call(`orders/${paid.id}/items/${first.id}/collect`, 'POST', undefined, studentCollectToken)).status, 403);
    const otherStudentToken = (await call('students/login', 'POST', { studentId: 'STU1081', password: 'student123' })).result.token;
    const onlineOrder = (await call('orders', 'POST', { studentId: 'STU1024', items: [{ id: first.id, quantity: 1 }] })).result;
    assert.equal((await call(`orders/${onlineOrder.id}/pay-online`, 'POST', { method: 'UPI', upiId: 'demo@campus' })).status, 401);
    assert.equal((await call(`orders/${onlineOrder.id}/pay-online`, 'POST', { method: 'UPI', upiId: 'demo@campus' }, otherStudentToken)).status, 403);
    assert.equal((await call(`orders/${onlineOrder.id}/pay-online`, 'POST', { method: 'UPI', upiId: 'bad' }, studentCollectToken)).status, 400);
    assert.equal((await call(`orders/${onlineOrder.id}/pay-online`, 'POST', { method: 'Crypto' }, studentCollectToken)).status, 400);
    const onlinePaid = await call(`orders/${onlineOrder.id}/pay-online`, 'POST', { method: 'UPI', upiId: 'demo@campus' }, studentCollectToken);
    assert.equal(onlinePaid.status, 200);
    assert.equal(onlinePaid.result.payment, 'Paid');
    assert.equal(onlinePaid.result.paymentMethod, 'UPI');
    assert.equal(onlinePaid.result.paymentChannel, 'Online');
    assert.equal(onlinePaid.result.paymentDetail, 'demo@campus');
    assert.match(onlinePaid.result.transactionId, /^ONL-/);
    assert.equal(onlinePaid.result.status, 'Preparing');
    assert.ok(onlinePaid.result.paidAt);
    const cashAfterOnline = await call(`orders/${onlineOrder.id}/pay`, 'POST');
    assert.equal(cashAfterOnline.status, 200);
    assert.equal(cashAfterOnline.result.paymentMethod, 'UPI');
    assert.equal(cashAfterOnline.result.transactionId, onlinePaid.result.transactionId);
    const onlineSpending = await call('students/STU1024/orders');
    assert.ok(onlineSpending.result.orders.some(o => o.id === onlineOrder.id && o.payment === 'Paid' && o.paymentMethod === 'UPI'));
    const cardOrder = (await call('orders', 'POST', { studentId: 'STU1024', items: [{ id: second.id, quantity: 1 }] })).result;
    assert.equal((await call(`orders/${cardOrder.id}/pay-online`, 'POST', { method: 'Card', cardNumber: '4111 1111 1111 1111', cardName: 'Aarav Sharma', expiry: '12/20', cvv: '123' }, studentCollectToken)).status, 400);
    assert.equal((await call(`orders/${cardOrder.id}/pay-online`, 'POST', { method: 'Card', cardNumber: '4111111111111111', cardName: 'Aarav Sharma', expiry: '12/35', cvv: '12' }, studentCollectToken)).status, 400);
    const cardPaid = await call(`orders/${cardOrder.id}/pay-online`, 'POST', { method: 'Card', cardNumber: '4111 1111 1111 1111', cardName: 'Aarav Sharma', expiry: '12/35', cvv: '123' }, studentCollectToken);
    assert.equal(cardPaid.status, 200);
    assert.equal(cardPaid.result.paymentMethod, 'Card');
    assert.equal(cardPaid.result.paymentDetail, '•••• 1111');
    assert.equal('cardNumber' in cardPaid.result, false);
    assert.equal('cvv' in cardPaid.result, false);
    const stateText = JSON.stringify((await call('state')).result);
    assert.equal(/4111|Aarav Sharma|cardNumber|cvv/i.test(stateText), false);
    const netOrder = (await call('orders', 'POST', { studentId: 'STU1024', items: [{ id: second.id, quantity: 1 }] })).result;
    const netPaid = await call(`orders/${netOrder.id}/pay-online`, 'POST', { method: 'NetBanking', bank: 'HDFC Bank' }, studentCollectToken);
    assert.equal(netPaid.status, 200);
    assert.equal(netPaid.result.paymentMethod, 'Net Banking');
    assert.equal(netPaid.result.paymentDetail, 'HDFC Bank');
    const partial = await call(`tickets/${paid.tickets[0].id}/collect`, 'POST');
    assert.equal(partial.status, 200);
    assert.equal(partial.result.status, 'Preparing');
    assert.deepEqual(partial.result.tickets.map(t => t.status), ['Collected', 'New']);
    assert.equal((await call(`tickets/${paid.tickets[0].id}/collect`, 'POST')).status, 200);
    assert.equal((await call(`tickets/${paid.tickets[0].id}/prepare`, 'POST')).status, 400);
    const secondPrepared = await call(`tickets/${paid.tickets[1].id}/prepare`, 'POST');
    assert.equal(secondPrepared.result.status, 'Ready');
    assert.equal((await call(`orders/${paid.id}/collect`, 'POST')).result.status, 'Collected');
    assert.deepEqual((await call(`orders/${paid.id}`)).result.tickets.map(t => t.status), ['Collected', 'Collected']);
    const spending = await call('students/test/orders');
    assert.equal(spending.status, 200);
    assert.equal(spending.result.summary.paidCount, 1);
    assert.equal(spending.result.summary.totalSpent, paid.total);
    assert.equal(spending.result.summary.itemCount, 3);
    assert.equal((await call('students/test/orders?from=2099-01-01')).result.summary.totalSpent, 0);
    assert.equal((await call('students/test/orders?from=2026-12-21&to=2026-01-01')).status, 400);
    assert.equal((await call('students/test/orders?from=bad-date')).status, 400);
    const sameKitchen = initial.menu.filter(i => i.kitchenId === 2).slice(0, 2);
    const combo = (await call('orders', 'POST', { studentId: 'TEST', items: sameKitchen.map(i => ({ id: i.id, quantity: 1 })) })).result;
    assert.equal(combo.tickets.length, 1);
    assert.deepEqual(combo.items.map(i => i.status), ['New', 'New']);
    const comboFirstReady = await call(`orders/${combo.id}/items/${sameKitchen[0].id}/prepare`, 'POST');
    assert.equal(comboFirstReady.status, 200);
    assert.equal(comboFirstReady.result.status, 'Preparing');
    assert.deepEqual(comboFirstReady.result.items.map(i => i.status), ['Prepared', 'New']);
    assert.equal((await call(`orders/${combo.id}/items/${sameKitchen[0].id}/collect`, 'POST')).status, 400);
    const comboPaid = (await call(`orders/${combo.id}/pay`, 'POST')).result;
    assert.equal(comboPaid.tickets.length, 1);
    assert.equal(comboPaid.items[0].status, 'Prepared');
    assert.equal((await call(`orders/${combo.id}/items/${sameKitchen[1].id}/collect`, 'POST')).status, 400);
    const firstItemCollected = await call(`orders/${combo.id}/items/${sameKitchen[0].id}/collect`, 'POST');
    assert.equal(firstItemCollected.result.status, 'Preparing');
    assert.equal(firstItemCollected.result.items.find(i => i.id === sameKitchen[0].id).status, 'Collected');
    assert.equal((await call(`orders/${combo.id}/items/${sameKitchen[0].id}/prepare`, 'POST')).status, 400);
    const secondItemReady = await call(`orders/${combo.id}/items/${sameKitchen[1].id}/prepare`, 'POST');
    assert.equal(secondItemReady.result.status, 'Ready');
    const secondItemCollected = await call(`orders/${combo.id}/items/${sameKitchen[1].id}/collect`, 'POST');
    assert.equal(secondItemCollected.result.status, 'Collected');
    assert.deepEqual(secondItemCollected.result.items.map(i => i.status), ['Collected', 'Collected']);
    const stateWithStaff = (await call('state')).result;
    assert.equal(stateWithStaff.staff.length, 4);
    assert.equal('pinHash' in stateWithStaff.staff[0], false);
    assert.equal('pinSalt' in stateWithStaff.staff[0], false);
    assert.equal('staffSessions' in stateWithStaff, false);
    assert.equal('studentAccounts' in stateWithStaff, false);
    assert.equal('studentSessions' in stateWithStaff, false);
    assert.equal((await call('staff/login', 'POST', { staffId: 'STF101', pin: '9999' })).status, 401);
    const kitchen1Login = await call('staff/login', 'POST', { staffId: 'stf101', pin: '1111' });
    assert.equal(kitchen1Login.status, 200);
    assert.equal(kitchen1Login.result.staff.kitchenId, 1);
    assert.equal(kitchen1Login.result.stats.today.orders, 0);
    const kitchen1Token = kitchen1Login.result.token;
    const me = await call('staff/me', 'GET', undefined, kitchen1Token);
    assert.equal(me.status, 200);
    assert.equal(me.result.staff.staffId, 'STF101');
    assert.equal((await call('staff/me')).status, 401);
    const addedStaff = await call('staff', 'POST', { name: 'Test Cook', staffId: 'tst01', kitchenId: 2, pin: '4321' });
    assert.equal(addedStaff.status, 200);
    assert.equal(addedStaff.result.staffId, 'TST01');
    assert.equal('pinHash' in addedStaff.result, false);
    assert.equal((await call('staff', 'POST', { name: 'Dup Cook', staffId: 'TST01', kitchenId: 2, pin: '1234' })).status, 400);
    assert.equal((await call('staff', 'POST', { name: 'Bad Pin', staffId: 'TST02', kitchenId: 2, pin: '12' })).status, 400);
    assert.equal((await call('staff', 'POST', { name: 'Bad Kitchen', staffId: 'TST03', kitchenId: 99, pin: '1234' })).status, 400);
    const cookLogin = await call('staff/login', 'POST', { staffId: 'tst01', pin: '4321' });
    assert.equal(cookLogin.status, 200);
    const cookToken = cookLogin.result.token;
    const pickupAt = new Date(Date.now() + 45 * 60000).toISOString();
    const workOrder = (await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 2 }, { id: second.id, quantity: 1 }], note: 'Less spicy, no onion', pickupAt })).result;
    assert.equal(workOrder.note, 'Less spicy, no onion');
    assert.equal(workOrder.pickupAt, pickupAt);
    assert.equal((await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }], note: 'x'.repeat(201) })).status, 400);
    assert.equal((await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }], pickupAt: new Date(Date.now() - 3600000).toISOString() })).status, 400);
    assert.equal((await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }], pickupAt: new Date(Date.now() + 25 * 3600000).toISOString() })).status, 400);
    const wrongKitchen = await call(`orders/${workOrder.id}/items/${second.id}/prepare`, 'POST', undefined, kitchen1Token);
    assert.equal(wrongKitchen.status, 403);
    assert.match(wrongKitchen.result.error, /Chinese/);
    assert.equal((await call(`orders/${workOrder.id}/items/${first.id}/prepare`, 'POST', undefined, cookToken)).status, 403);
    await new Promise(resolve => setTimeout(resolve, 25));
    const preparedByStaff = await call(`orders/${workOrder.id}/items/${first.id}/prepare`, 'POST', undefined, kitchen1Token);
    assert.equal(preparedByStaff.status, 200);
    const preparedItem = preparedByStaff.result.items.find(i => i.id === first.id);
    assert.equal(preparedItem.status, 'Prepared');
    assert.equal(preparedItem.preparedByStaffCode, 'STF101');
    const statsAfter = (await call('staff/me', 'GET', undefined, kitchen1Token)).result.stats;
    assert.equal(statsAfter.today.orders, 1);
    assert.equal(statsAfter.today.dishes, 1);
    assert.equal(statsAfter.today.quantity, 2);
    assert.equal(statsAfter.today.recent[0].orderNumber, workOrder.number);
    const repeatPrepare = await call(`orders/${workOrder.id}/items/${first.id}/prepare`, 'POST', undefined, kitchen1Token);
    assert.equal(repeatPrepare.status, 200);
    assert.equal((await call('staff/me', 'GET', undefined, kitchen1Token)).result.stats.today.dishes, 1);
    assert.equal((await call('staff/tickets')).status, 401);
    const kitchen1Tickets = await call('staff/tickets', 'GET', undefined, kitchen1Token);
    assert.equal(kitchen1Tickets.status, 200);
    assert.equal(kitchen1Tickets.result.kitchenId, 1);
    const workTicket = kitchen1Tickets.result.tickets.find(t => t.orderId === workOrder.id);
    assert.ok(workTicket);
    assert.equal(workTicket.orderNumber, workOrder.number);
    assert.equal(workTicket.studentId, 'TEST');
    assert.equal(workTicket.note, 'Less spicy, no onion');
    assert.equal(workTicket.pickupAt, pickupAt);
    assert.equal(workTicket.status, 'Prepared');
    assert.equal(workTicket.canHandOver, false);
    assert.deepEqual(workTicket.items.map(i => [i.id, i.quantity, i.status]), [[first.id, 2, 'Prepared']]);
    assert.ok(kitchen1Tickets.result.tickets.every(t => !t.items.some(i => i.id === second.id)));
    const handoverOrder = (await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }] })).result;
    assert.equal((await call(`staff/orders/${handoverOrder.id}/collect`, 'POST')).status, 401);
    assert.equal((await call(`staff/orders/${handoverOrder.id}/collect`, 'POST', undefined, kitchen1Token)).status, 400);
    assert.equal((await call(`orders/${handoverOrder.id}/pay`, 'POST')).status, 200);
    assert.equal((await call(`staff/orders/${handoverOrder.id}/collect`, 'POST', undefined, kitchen1Token)).status, 400);
    await call(`orders/${handoverOrder.id}/items/${first.id}/prepare`, 'POST', undefined, kitchen1Token);
    const handoverTickets = await call('staff/tickets', 'GET', undefined, kitchen1Token);
    const handoverTicket = handoverTickets.result.tickets.find(t => t.orderId === handoverOrder.id);
    assert.ok(handoverTicket);
    assert.equal(handoverTicket.canHandOver, true);
    const handedOver = await call(`staff/orders/${handoverOrder.id}/collect`, 'POST', undefined, kitchen1Token);
    assert.equal(handedOver.status, 200);
    assert.equal(handedOver.result.status, 'Collected');
    assert.equal(handedOver.result.collectedByStaffCode, 'STF101');
    assert.equal(handedOver.result.items[0].collectedByStaffCode, 'STF101');
    assert.equal(handedOver.result.items[0].status, 'Collected');
    const repeatHandover = await call(`staff/orders/${handoverOrder.id}/collect`, 'POST', undefined, kitchen1Token);
    assert.equal(repeatHandover.status, 200);
    assert.equal(repeatHandover.result.status, 'Collected');
    assert.equal((await call('staff/me', 'GET', undefined, kitchen1Token)).result.stats.today.dishes, 2);
    const historyEstimate = (await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }] })).result;
    assert.equal(historyEstimate.estimatedMinutes, 1);
    assert.ok(Math.abs(Date.parse(historyEstimate.estimatedReadyAt) - Date.now() - 60000) < 5000);
    const workOrder2 = (await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }] })).result;
    assert.equal((await call(`orders/${workOrder2.id}/items/${first.id}/prepare`, 'POST', undefined, kitchen1Token)).status, 200);
    const statsTwo = (await call('staff/me', 'GET', undefined, kitchen1Token)).result.stats;
    assert.equal(statsTwo.today.orders, 3);
    assert.equal(statsTwo.today.dishes, 3);
    assert.equal(statsTwo.today.quantity, 4);
    assert.equal(statsTwo.allTime.orders, 3);
    const stateStats = (await call('state')).result.staff.find(s => s.staffId === 'STF101').stats;
    assert.equal(stateStats.today.orders, 3);
    assert.equal(stateStats.today.dishes, 3);
    assert.equal((await call(`staff/${addedStaff.result.id}`, 'PUT', { name: 'Test Cook', staffId: 'TST01', kitchenId: 2, active: true, pin: '9876' })).status, 200);
    assert.equal((await call('staff/me', 'GET', undefined, cookToken)).status, 401);
    assert.equal((await call('staff/login', 'POST', { staffId: 'TST01', pin: '4321' })).status, 401);
    const reloginCook = await call('staff/login', 'POST', { staffId: 'TST01', pin: '9876' });
    assert.equal(reloginCook.status, 200);
    const deactivated = await call(`staff/${addedStaff.result.id}`, 'PUT', { active: false });
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.result.active, false);
    assert.equal((await call('staff/login', 'POST', { staffId: 'TST01', pin: '9876' })).status, 403);
    assert.equal((await call('staff/me', 'GET', undefined, reloginCook.result.token)).status, 401);
    assert.equal((await call('staff/logout', 'POST', undefined, kitchen1Token)).status, 200);
    assert.equal((await call('staff/me', 'GET', undefined, kitchen1Token)).status, 401);
    const updated = await call(`menu/${first.id}`, 'PUT', { ...first, price: 55 });
    assert.equal(updated.result.price, 55);
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    const pictured = await call('menu', 'POST', { name: 'Photo test', category: 'Snacks', description: 'Crisp snack portion', price: 20, stock: 2, kitchenId: 3, image });
    assert.equal(pictured.result.image, image);
    assert.equal(pictured.result.description, 'Crisp snack portion');
    assert.equal((await call('state')).result.menu.find(i => i.id === pictured.result.id).image, image);
    assert.equal((await call('state')).result.menu.find(i => i.id === pictured.result.id).description, 'Crisp snack portion');
    assert.equal((await call('menu', 'POST', { name: 'Long description', category: 'Snacks', description: 'x'.repeat(301), price: 10, stock: 1, kitchenId: 3 })).status, 400);
    assert.equal((await call('menu', 'POST', { ...first, image: 'not-an-image' })).status, 400);
    assert.equal((await call('menu/generate-image', 'POST', { description: 'No name' })).status, 400);
    assert.equal((await call('menu/generate-image', 'POST', { name: 'Dosa', description: 'x'.repeat(301) })).status, 400);
    const offlineImage = await call('menu/generate-image', 'POST', { name: 'Masala Dosa', description: 'Crisp golden dosa' });
    assert.equal(offlineImage.status, 502);
    assert.match(offlineImage.result.error, /internet|upload/i);
    for (const stock of ['-1', '01', '1.5', '']) {
      assert.equal((await call('menu', 'POST', { ...first, stock })).status, 400);
    }
    assert.equal((await call('menu', 'POST', { ...first, stock: 0 })).result.stock, 0);
    assert.equal((await call(`menu/${first.id}`, 'DELETE')).status, 200);
    const removed = (await call('state')).result;
    assert.equal(removed.menu.some(i => i.id === first.id), false);
    assert.equal(removed.orders.find(o => o.id === paid.id).items[0].id, first.id);
    assert.equal((await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 1 }] })).status, 400);
    assert.equal((await call('orders', 'POST', { studentId: 'TEST', items: [{ id: first.id, quantity: 99999 }] })).status, 400);
  } finally {
    server.kill();
    await new Promise(resolve => server.once('exit', resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('Stripe Checkout sandbox payments and webhook', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'canteen-test-'));
  const stripeRequests = [];
  const sessions = new Map();
  let sessionCounter = 0;
  let failNextSession = false;
  const mockStripe = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://localhost');
    stripeRequests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body: raw });
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.headers.authorization !== 'Bearer sk_test_mock_key') return send(401, { error: { message: 'Invalid API Key provided' } });
    if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      if (failNextSession) { failNextSession = false; return send(400, { error: { message: 'Test Stripe outage' } }); }
      const params = new URLSearchParams(raw);
      const session = {
        id: `cs_test_${++sessionCounter}`,
        object: 'checkout.session',
        status: 'open',
        payment_status: 'unpaid',
        url: `https://checkout.stripe.com/c/pay/cs_test_${sessionCounter}`,
        amount_total: Number(params.get('line_items[0][price_data][unit_amount]')),
        currency: params.get('line_items[0][price_data][currency]'),
        client_reference_id: params.get('client_reference_id'),
        metadata: {
          orderId: params.get('metadata[orderId]'),
          studentId: params.get('metadata[studentId]')
        },
        payment_method_types: ['card'],
        payment_intent: null,
        success_url: params.get('success_url'),
        cancel_url: params.get('cancel_url')
      };
      sessions.set(session.id, session);
      return send(200, session);
    }
    const match = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && match) {
      const session = sessions.get(decodeURIComponent(match[1]));
      if (!session) return send(404, { error: { message: 'No such checkout session' } });
      return send(200, session);
    }
    send(404, { error: { message: 'Not found' } });
  });
  await new Promise(resolve => mockStripe.listen(0, '127.0.0.1', resolve));
  const mockPort = mockStripe.address().port;
  const started = await startServer(directory, {
    CANTEEN_IMAGE_API: offlineImageApi,
    STRIPE_SECRET_KEY: 'sk_test_mock_key',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_mock',
    STRIPE_API_BASE: `http://127.0.0.1:${mockPort}`,
    PUBLIC_BASE_URL: 'http://canteen.test:3001'
  });
  try {
    const config = await started.call('payments/config');
    assert.equal(config.status, 200);
    assert.deepEqual(config.result, { provider: 'stripe', stripeEnabled: true, currency: 'INR', testMode: true, webhookConfigured: true });
    const login = await started.call('students/login', 'POST', { studentId: 'STU1024', password: 'student123' });
    const otherLogin = await started.call('students/login', 'POST', { studentId: 'STU1081', password: 'student123' });
    const token = login.result.token, otherToken = otherLogin.result.token;
    const state = (await started.call('state')).result;
    const item = state.menu.find(i => i.kitchenId === 1);
    const order = (await started.call('orders', 'POST', { studentId: 'STU1024', items: [{ id: item.id, quantity: 2 }] })).result;
    assert.equal(order.payment, 'Pending');
    assert.equal((await started.call(`orders/${order.id}/pay-online/stripe`, 'POST')).status, 401);
    assert.equal((await started.call(`orders/${order.id}/pay-online/stripe`, 'POST', undefined, otherToken)).status, 403);
    assert.equal((await started.call(`orders/${order.id}/pay-online`, 'POST', { method: 'UPI', upiId: 'demo@campus' }, token)).status, 400);
    const startedSession = await started.call(`orders/${order.id}/pay-online/stripe`, 'POST', undefined, token);
    assert.equal(startedSession.status, 200);
    assert.equal(startedSession.result.provider, 'stripe');
    assert.equal(startedSession.result.testMode, true);
    assert.equal(startedSession.result.sessionId, 'cs_test_1');
    assert.equal(startedSession.result.url, 'https://checkout.stripe.com/c/pay/cs_test_1');
    assert.equal(JSON.stringify(startedSession.result).includes('sk_test_mock_key'), false);
    const createRequest = stripeRequests.find(r => r.method === 'POST');
    assert.equal(createRequest.headers.authorization, 'Bearer sk_test_mock_key');
    const form = new URLSearchParams(createRequest.body);
    assert.equal(form.get('mode'), 'payment');
    assert.equal(form.get('line_items[0][price_data][currency]'), 'inr');
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), String(Math.round(order.total * 100)));
    assert.equal(form.get('client_reference_id'), order.id);
    assert.equal(form.get('metadata[orderId]'), order.id);
    assert.equal(form.get('metadata[studentId]'), 'STU1024');
    assert.equal(form.get('success_url'), 'http://canteen.test:3001/api/payments/stripe/return?session_id={CHECKOUT_SESSION_ID}&result=success');
    assert.equal(form.get('cancel_url'), 'http://canteen.test:3001/api/payments/stripe/return?result=cancelled');
    const returnPage = await fetch('http://127.0.0.1:' + started.port + '/api/payments/stripe/return?result=cancelled');
    assert.equal(returnPage.status, 200);
    assert.match(await returnPage.text(), /Payment cancelled/i);
    const unpaidVerify = await started.call(`orders/${order.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_1' }, token);
    assert.equal(unpaidVerify.status, 402);
    assert.equal((await started.call(`orders/${order.id}`)).result.payment, 'Pending');
    const session = sessions.get('cs_test_1');
    session.status = 'complete';
    session.payment_status = 'paid';
    session.payment_intent = { id: 'pi_test_1', payment_method_types: ['card'], latest_charge: { payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242' } } } };
    assert.equal((await started.call(`orders/${order.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_1' }, otherToken)).status, 403);
    assert.equal((await started.call(`orders/${order.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_1' })).status, 401);
    const verified = await started.call(`orders/${order.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_1' }, token);
    assert.equal(verified.status, 200);
    assert.equal(verified.result.payment, 'Paid');
    assert.equal(verified.result.paymentMethod, 'Card');
    assert.equal(verified.result.paymentChannel, 'Online');
    assert.equal(verified.result.paymentDetail, 'Visa •••• 4242');
    assert.equal(verified.result.transactionId, 'pi_test_1');
    assert.equal(verified.result.paymentGateway, 'Stripe');
    assert.ok(verified.result.paidAt);
    const cashAfter = await started.call(`orders/${order.id}/pay`, 'POST');
    assert.equal(cashAfter.status, 200);
    assert.equal(cashAfter.result.transactionId, 'pi_test_1');
    const repeatVerify = await started.call(`orders/${order.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_1' }, token);
    assert.equal(repeatVerify.result.transactionId, 'pi_test_1');
    const alreadyPaidStart = await started.call(`orders/${order.id}/pay-online/stripe`, 'POST', undefined, token);
    assert.equal(alreadyPaidStart.status, 200);
    assert.equal(alreadyPaidStart.result.alreadyPaid, true);
    assert.equal(alreadyPaidStart.result.order.payment, 'Paid');
    const order2 = (await started.call('orders', 'POST', { studentId: 'STU1024', items: [{ id: item.id, quantity: 1 }] })).result;
    const started2 = await started.call(`orders/${order2.id}/pay-online/stripe`, 'POST', undefined, token);
    assert.equal(started2.status, 200);
    const session2 = sessions.get('cs_test_2');
    session2.status = 'complete';
    session2.payment_status = 'paid';
    session2.payment_intent = { id: 'pi_test_2', payment_method_types: ['card'], latest_charge: { payment_method_details: { type: 'card', card: { brand: 'mastercard', last4: '4444' } } } };
    const mismatchedOrder = await started.call(`orders/${order2.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_1' }, token);
    assert.equal(mismatchedOrder.status, 400);
    assert.match(mismatchedOrder.result.error, /does not belong/i);
    const originalAmount = session2.amount_total;
    session2.amount_total = originalAmount - 100;
    const wrongAmount = await started.call(`orders/${order2.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_2' }, token);
    assert.equal(wrongAmount.status, 400);
    assert.match(wrongAmount.result.error, /amount/i);
    session2.amount_total = originalAmount;
    session2.currency = 'usd';
    const wrongCurrency = await started.call(`orders/${order2.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_2' }, token);
    assert.equal(wrongCurrency.status, 400);
    assert.match(wrongCurrency.result.error, /currency/i);
    session2.currency = 'inr';
    assert.equal((await started.call(`orders/${order2.id}`)).result.payment, 'Pending');
    const webhookPayload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_test_2', payment_status: 'paid' } } });
    const sign = (payload, secret = 'whsec_test_mock', timestamp = Math.floor(Date.now() / 1000)) => {
      const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
      return `t=${timestamp},v1=${signature}`;
    };
    const deliver = async (payload, signature) => {
      const res = await fetch('http://127.0.0.1:' + started.port + '/api/stripe/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
        body: payload
      });
      return { status: res.status, result: await res.json() };
    };
    const badSignature = await deliver(webhookPayload, sign(webhookPayload, 'wrong_secret'));
    assert.equal(badSignature.status, 400);
    assert.match(badSignature.result.error, /signature/i);
    const stale = await deliver(webhookPayload, sign(webhookPayload, 'whsec_test_mock', Math.floor(Date.now() / 1000) - 600));
    assert.equal(stale.status, 400);
    const delayedUnpaidPayload = JSON.stringify({ id: 'evt_unpaid', type: 'checkout.session.completed', data: { object: { id: 'cs_test_2', payment_status: 'unpaid' } } });
    const unpaidWebhook = await deliver(delayedUnpaidPayload, sign(delayedUnpaidPayload));
    assert.equal(unpaidWebhook.status, 200);
    assert.equal(unpaidWebhook.result.settled, false);
    assert.equal((await started.call(`orders/${order2.id}`)).result.payment, 'Pending');
    const webhookResult = await deliver(webhookPayload, sign(webhookPayload));
    assert.equal(webhookResult.status, 200);
    assert.equal(webhookResult.result.settled, true);
    const paidOrder2 = (await started.call(`orders/${order2.id}`)).result;
    assert.equal(paidOrder2.payment, 'Paid');
    assert.equal(paidOrder2.paymentMethod, 'Card');
    assert.equal(paidOrder2.transactionId, 'pi_test_2');
    assert.equal(paidOrder2.paymentDetail, 'Mastercard •••• 4444');
    const duplicateWebhook = await deliver(webhookPayload, sign(webhookPayload));
    assert.equal(duplicateWebhook.result.settled, false);
    failNextSession = true;
    const order3 = (await started.call('orders', 'POST', { studentId: 'STU1024', items: [{ id: item.id, quantity: 1 }] })).result;
    const failedStart = await started.call(`orders/${order3.id}/pay-online/stripe`, 'POST', undefined, token);
    assert.equal(failedStart.status, 502);
    assert.match(failedStart.result.error, /Test Stripe outage/);
    assert.equal(failedStart.result.error.includes('sk_test_mock_key'), false);
    const stateText = JSON.stringify((await started.call('state')).result);
    assert.equal(stateText.includes('sk_test_mock_key'), false);
    assert.equal(stateText.includes('whsec_test_mock'), false);
  } finally {
    await started.stop();
    await new Promise(resolve => mockStripe.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('AI menu image generation builds a prompt from name and description', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  let requestedUrl = '';
  let mode = 'image';
  const mock = http.createServer((req, res) => {
    requestedUrl = req.url || '';
    if (mode === 'text') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('not an image'); return; }
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png);
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const directory = await mkdtemp(path.join(os.tmpdir(), 'canteen-test-'));
  const started = await startServer(directory, { CANTEEN_IMAGE_API: `http://127.0.0.1:${mock.address().port}/prompt` });
  try {
    const generated = await started.call('menu/generate-image', 'POST', { name: 'Masala Dosa', description: 'Crisp golden dosa with potato filling', category: 'Breakfast' });
    assert.equal(generated.status, 200);
    assert.equal(generated.result.image, 'data:image/png;base64,' + png.toString('base64'));
    assert.match(generated.result.prompt, /Masala Dosa/);
    assert.match(generated.result.prompt, /Crisp golden dosa with potato filling/);
    assert.match(generated.result.prompt, /Breakfast dish/);
    assert.ok(requestedUrl.startsWith('/prompt/'));
    const decodedUrl = decodeURIComponent(requestedUrl);
    assert.match(decodedUrl, /Masala Dosa/);
    assert.match(decodedUrl, /width=800/);
    assert.match(decodedUrl, /height=600/);
    mode = 'text';
    const unusable = await started.call('menu/generate-image', 'POST', { name: 'Masala Dosa' });
    assert.equal(unusable.status, 502);
    assert.match(unusable.result.error, /usable image|upload/i);
  } finally {
    await started.stop();
    await new Promise(resolve => mock.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('end-of-day auto-close closes leftover tickets and keeps history', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'canteen-test-'));
  const first = await startServer(directory, { CANTEEN_IMAGE_API: offlineImageApi });
  let openOrder, paidOrder, closedOnlineOrder, menuItem;
  try {
    const state = (await first.call('state')).result;
    menuItem = state.menu.find(i => i.kitchenId === 1);
    openOrder = (await first.call('orders', 'POST', { studentId: 'EOD', items: [{ id: menuItem.id, quantity: 1 }], note: 'Left open' })).result;
    paidOrder = (await first.call('orders', 'POST', { studentId: 'EOD', items: [{ id: menuItem.id, quantity: 2 }] })).result;
    assert.equal((await first.call(`orders/${paidOrder.id}/pay`, 'POST')).status, 200);
    closedOnlineOrder = (await first.call('orders', 'POST', { studentId: 'STU1024', items: [{ id: menuItem.id, quantity: 1 }] })).result;
  } finally {
    await first.stop();
  }
  const file = path.join(directory, 'canteen.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(12, 0, 0, 0);
  const oldStamp = yesterday.toISOString();
  for (const order of saved.orders) {
    if (order.id === openOrder.id || order.id === paidOrder.id || order.id === closedOnlineOrder.id) {
      order.createdAt = oldStamp;
      if (order.estimatedReadyAt) order.estimatedReadyAt = new Date(yesterday.getTime() + 30 * 60000).toISOString();
    }
  }
  await writeFile(file, JSON.stringify(saved, null, 2));
  const stripeClosedEnv = { STRIPE_SECRET_KEY: 'sk_test_mock_key', STRIPE_WEBHOOK_SECRET: 'whsec_test_mock', STRIPE_API_BASE: 'http://127.0.0.1:1' };
  const second = await startServer(directory, { CANTEEN_IMAGE_API: offlineImageApi, ...stripeClosedEnv });
  try {
    const state = (await second.call('state')).result;
    for (const id of [openOrder.id, paidOrder.id]) {
      const order = state.orders.find(o => o.id === id);
      assert.equal(order.status, 'Closed');
      assert.ok(order.closedAt);
      assert.ok(order.tickets.length > 0);
      assert.ok(order.tickets.every(t => t.status === 'Closed'));
    }
    const closedPaid = state.orders.find(o => o.id === paidOrder.id);
    assert.equal(closedPaid.payment, 'Paid');
    assert.match(closedPaid.transactionId, /^TXN-/);
    assert.equal((await second.call(`orders/${openOrder.id}/pay`, 'POST')).status, 400);
    const eodLogin = await second.call('students/login', 'POST', { studentId: 'STU1024', password: 'student123' });
    assert.equal(eodLogin.status, 200);
    const closedOnlinePay = await second.call(`orders/${closedOnlineOrder.id}/pay-online`, 'POST', { method: 'UPI', upiId: 'demo@campus' }, eodLogin.result.token);
    assert.equal(closedOnlinePay.status, 400);
    assert.match(closedOnlinePay.result.error, /closed/i);
    assert.equal((await second.call('payments/config')).result.provider, 'stripe');
    const closedStripeStart = await second.call(`orders/${closedOnlineOrder.id}/pay-online/stripe`, 'POST', undefined, eodLogin.result.token);
    assert.equal(closedStripeStart.status, 400);
    assert.match(closedStripeStart.result.error, /closed/i);
    const closedStripeVerify = await second.call(`orders/${closedOnlineOrder.id}/pay-online/stripe/verify`, 'POST', { sessionId: 'cs_test_closed' }, eodLogin.result.token);
    assert.equal(closedStripeVerify.status, 400);
    assert.match(closedStripeVerify.result.error, /closed/i);
    assert.equal((await second.call(`orders/${openOrder.id}/items/${menuItem.id}/prepare`, 'POST')).status, 400);
    assert.equal((await second.call(`orders/${openOrder.id}/items/${menuItem.id}/collect`, 'POST')).status, 400);
    assert.equal((await second.call(`orders/${openOrder.id}/collect`, 'POST')).status, 400);
    assert.equal((await second.call(`tickets/${openOrder.tickets[0].id}/prepare`, 'POST')).status, 400);
    assert.equal((await second.call(`tickets/${openOrder.tickets[0].id}/collect`, 'POST')).status, 400);
    const spending = (await second.call('students/EOD/orders')).result;
    assert.equal(spending.orders.length, 2);
    assert.equal(spending.summary.paidCount, 1);
    assert.equal(spending.summary.totalSpent, paidOrder.total);
    assert.ok(spending.orders.some(o => o.id === openOrder.id && o.status === 'Closed'));
    const login = await second.call('staff/login', 'POST', { staffId: 'STF101', pin: '1111' });
    const tickets = await second.call('staff/tickets', 'GET', undefined, login.result.token);
    assert.equal(tickets.status, 200);
    assert.ok(tickets.result.tickets.every(t => t.orderId !== openOrder.id && t.orderId !== paidOrder.id));
    assert.ok((await second.call('state')).result.orders.some(o => o.id === openOrder.id));
  } finally {
    await second.stop();
    await rm(directory, { recursive: true, force: true });
  }
});
