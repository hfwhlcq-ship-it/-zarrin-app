'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.resolve(__dirname, '../../app/src/main/assets/index.html'), 'utf8');
function block(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, 'source block missing: ' + startMarker);
  return html.slice(start, end);
}
const source = [
  block('function paidAmountOf(', '\nfunction isTransactionReceipt'),
  block('function validFinanceDate(', '\nfunction transactionPaymentsInRange'),
  block('function transactionPaymentsInRange(', '\nfunction reportHtmlEscape')
].join('\n');
const context = {};
vm.createContext(context);
vm.runInContext(source + '\nthis.paid=paidAmountOf;this.history=paymentHistoryForReport;this.range=transactionPaymentsInRange;', context);

test('cash calculations reject unsafe or overpaid amounts while preserving legacy settled behavior', () => {
  assert.equal(context.paid({ total: 100 }), 100);
  assert.equal(context.paid({ total: 100, paidAmount: 60 }), 60);
  assert.equal(context.paid({ total: 100, paidAmount: 101 }), 0);
  assert.equal(context.paid({ total: 100, paidAmount: -1 }), 0);
  assert.equal(context.paid({ total: 100, paidAmount: 10.5 }), 0);
  assert.equal(context.paid({ total: Number.MAX_SAFE_INTEGER + 1, paidAmount: 0 }), 0);
});

test('validated payment history is date-filtered and mismatched history cannot inflate cash reports', () => {
  const valid = {
    total: 100, paidAmount: 60, date: '2027-01-01',
    paymentHistory: [
      { amount: 20, date: '2027-01-01' },
      { amount: 40, date: '2027-01-02' }
    ]
  };
  assert.equal(context.range(valid, date => date === '2027-01-02'), 40);
  const malformed = {
    total: 100, paidAmount: 60, date: '2027-01-02',
    paymentHistory: [{ amount: 100, date: '2027-01-02' }]
  };
  assert.equal(context.history(malformed)[0].amount, 60);
  assert.equal(context.range(malformed, date => date === '2027-01-02'), 60);
  const invalidDate = {
    total: 100, paidAmount: 60, date: '2027-01-02',
    paymentHistory: [{ amount: 60, date: '2027-99-99' }]
  };
  assert.equal(context.range(invalidDate, date => date === '2027-01-02'), 60);
});

test('settling a record with malformed legacy history preserves the old paid amount and appends the new payment safely', () => {
  const settlementSource = block('function registerSettlement(', '\nfunction deleteTransaction');
  const transaction = {
    id: 1, kind: 'sale', total: 100, paidAmount: 20, date: '2027-01-01',
    paymentHistory: [{ amount: 200, date: '2027-01-02' }]
  };
  const context = {
    transactions: [transaction], financeJournals: [],
    paidAmountOf: item => {
      const total = Number(item.total), paid = Number(item.paidAmount);
      return Number.isSafeInteger(total) && total >= 0 &&
        (item.paidAmount == null || (Number.isSafeInteger(paid) && paid >= 0 && paid <= total))
        ? (item.paidAmount == null ? total : paid) : 0;
    },
    paymentHistoryForReport: item => {
      const paid = context.paidAmountOf(item);
      const history = Array.isArray(item.paymentHistory) ? item.paymentHistory : [];
      const sum = history.reduce((total, entry) => total + Number(entry.amount || 0), 0);
      return history.length && sum === paid ? history : (paid ? [{ amount: paid, date: item.date }] : []);
    },
    prompt: () => '10', today: () => '2027-01-03', money: value => String(value),
    isTransactionReceipt: () => true, financeId: () => 'journal-1',
    appendAudit() {}, saveAll() {}, refresh() {}, alert() {}
  };
  vm.createContext(context);
  vm.runInContext(settlementSource + '\nthis.settle=registerSettlement;', context);
  context.settle(1);
  assert.equal(transaction.paidAmount, 30);
  assert.equal(transaction.paymentHistory.reduce((sum, payment) => sum + payment.amount, 0), 30);
  assert.equal(transaction.paymentHistory.length, 2);
  assert.equal(transaction.paymentHistory[1].date, '2027-01-03');
  assert.equal(context.financeJournals.length, 1);
});
