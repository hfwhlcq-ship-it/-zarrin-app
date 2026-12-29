'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const finance = require('../finance-domain');

test('parseScaled converts decimal inputs without binary floating point', () => {
  assert.equal(finance.parseScaled('12.345', 1000, 'weight'), 12345);
  assert.equal(finance.parseScaled('18', 1000, 'assay'), 18000);
  assert.throws(() => finance.parseScaled('1.2345', 1000, 'weight'), /too many/);
  assert.throws(() => finance.parseScaled('1e3', 1000, 'weight'), /plain decimal/);
});
test('roundHalfUp rounds exact halves for nonnegative money', () => {
  assert.equal(finance.roundHalfUp(5, 2), 3);
  assert.equal(finance.roundHalfUp(4, 3), 1);
  assert.equal(finance.roundHalfUp(1, 3), 0);
});
test('gold calculation uses integer milligrams and explicit assay scale', () => {
  assert.deepEqual(finance.calculateGold({ weightMg: 1000, pricePerGramToman: 10000000, assayMilli: 18000 }),
    { base: 10000000, wage: 0, profit: 0, tax: 0, total: 10000000 });
});
test('gold calculation rounds wage, profit and tax independently in order', () => {
  assert.deepEqual(finance.calculateGold({
    weightMg: 1000, pricePerGramToman: 10000000, assayMilli: 18000,
    wageBps: 500, profitBps: 700, taxBps: 1000
  }), { base: 10000000, wage: 500000, profit: 735000, tax: 123500, total: 11358500 });
});
test('gold calculation rejects invalid assay and unsafe values', () => {
  assert.throws(() => finance.calculateGold({ weightMg: 1000, pricePerGramToman: 100, assayMilli: 25000 }), /cannot exceed/);
  assert.throws(() => finance.calculateGold({ weightMg: -1, pricePerGramToman: 100, assayMilli: 18000 }), /safe integer/);
});
test('currency calculation uses thousandth-unit quantity', () => {
  assert.equal(finance.calculateCurrency({ quantityMilli: 2500, rateToman: 60000 }), 150000);
});
test('settlement distinguishes paid, unpaid and partial', () => {
  assert.deepEqual(finance.normalizeSettlement(1000, 1000), { total: 1000, paid: 1000, remaining: 0, status: 'paid' });
  assert.deepEqual(finance.normalizeSettlement(1000, 0), { total: 1000, paid: 0, remaining: 1000, status: 'unpaid' });
  assert.deepEqual(finance.normalizeSettlement(1000, 250), { total: 1000, paid: 250, remaining: 750, status: 'partial' });
  assert.throws(() => finance.normalizeSettlement(1000, 1001), /cannot exceed/);
});
test('sale journal balances cash, receivable and revenue', () => {
  const journal = finance.buildTransactionJournal({ id: 's1', kind: 'sale', total: 1000, paidAmount: 400 });
  assert.deepEqual(journal.lines, [
    { accountCode: 'CASH', debit: 400, credit: 0 },
    { accountCode: 'ACCOUNTS_RECEIVABLE', debit: 600, credit: 0 },
    { accountCode: 'GOLD_SALES', debit: 0, credit: 1000 }
  ]);
  assert.deepEqual(finance.assertBalancedJournal(journal), { debit: 1000, credit: 1000, balanced: true });
});
test('purchase journal balances inventory, cash and payable', () => {
  assert.deepEqual(finance.buildTransactionJournal({ id: 'b1', kind: 'buy', total: 2000, paidAmount: 500 }).lines, [
    { accountCode: 'GOLD_INVENTORY', debit: 2000, credit: 0 },
    { accountCode: 'CASH', debit: 0, credit: 500 },
    { accountCode: 'ACCOUNTS_PAYABLE', debit: 0, credit: 1500 }
  ]);
});
test('expense journal requires fully paid amount', () => {
  assert.throws(() => finance.buildTransactionJournal({ id: 'e1', kind: 'expense', total: 300, paidAmount: 200 }), /fully paid/);
  assert.deepEqual(finance.buildTransactionJournal({ id: 'e2', kind: 'expense', total: 300 }).lines, [
    { accountCode: 'OPERATING_EXPENSE', debit: 300, credit: 0 },
    { accountCode: 'CASH', debit: 0, credit: 300 }
  ]);
});
test('journal validation rejects imbalance and two-sided lines', () => {
  assert.throws(() => finance.assertBalancedJournal({ lines: [
    { accountCode: 'CASH', debit: 100, credit: 0 }, { accountCode: 'SALES', debit: 0, credit: 90 }
  ] }), /equal/);
  assert.throws(() => finance.assertBalancedJournal({ lines: [
    { accountCode: 'CASH', debit: 100, credit: 10 }, { accountCode: 'SALES', debit: 0, credit: 90 }
  ] }), /exactly one/);
});
test('reversal journal swaps debit and credit and remains balanced', () => {
  const original = finance.buildTransactionJournal({ id: 's2', kind: 'sale', total: 1000, paidAmount: 400 });
  const reversed = finance.createReversalJournal(original, 'rev-s2');
  assert.equal(reversed.reversalOf, 's2');
  assert.deepEqual(finance.assertBalancedJournal(reversed), { debit: 1000, credit: 1000, balanced: true });
  assert.deepEqual(reversed.lines[0], { accountCode: 'CASH', debit: 0, credit: 400 });
});

