'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeHarness() {
  let sequence = 0;
  const context = {
    transactions: [{ id: 'legacy-sale-1', kind: 'sale', total: 1250000, paidAmount: 500000, weight: 0 }],
    expenses: [{ id: 'legacy-expense-1', amount: 80000 }],
    cashEntries: [{ id: 'legacy-cash-1', amount: 25000, direction: 'in' }],
    financeJournals: [],
    stockMovements: [],
    financeAudit: [],
    financeId: () => 'generated-' + (++sequence),
    transactionDirection: () => 'sale',
    paidAmountOf: t => Number(t.paidAmount || 0),
    makeJournal: (sourceId, kind, total, paid, direction) => ({
      id: 'journal-' + sourceId + '-' + kind,
      sourceId: String(sourceId),
      kind,
      operation: 'create',
      currency: 'IRR_TOMAN',
      debit: Number(total),
      credit: Number(total),
      paid: Number(paid),
      direction,
      lines: [{ accountCode: 'TEST', debit: Number(total), credit: Number(total) }]
    })
  };
  const htmlPath = path.resolve(__dirname, '../../app/src/main/assets/index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const start = html.indexOf('function appendAudit(');
  const end = html.indexOf('function updateClock()', start);
  assert.ok(start >= 0 && end > start, 'financial migration functions must be present');
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context, { filename: htmlPath });
  return context;
}

test('legacy financial migration creates journals and is idempotent', () => {
  const app = makeHarness();
  app.migrateLegacyFinance();
  assert.equal(app.financeJournals.length, 3);
  assert.deepEqual(
    Array.from(app.financeJournals, j => j.kind).sort(),
    ['cash_adjustment', 'expense', 'sale']
  );
  assert.equal(app.financeAudit.length, 1);
  assert.equal(app.financeAudit[0].actor, 'local-device');

  const firstJournalIds = Array.from(app.financeJournals, j => j.id).sort();
  app.migrateLegacyFinance();
  assert.equal(app.financeJournals.length, 3, 'second migration must not duplicate journals');
  assert.equal(app.financeAudit.length, 1, 'second migration must not duplicate transaction audit');
  assert.deepEqual(Array.from(app.financeJournals, j => j.id).sort(), firstJournalIds);
});

test('backup v4 contains all financial ledgers and cloud sync metadata while older backups remain accepted', () => {
  const htmlPath = path.resolve(__dirname, '../../app/src/main/assets/index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /backupVersion:4[\s\S]{0,220}financeJournals,stockMovements,financeAudit,cloudRevisions,cloudSnapshots,cloudTombstones/);
  assert.match(html, /financeJournals=Array\.isArray\(d\.financeJournals\)\?d\.financeJournals:\[\]/);
  assert.match(html, /stockMovements=Array\.isArray\(d\.stockMovements\)\?d\.stockMovements:\[\]/);
  assert.match(html, /financeAudit=Array\.isArray\(d\.financeAudit\)\?d\.financeAudit:\[\]/);
  assert.match(html, /migrateLegacyFinance\(\);saveAll\(\)/);
});
