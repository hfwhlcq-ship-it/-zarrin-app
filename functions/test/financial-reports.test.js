'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const reports = require('../../app/src/main/assets/financial-reports.js');

test('strictly validates ISO calendar dates, including leap days', () => {
  assert.equal(reports.parseIsoDate('2024-02-29'), Date.UTC(2024, 1, 29));
  assert.equal(reports.parseIsoDate('2025-02-29'), null);
  assert.equal(reports.parseIsoDate('2025-13-01'), null);
  assert.equal(reports.parseIsoDate('2025-1-01'), null);
  assert.equal(reports.parseIsoDate(null), null);
});

test('separates receivables and payables and calculates remaining balances', () => {
  const result = reports.calculateAging([
    { kind: 'sale', total: 100000, paidAmount: 25000, date: '2025-01-01', name: 'Ali', phone: '0912' },
    { kind: 'buy', total: 80000, paidAmount: 30000, date: '2025-01-15', name: 'Supplier' },
    { kind: 'molten', direction: 'sale', total: 50000, paidAmount: 0, date: '2025-02-01', name: 'Ali', phone: '0912' },
    { kind: 'currency', direction: 'buy', total: 20000, paidAmount: 5000, date: '2025-02-10', name: 'FX' }
  ], '2025-03-01');
  assert.equal(result.receivables.total, 125000);
  assert.equal(result.receivables.invoiceCount, 2);
  assert.equal(result.payables.total, 65000);
  assert.equal(result.payables.invoiceCount, 2);
  assert.equal(result.receivables.parties.length, 1);
  assert.equal(result.receivables.parties[0].total, 125000);
  assert.equal(result.receivables.buckets['0-30'], 50000);
  assert.equal(result.receivables.buckets['31-60'], 75000);
  assert.equal(result.receivables.buckets['90+'], 0);
});

test('keeps paid legacy records out of aging and rejects invalid payments', () => {
  const result = reports.calculateAging([
    { kind: 'sale', total: 500, date: '2025-01-01' },
    { kind: 'sale', total: 500, paidAmount: 500, date: '2025-01-01' },
    { kind: 'sale', total: 500, paidAmount: -1, date: '2025-01-01' },
    { kind: 'sale', total: 500, paidAmount: 501, date: '2025-01-01' },
    { kind: 'sale', total: 500, paidAmount: 1.5, date: '2025-01-01' }
  ], '2025-01-31');
  assert.equal(result.receivables.total, 0);
  assert.equal(result.invalidPaymentCount, 3);
});

test('reports undated and future balances separately', () => {
  const result = reports.calculateAging([
    { kind: 'sale', total: 100, paidAmount: 0, date: 'bad-date', name: 'A' },
    { kind: 'sale', total: 200, paidAmount: 0, date: '2025-02-02', name: 'B' }
  ], '2025-02-01');
  assert.equal(result.receivables.buckets.undated, 100);
  assert.equal(result.receivables.buckets.future, 200);
  assert.equal(result.invalidDateCount, 1);
});

test('rejects invalid report dates and ignores unsupported record kinds', () => {
  assert.throws(() => reports.calculateAging([], '2025-02-30'), TypeError);
  const result = reports.calculateAging([
    { kind: 'expense', total: 999, paidAmount: 0, date: '2025-01-01' },
    { kind: 'sale', total: 0, paidAmount: 0, date: '2025-01-01' },
    { kind: 'sale', total: Number.MAX_SAFE_INTEGER + 1, paidAmount: 0, date: '2025-01-01' }
  ], '2025-02-01');
  assert.equal(result.receivables.total, 0);
  assert.equal(result.payables.total, 0);
});

test('does not overflow integer-toman totals', () => {
  const result = reports.calculateAging([
    { kind: 'sale', total: Number.MAX_SAFE_INTEGER - 10, paidAmount: 0, date: '2025-01-01', name: 'A' },
    { kind: 'sale', total: 100, paidAmount: 0, date: '2025-01-01', name: 'B' }
  ], '2025-02-01');
  assert.equal(result.receivables.total, Number.MAX_SAFE_INTEGER - 10);
  assert.equal(result.invalidAmountCount, 1);
});
