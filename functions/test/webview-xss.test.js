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

test('untrusted financial text is escaped in every WebView list and invoice rendering path', () => {
  const malicious = '<img src=x onerror=alert(1)>';
  const helpers = block('function htmlEscape(', '\nfunction safeReceiptData');
  const receiptHelper = block('function safeReceiptData(', '\nfunction reportHtmlEscape');
  const functions = [
    block('function transactionHTML(', '\nfunction editTransaction'),
    block('function showExpenses(', '\nfunction globalSearch'),
    block('function showCustomers(', '\nfunction showInventory'),
    block('function showInventory(', '\nfunction showCash'),
    block('function showCash(', '\nfunction transactionPaymentsInRange'),
    block('function printInvoice(', '\nfunction showCustomers')
  ].join('\n');
  const nodes = {};
  const $ = id => nodes[id] || (nodes[id] = { value: '', innerHTML: '', textContent: '' });
  let printed = '';
  const transaction = {
    id: 1, kind: 'sale', invoice: malicious, name: malicious, phone: malicious,
    type: malicious, date: '2027-01-02', time: malicious, total: 100, paidAmount: 0,
    assayNo: malicious, lab: malicious, note: malicious, attachments: [{ name: malicious }]
  };
  const expense = {
    id: 2, category: malicious, amount: 25, date: '2027-01-02', time: malicious,
    payer: malicious, method: malicious, note: malicious,
    receipt: [{ data: 'javascript:alert(1)' }]
  };
  const context = {
    transactions: [transaction], expenses: [expense],
    cashEntries: [{ id: 3, direction: 'in', amount: 10, date: malicious, time: malicious, note: malicious }],
    stockMovements: [{ kind: 'currency', currencyType: malicious, quantityMilli: 1000 }, { kind: 'currency', currencyType: 'USD', quantityMilli: 2000 }],
    settings: { shopName: malicious }, today: () => '2027-01-02',
    money: value => String(Number(value) || 0),
    paidAmountOf: item => item.paidAmount == null ? Number(item.total) || 0 : Number(item.paidAmount) || 0,
    isTransactionReceipt: item => item.kind === 'sale' || ((item.kind === 'molten' || item.kind === 'currency') && item.direction === 'sale'),
    $,
    window: { open: () => ({ document: { write: value => { printed = value; }, close() {} } }) },
    alert() {}
  };
  vm.createContext(context);
  vm.runInContext(helpers + '\n' + receiptHelper + '\n' + functions +
    '\nthis.renderTransaction=transactionHTML;this.renderExpenses=showExpenses;this.renderCustomers=showCustomers;this.renderInventory=showInventory;this.renderCash=showCash;this.renderInvoice=printInvoice;', context);
  const transactionHtml = context.renderTransaction(transaction);
  context.renderExpenses();
  context.renderCustomers();
  context.renderInventory();
  context.renderCash();
  context.renderInvoice(1);
  const outputs = [
    transactionHtml, nodes.expenseList.innerHTML, nodes.customerList.innerHTML,
    nodes.inventoryList.innerHTML, nodes.cashList.innerHTML, printed
  ].join('\n');
  assert.equal(/<img\b/i.test(outputs), false, 'attacker-controlled image tags must not become HTML');
  assert.equal(/href=["']javascript:/i.test(outputs), false, 'receipt links must not allow script URLs');
  assert.match(outputs, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(nodes.inventoryList.innerHTML.includes('</div>,<div'), false,
    'inventory rows must be concatenated without array-to-string commas');
});

test('receipt links accept only bounded safe image or PDF data URLs', () => {
  const receiptHelper = block('function safeReceiptData(', '\nfunction reportHtmlEscape');
  const context = {};
  vm.createContext(context);
  vm.runInContext(receiptHelper + '\nthis.safe=safeReceiptData;', context);
  assert.equal(context.safe('javascript:alert(1)'), '');
  assert.equal(context.safe('data:text/html;base64,PHNjcmlwdD4='), '');
  assert.equal(context.safe('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  assert.equal(context.safe('data:application/pdf;base64,AAAA'), 'data:application/pdf;base64,AAAA');
});