test('direct gold purchase is accepted and balances inventory against cash and payable', () => {
  const journal = finance.buildTransactionJournal({ id: 'b2', kind: 'buy', total: 2500, paidAmount: 1000 });
  assert.deepEqual(finance.assertBalancedJournal(journal), { debit: 2500, credit: 2500, balanced: true });
  assert.deepEqual(journal.lines, [
    { accountCode: 'GOLD_INVENTORY', debit: 2500, credit: 0 },
    { accountCode: 'CASH', debit: 0, credit: 1000 },
    { accountCode: 'ACCOUNTS_PAYABLE', debit: 0, credit: 1500 }
  ]);
});
test('currency sale and purchase use currency-specific ledger accounts', () => {
  const sale = finance.buildTransactionJournal({ id: 'fx-s', kind: 'currency', direction: 'sale', total: 900, paidAmount: 400 });
  const buy = finance.buildTransactionJournal({ id: 'fx-b', kind: 'currency', direction: 'buy', total: 900, paidAmount: 400 });
  assert.equal(sale.lines.at(-1).accountCode, 'CURRENCY_SALES');
  assert.equal(buy.lines[0].accountCode, 'CURRENCY_INVENTORY');
  assert.deepEqual(finance.assertBalancedJournal(sale), { debit: 900, credit: 900, balanced: true });
  assert.deepEqual(finance.assertBalancedJournal(buy), { debit: 900, credit: 900, balanced: true });
});
test('journal builder rejects unsupported direction and unsafe amounts', () => {
  assert.throws(() => finance.buildTransactionJournal({ kind: 'molten', direction: 'transfer', total: 100, paidAmount: 100 }), /direction/);
  assert.throws(() => finance.buildTransactionJournal({ kind: 'sale', total: Number.MAX_SAFE_INTEGER + 1 }), /safe integer/);
});
test('reversal does not mutate original journal lines', () => {
  const original = finance.buildTransactionJournal({ id: 'immutable', kind: 'sale', total: 1234, paidAmount: 234 });
  const snapshot = structuredClone(original);
  finance.createReversalJournal(original, 'rev-immutable');
  assert.deepEqual(original, snapshot);
});

test('reconciliation fixture balances sale, two partial settlements, purchase and expense', () => {
  const sale = finance.buildTransactionJournal({ id: 'fixture-sale', kind: 'sale', total: 10000000, paidAmount: 4000000 });
  const settleA = { id: 'settle-a', lines: [
    { accountCode: 'CASH', debit: 2000000, credit: 0 },
    { accountCode: 'ACCOUNTS_RECEIVABLE', debit: 0, credit: 2000000 }
  ] };
  const settleB = { id: 'settle-b', lines: [
    { accountCode: 'CASH', debit: 4000000, credit: 0 },
    { accountCode: 'ACCOUNTS_RECEIVABLE', debit: 0, credit: 4000000 }
  ] };
  const purchase = finance.buildTransactionJournal({ id: 'fixture-buy', kind: 'buy', total: 20000000, paidAmount: 5000000 });
  const expense = finance.buildTransactionJournal({ id: 'fixture-expense', kind: 'expense', total: 500000, paidAmount: 500000 });
  const journals = [sale, settleA, settleB, purchase, expense];
  journals.forEach(journal => finance.assertBalancedJournal(journal));
  const balances = {};
  for (const journal of journals) for (const line of journal.lines) {
    balances[line.accountCode] = (balances[line.accountCode] || 0) + line.debit - line.credit;
  }
  assert.equal(balances.CASH, 4500000);
  assert.equal(balances.ACCOUNTS_RECEIVABLE || 0, 0);
  assert.equal(balances.ACCOUNTS_PAYABLE, -15000000);
  assert.equal(balances.GOLD_INVENTORY, 20000000);
  assert.equal(balances.GOLD_SALES, -10000000);
  assert.equal(balances.OPERATING_EXPENSE, 500000);
  const grossDebit = journals.reduce((sum, journal) => sum + finance.assertBalancedJournal(journal).debit, 0);
  const grossCredit = journals.reduce((sum, journal) => sum + finance.assertBalancedJournal(journal).credit, 0);
  assert.equal(grossDebit, grossCredit);
});

test('reversing a posted transaction and its settlements clears their ledger impact', () => {
  const sale = finance.buildTransactionJournal({ id: 'fixture-sale-reverse', kind: 'sale', total: 1000000, paidAmount: 250000 });
  const settlement = { id: 'fixture-settlement', lines: [
    { accountCode: 'CASH', debit: 750000, credit: 0 },
    { accountCode: 'ACCOUNTS_RECEIVABLE', debit: 0, credit: 750000 }
  ] };
  const originals = [
    { id: 'sale-post', lines: sale.lines },
    settlement
  ];
  const reversals = originals.map((journal, index) => finance.createReversalJournal(journal, 'fixture-reversal-' + index));
  const balances = {};
  for (const journal of [...originals, ...reversals]) for (const line of journal.lines) {
    balances[line.accountCode] = (balances[line.accountCode] || 0) + line.debit - line.credit;
  }
  assert.deepEqual(balances, { CASH: 0, ACCOUNTS_RECEIVABLE: 0, GOLD_SALES: 0 });
});
