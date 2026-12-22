import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('menu, cash payment and separate kitchen tickets', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'canteen-test-'));
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: '0', CANTEEN_DATA_DIR: directory },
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
    const call = async (route, method = 'GET', data) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/${route}`, {
        method, headers: { 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {})
      });
      const result = await response.json();
      return { status: response.status, result };
    };
    const initial = (await call('state')).result;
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
    const student = await call('demo-students/lookup', 'POST', { studentId: 'stu1024' });
    assert.equal(student.result.name, 'Aarav Sharma');
    assert.equal((await call('demo-students/lookup', 'POST', { studentId: 'UNKNOWN' })).status, 404);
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
    const updated = await call(`menu/${first.id}`, 'PUT', { ...first, price: 55 });
    assert.equal(updated.result.price, 55);
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    const pictured = await call('menu', 'POST', { name: 'Photo test', category: 'Snacks', price: 20, stock: 2, kitchenId: 3, image });
    assert.equal(pictured.result.image, image);
    assert.equal((await call('state')).result.menu.find(i => i.id === pictured.result.id).image, image);
    assert.equal((await call('menu', 'POST', { ...first, image: 'not-an-image' })).status, 400);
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
