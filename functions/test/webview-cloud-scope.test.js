'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.resolve(__dirname, '../../app/src/main/assets/index.html'), 'utf8');
const start = html.indexOf('function hasLocalFinancialData()');
const end = html.indexOf('\nfunction saveCloudShopId()', start);
assert.ok(start >= 0 && end > start, 'shop scope guard must exist');
const scopeSource = html.slice(start, end);

function makeContext({ bound = 'shop-a', records = [{}], confirmResult = true } = {}) {
  const stored = new Map();
  const context = {
    transactions: records, cashEntries: [], expenses: [], financeJournals: [],
    stockMovements: [], financeAudit: [], invoiceCounter: records.length,
    cloudDataShopId: bound, cloudRevisions: { old: 1 }, cloudSnapshots: { old: '{}' },
    cloudTombstones: { old: { targetRecordId: 'old' } }, settings: { shopName: 'Old Shop' },
    confirm: () => confirmResult, saveAll() { this.saved = true; }, loadSettings() {},
    localStorage: {
      setItem(key, value) { stored.set(key, String(value)); },
      removeItem(key) { stored.delete(key); },
      getItem(key) { return stored.get(key) || null; }
    },
    stored
  };
  vm.createContext(context);
  vm.runInContext(scopeSource + '\nthis.ensure=ensureCloudShopScope;', context);
  return context;
}

test('shop scope guard blocks switching tenants while local financial data exists', () => {
  const context = makeContext({ bound: 'shop-a', records: [{ id: 1 }] });
  assert.throws(() => context.ensure('shop-b'), /اطلاعات محلی این دستگاه به فروشگاه دیگری متصل است/);
  assert.equal(context.cloudDataShopId, 'shop-a');
  assert.equal(context.cloudRevisions.old, 1);
});

test('shop scope guard safely resets shop metadata when the local ledger is empty', () => {
  const context = makeContext({ bound: 'shop-a', records: [] });
  context.invoiceCounter = 0;
  assert.equal(context.ensure('shop-b'), true);
  assert.equal(context.cloudDataShopId, 'shop-b');
  assert.deepEqual(Object.keys(context.cloudRevisions), []);
  assert.deepEqual(Object.keys(context.cloudSnapshots), []);
  assert.deepEqual(Object.keys(context.cloudTombstones), []);
  assert.equal(context.settings.shopName, undefined);
  assert.equal(context.stored.get('zarrinBoundShopId'), 'shop-b');
});

test('first shop binding requires confirmation when pre-cloud local records exist', () => {
  const declined = makeContext({ bound: '', records: [{ id: 1 }], confirmResult: false });
  assert.equal(declined.ensure('shop-a'), false);
  assert.equal(declined.cloudDataShopId, '');
  const accepted = makeContext({ bound: '', records: [{ id: 1 }], confirmResult: true });
  assert.equal(accepted.ensure('shop-a'), true);
  assert.equal(accepted.cloudDataShopId, 'shop-a');
});
