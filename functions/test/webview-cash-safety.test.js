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
