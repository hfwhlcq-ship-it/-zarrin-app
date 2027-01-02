'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const htmlPath = path.resolve(__dirname, '../../app/src/main/assets/index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

function extract(name) {
  const start = html.indexOf('function ' + name + '()');
  assert.ok(start >= 0, name + ' must exist');
  const end = html.indexOf('\n', start);
  return html.slice(start, end < 0 ? html.length : end);
}

function restore(payload) {
  const elements = {
    backupFile: { files: [{ name: 'backup.json' }] },
    marketGold: { value: '' }, marketDollar: { value: '' },
    marketCoin: { value: '' }, marketMolten: { value: '' }
  };
  const alerts = [];
  const writes = [];
  let migrated = 0;
  let refreshed = 0;
  class Reader {
    readAsText() { this.result = JSON.stringify(payload); this.onload(); }
  }
  const context = {
    transactions: [{ id: 'existing' }], cashEntries: [], expenses: [],
    financeJournals: [], stockMovements: [], financeAudit: [],
    cloudRevisions: {}, cloudSnapshots: {}, cloudTombstones: {}, cloudShopId: '', cloudDataShopId: '',
    settings: {}, invoiceCounter: 0,
    $: id => elements[id], FileReader: Reader, confirm: () => true,
    alert: message => alerts.push(message),
    migrateLegacyFinance: () => { migrated++; },
    saveAll: () => writes.push('saveAll'),
    loadSettings: () => {}, refresh: () => { refreshed++; },
    localStorage: { setItem: (key, value) => writes.push([key, value]) }
  };
  vm.createContext(context);
  vm.runInContext(extract('importData'), context);
  context.importData();
  return { context, elements, alerts, writes, migrated, refreshed };
}

test('backup v4 export includes every financial ledger and cloud sync metadata', () => {
  const anchor = { href: '', download: '', click() {} };
  class FakeBlob { constructor(parts) { this.text = parts.join(''); } }
  const context = {
    transactions: [{ id: 'sale' }], cashEntries: [{ id: 'cash' }],
    expenses: [{ id: 'expense' }], financeJournals: [{ id: 'journal' }],
    stockMovements: [{ id: 'stock' }], financeAudit: [{ id: 'audit' }],
    cloudRevisions: { 'tx-1': 2 }, cloudSnapshots: { 'tx-1': '{"total":1}' },
    cloudTombstones: { 'tx-2': { targetRecordId: 'tx-2', targetType: 'transaction', deletedAt: '2026-12-30T00:00:00Z', before: { id: 2 } } },
    cloudShopId: 'shop-1', cloudDataShopId: 'shop-1', settings: {}, invoiceCounter: 4, today: () => '1405-10-09',
    $: () => ({ value: '' }), Blob: FakeBlob,
    URL: { createObjectURL: blob => { context.backup = JSON.parse(blob.text); return 'blob:test'; }, revokeObjectURL() {} },
    document: { createElement: () => anchor }, setTimeout() {}
  };
  vm.createContext(context);
  vm.runInContext(extract('exportData'), context);
  context.exportData();
  assert.equal(context.backup.backupVersion, 4);
  for (const key of ['transactions', 'cashEntries', 'expenses', 'financeJournals', 'stockMovements', 'financeAudit']) {
    assert.equal(context.backup[key].length, 1, key + ' should be exported');
  }
  assert.equal(context.backup.cloudRevisions['tx-1'], 2);
  assert.ok(context.backup.cloudSnapshots['tx-1']);
  assert.ok(context.backup.cloudTombstones['tx-2']);
  assert.equal(context.backup.cloudShopId, 'shop-1');
  assert.equal(context.backup.boundShopId, 'shop-1');
});

test('backup v4 restore preserves journals, stock, audit, cloud sync metadata and shop settings', () => {
  const result = restore({
    backupVersion: 4,
    transactions: [{ id: 'sale-1', kind: 'sale', invoice: 'INV-9' }],
    cashEntries: [{ id: 'cash-1' }], expenses: [{ id: 'expense-1' }],
    financeJournals: [{ id: 'journal-1' }], stockMovements: [{ id: 'stock-1' }],
    financeAudit: [{ id: 'audit-1' }],
    cloudRevisions: { 'tx-sale-1': 3 }, cloudSnapshots: { 'tx-sale-1': '{"total":9}' },
    cloudTombstones: { 'tx-old': { targetRecordId: 'tx-old', targetType: 'transaction', deletedAt: '2026-12-30T00:00:00Z', before: { id: 'old' } } },
    cloudShopId: 'shop-1', boundShopId: 'shop-1', settings: { shopName: 'زرین' },
    invoiceCounter: 8, market: { gold: '9000000', dollar: '80000', coin: '70000000', molten: '8800000' }
  });
  assert.equal(result.context.financeJournals[0].id, 'journal-1');
  assert.equal(result.context.stockMovements[0].id, 'stock-1');
  assert.equal(result.context.financeAudit[0].id, 'audit-1');
  assert.equal(result.context.cloudRevisions['tx-sale-1'], 3);
  assert.ok(result.context.cloudSnapshots['tx-sale-1']);
  assert.ok(result.context.cloudTombstones['tx-old']);
  assert.equal(result.context.cloudShopId, 'shop-1');
  assert.equal(result.context.cloudDataShopId, 'shop-1');
  assert.equal(result.context.settings.shopName, 'زرین');
  assert.equal(result.context.invoiceCounter, 9);
  assert.equal(result.elements.marketGold.value, '9000000');
  assert.equal(result.migrated, 1);
  assert.equal(result.refreshed, 1);
  assert.ok(result.alerts.includes('بازیابی انجام شد'));
});

test('older backup is accepted and invalid backup leaves current data untouched', () => {
  const legacy = restore({
    backupVersion: 1, transactions: [{ id: 'old-sale', kind: 'sale' }],
    cashEntries: [], expenses: [], settings: { shopName: 'Legacy' }
  });
  assert.equal(legacy.context.settings.shopName, 'Legacy');
  assert.equal(legacy.context.financeJournals.length, 0);
  assert.equal(legacy.migrated, 1);
  assert.ok(legacy.alerts.includes('بازیابی انجام شد'));

  const invalid = restore({ backupVersion: 4, transactions: 'bad', cashEntries: [], expenses: [] });
  assert.equal(invalid.context.transactions[0].id, 'existing');
  assert.equal(invalid.writes.length, 0);
  assert.equal(invalid.migrated, 0);
  assert.ok(invalid.alerts.some(message => message.includes('معتبر نیست')));

  const mismatchedTenant = restore({
    backupVersion: 4, transactions: [{ id: 'foreign-shop-record', kind: 'sale' }],
    cashEntries: [], expenses: [], cloudShopId: 'shop-a', boundShopId: 'shop-b'
  });
  assert.equal(mismatchedTenant.context.transactions[0].id, 'existing',
    'a backup with conflicting tenant IDs must not partially replace current records');
  assert.equal(mismatchedTenant.context.cloudShopId, '');
  assert.equal(mismatchedTenant.context.cloudDataShopId, '');
  assert.equal(mismatchedTenant.writes.length, 0);
});
