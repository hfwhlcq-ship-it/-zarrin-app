'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Android exposes authenticated device-gated Firebase callables', () => {
  const java = read('app/src/main/java/com/zarrin/app/MainActivity.java');
  const gradle = read('app/build.gradle');
  assert.ok(gradle.includes('com.google.firebase:firebase-functions'));
  assert.ok(java.includes('FirebaseFunctions.getInstance()'));
  assert.ok(java.includes('"createShop"') && java.includes('"updateShop"') && java.includes('"createInvite"'));
  assert.ok(java.includes('"loadShopAudit"') && java.includes('loadShopRecords'));
  assert.ok(java.includes('device_slot_'));
  assert.ok(java.includes('"saveFinancialRecord".equals(name) || "loadShopRecords".equals(name) || "loadShopAudit".equals(name)'));
  assert.ok(java.includes('firebaseAuth.getCurrentUser() == null'));
  const backend = read('functions/index.js');
  assert.ok(backend.includes('exports.loadShopAudit = onCall'));
  assert.ok(backend.includes('deviceSnap.data().deviceKey !== deviceKey'));
});
test('WebView has an explicit shop onboarding, invitation and cloud sync path', () => {
  const html = read('app/src/main/assets/index.html');
  assert.match(html, /function createCloudShop\(\)/);
  assert.match(html, /function createCloudInvite\(\)/);
  assert.match(html, /function acceptCloudInvite\(\)/);
  assert.match(html, /function syncCloudRecords\(\)/);
  assert.match(html, /ensureCloudShopScope\(cloudShopId\)/);
  assert.match(html, /records\.update':true/);
  assert.match(html, /accounting\.post':true/);
  assert.match(html, /audit\.read':true/);
  assert.match(html, /showCloudAudit/);
  assert.match(html, /loadNativeRecords\(cloudShopId\)/);
  assert.match(html, /expectedRevision:known/);
  assert.match(html, /تعارض نیازمند بررسی/);
  assert.match(html, /delete data\.attachments/);
  assert.match(html, /delete data\.receipt/);
});

test('trusted backend accepts validated shared financial record types', () => {
  const backend = read('functions/index.js');
  assert.match(backend, /new Set\(\['transaction', 'expense', 'cash_entry', 'tombstone', 'journal', 'stock_movement', 'settlement', 'account'\]\)/);
  assert.match(backend, /if \(type === 'transaction'\)/);
  assert.match(backend, /type === 'expense'/);
  assert.match(backend, /type === 'cash_entry'/);
  assert.match(backend, /expectedRevision !== before\.revision/);
  assert.match(backend, /actorEmail: cleanText\(actorEmail, 254\)/);
  assert.match(backend, /exports\.__test = \{[^}]*validateFinancialPayload/s);
});

test('Firestore keeps shared financial record access behind active membership permissions', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /match \/records\/\{recordId\} \{\s*allow read, create, update, delete: if false;/);
  assert.match(rules, /match \/operationReceipts\/\{operationId\} \{\s*allow read, create, update, delete: if false;/);
  assert.match(rules, /match \/auditLogs\/\{auditId\} \{\s*allow read, create, update, delete: if false;/);
  assert.match(rules, /match \/deviceSlots\/\{slotId\} \{\s*\/\/ Device credentials are never readable by clients/);
  assert.match(rules, /match \/marketInsightBuckets\/\{bucketId\} \{\s*allow read, write: if false;/);
});

test('financial payload validator accepts the shared record contracts and rejects malformed values', () => {
  const backend = read('functions/index.js');
  const start = backend.indexOf('const FINANCIAL_RECORD_TYPES');
  const end = backend.indexOf('\n\nfunction marketBucketId', start);
  assert.ok(start >= 0 && end > start, 'financial validator must be present');
  const context = {
    exports: {},
    cleanText: (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '',
    fail: (code, message) => { throw new Error(code + ': ' + message); }
  };
  require('node:vm').runInNewContext(
    backend.slice(start, end) + '\nthis.validateFinancialPayload = validateFinancialPayload;',
    context
  );
  const validate = context.validateFinancialPayload;
  assert.equal(validate('transaction', { id: 1, kind: 'sale', date: '2026-12-30', total: 120000, paidAmount: 50000 }).total, 120000);
  assert.equal(validate('expense', { id: 2, category: 'اجاره', amount: 80000, date: '2026-12-30' }).amount, 80000);
  assert.equal(validate('cash_entry', { id: 3, direction: 'in', amount: 20000, date: '2026-12-30' }).amount, 20000);
  assert.equal(validate('tombstone', { targetRecordId: 'tx-1', targetType: 'transaction', deletedAt: '2026-12-30T00:00:00Z', before: { id: 1, kind: 'sale', date: '2026-12-30', total: 120000 } }).targetRecordId, 'tx-1');
  assert.equal(validate('journal', { id: 'jr-1', currency: 'IRR_TOMAN', debit: 100, credit: 100, lines: [
    { accountCode: 'CASH', debit: 100, credit: 0 },
    { accountCode: 'SALES', debit: 0, credit: 100 }
  ] }).id, 'jr-1');
  assert.throws(() => validate('transaction', { id: 1, kind: 'sale', date: '2026-12-30', total: '120000' }), /invalid-argument/);
  assert.throws(() => validate('cash_entry', { id: 3, direction: 'sideways', amount: 20, date: '2026-12-30' }), /invalid-argument/);
});

test('manual cloud sync creates new records and updates with the expected revision', async () => {
  const html = read('app/src/main/assets/index.html');
  const start = html.indexOf('async function syncCloudRecords(){');
  const end = html.indexOf('\nfunction setDates()', start);
  assert.ok(start >= 0 && end > start, 'cloud sync function must be present');
  const source = html.slice(start, end);
  async function run(remote, local, revisions, snapshots) {
    const calls = [];
    const context = {
      zarrinAuthState: { status: 'signed_in' }, cloudShopId: 'shop-1',
      transactions: local, expenses: [], cashEntries: [], financeJournals: [], stockMovements: [],
      cloudRevisions: { ...revisions }, cloudSnapshots: { ...snapshots }, cloudTombstones: {},
      window: { crypto: null }, Math, Date, JSON, Map, Array, Number, String,
      cloudRecordId: (type, item) => ({ transaction: 'tx-', expense: 'expense-', cash_entry: 'cash-', journal: 'journal-', stock_movement: 'stock-' }[type]) + String(item.id),
      cloudPayload: (type, item) => { const data = JSON.parse(JSON.stringify(item)); delete data.attachments; delete data.receipt; return data; },
      loadNativeRecords: async () => remote,
      callRegisterCurrentDevice: async () => ({ alreadyRegistered: true }),
      ensureCloudShopScope: () => true,
      callNativeFunction: async (name, payload) => { calls.push({ name, payload }); return { revision: (payload.expectedRevision || 0) + 1 }; },
      setCloudStatus: message => { context.cloudStatus = message; }, localStorage: { setItem: () => {} }, saveAll: () => {}, refresh: () => {}, alert: () => {}
    };
    require('node:vm').runInNewContext(source + '\nthis.runSync = syncCloudRecords;', context);
    await context.runSync();
    return { calls, context };
  }
  const fresh = { id: 1, kind: 'sale', date: '2026-12-30', total: 100, paidAmount: 50 };
  const created = await run([], [fresh], {}, {});
  assert.equal(created.calls.length, 1);
  assert.equal(created.calls[0].payload.expectedRevision, 0);

  const old = { ...fresh, total: 90 };
  const changed = { ...fresh, total: 110 };
  const updated = await run([{ id: 'tx-1', type: 'transaction', revision: 2, data: old }], [changed],
    { 'tx-1': 2 }, { 'tx-1': JSON.stringify(old) });
  assert.equal(updated.calls.length, 1);
  assert.equal(updated.calls[0].payload.expectedRevision, 2);

  const committedButResponseLost = await run([{ id: 'tx-1', type: 'transaction', revision: 3, data: changed }], [changed],
    { 'tx-1': 2 }, { 'tx-1': JSON.stringify(old) });
  assert.equal(committedButResponseLost.calls.length, 0, 'matching local and remote data means the previous write already committed');
  assert.equal(committedButResponseLost.context.cloudRevisions['tx-1'], 3);
  assert.equal(committedButResponseLost.context.cloudSnapshots['tx-1'], JSON.stringify(changed));
  assert.match(committedButResponseLost.context.cloudStatus || '', /تعارض نیازمند بررسی: 0/);

  const conflicted = await run([{ id: 'tx-1', type: 'transaction', revision: 3, data: old }], [changed],
    { 'tx-1': 2 }, { 'tx-1': JSON.stringify(old) });
  assert.equal(conflicted.calls.length, 0);
  assert.match(conflicted.context.cloudStatus || '', /تعارض نیازمند بررسی: 1/);

  const noBaseline = await run([{ id: 'tx-1', type: 'transaction', revision: 2, data: old }], [changed], {}, {});
  assert.equal(noBaseline.calls.length, 0, 'untracked local data must not be overwritten');
  assert.match(noBaseline.context.cloudStatus || '', /تعارض نیازمند بررسی: 1/);
});

test('cloud tombstones prevent deleted transactions from reappearing on another device', async () => {
  const html = read('app/src/main/assets/index.html');
  const start = html.indexOf('async function syncCloudRecords(){');
  const end = html.indexOf('\nfunction setDates()', start);
  const source = html.slice(start, end);
  const before = { id: 1, kind: 'sale', date: '2026-12-30', total: 100 };
  const tombstone = { targetRecordId: 'tx-1', targetType: 'transaction', deletedAt: '2026-12-30T00:00:00Z', before };
  const calls = [];
  const context = {
    zarrinAuthState: { status: 'signed_in' }, cloudShopId: 'shop-1',
    transactions: [before], expenses: [], cashEntries: [], financeJournals: [], stockMovements: [],
    cloudRevisions: { 'tx-1': 1 }, cloudSnapshots: { 'tx-1': JSON.stringify(before) }, cloudTombstones: {},
    window: { crypto: null }, Math, Date, JSON, Map, Array, Number, String,
    cloudRecordId: (type, item) => ({ transaction: 'tx-', expense: 'expense-', cash_entry: 'cash-', journal: 'journal-', stock_movement: 'stock-' }[type]) + String(item.id),
    cloudPayload: (type, item) => { const data = JSON.parse(JSON.stringify(item)); delete data.attachments; delete data.receipt; return data; },
    loadNativeRecords: async () => [
      { id: 'tx-1', type: 'transaction', revision: 1, data: before },
      { id: 'deleted-tx-1', type: 'tombstone', revision: 1, data: tombstone }
    ],
    callRegisterCurrentDevice: async () => ({ alreadyRegistered: true }),
      ensureCloudShopScope: () => true,
    callNativeFunction: async (name, payload) => { calls.push({ name, payload }); return { revision: 1 }; },
    setCloudStatus: () => {}, localStorage: { setItem: () => {} }, saveAll: () => {}, refresh: () => {}, alert: () => {}
  };
  require('node:vm').runInNewContext(source + '\nthis.runSync = syncCloudRecords;', context);
  await context.runSync();
  assert.equal(context.transactions.length, 0);
  assert.equal(calls.length, 0, 'an already-synced tombstone must not be written again');
});

test('local offline deletion is uploaded as a tombstone without resurrecting the record', async () => {
  const html = read('app/src/main/assets/index.html');
  const start = html.indexOf('async function syncCloudRecords(){');
  const end = html.indexOf('\nfunction setDates()', start);
  const source = html.slice(start, end);
  const before = { id: 7, kind: 'sale', date: '2026-12-30', total: 700 };
  const tombstone = { targetRecordId: 'tx-7', targetType: 'transaction', deletedAt: '2026-12-30T00:00:00Z', before };
  const calls = [];
  const context = {
    zarrinAuthState: { status: 'signed_in' }, cloudShopId: 'shop-1',
    transactions: [], expenses: [], cashEntries: [], financeJournals: [], stockMovements: [],
    cloudRevisions: { 'tx-7': 1 }, cloudSnapshots: { 'tx-7': JSON.stringify(before) }, cloudTombstones: { 'tx-7': tombstone },
    window: { crypto: null }, Math, Date, JSON, Map, Array, Number, String,
    cloudRecordId: (type, item) => ({ transaction: 'tx-', expense: 'expense-', cash_entry: 'cash-', journal: 'journal-', stock_movement: 'stock-' }[type]) + String(item.id),
    cloudPayload: (type, item) => { const data = JSON.parse(JSON.stringify(item)); delete data.attachments; delete data.receipt; return data; },
    loadNativeRecords: async () => [{ id: 'tx-7', type: 'transaction', revision: 1, data: before }],
    callRegisterCurrentDevice: async () => ({ alreadyRegistered: true }),
      ensureCloudShopScope: () => true,
    callNativeFunction: async (name, payload) => { calls.push({ name, payload }); return { revision: 1 }; },
    setCloudStatus: () => {}, localStorage: { setItem: () => {} }, saveAll: () => {}, refresh: () => {}, alert: () => {}
  };
  require('node:vm').runInNewContext(source + '\nthis.runSync = syncCloudRecords;', context);
  await context.runSync();
  assert.equal(context.transactions.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.recordType, 'tombstone');
  assert.equal(calls[0].payload.payload.targetRecordId, 'tx-7');
});

test('server audit records retain the authenticated email identity', () => {
  const backend = read('functions/index.js');
  const start = backend.indexOf('function auditData(');
  const end = backend.indexOf('\n\nexports.createShop', start);
  assert.ok(start >= 0 && end > start, 'auditData must exist');
  const context = {
    cleanText: (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '',
    FieldValue: { serverTimestamp: () => 'server-time' },
    crypto: { randomUUID: () => 'operation-123' }
  };
  require('node:vm').runInNewContext(
    backend.slice(start, end) + '\nthis.auditData = auditData;',
    context
  );
  const event = context.auditData({
    shopId: 'shop-1', actorUid: 'uid-1', actorEmail: 'owner@example.com',
    entityId: 'record-1', operation: 'update', before: { revision: 1 },
    after: { revision: 2 }, operationId: 'op-12345678'
  });
  assert.equal(event.actorUid, 'uid-1');
  assert.equal(event.actorEmail, 'owner@example.com');
  assert.equal(event.operation, 'update');
  assert.equal(event.revision, 2);
});
