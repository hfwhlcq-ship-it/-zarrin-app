'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('shop creation, invitation and acceptance use the same member email index key', () => {
  const backend = fs.readFileSync(path.resolve(__dirname, '../index.js'), 'utf8');
  const createShop = backend.slice(backend.indexOf('exports.createShop'), backend.indexOf('exports.updateShop'));
  const createInvite = backend.slice(backend.indexOf('exports.createInvite'), backend.indexOf('exports.revokeInvite'));
  const acceptInvite = backend.slice(backend.indexOf('exports.acceptInvite'), backend.indexOf('exports.updateMemberAccess'));

  assert.match(createShop, /membersByEmail'\)\.doc\(Buffer\.from\(actor\.email, 'utf8'\)\.toString\('base64url'\)\)/);
  assert.match(createInvite, /membersByEmail\/\$\{Buffer\.from\(email, 'utf8'\)\.toString\('base64url'\)\}/);
  assert.match(acceptInvite, /membersByEmail\/\$\{Buffer\.from\(actor\.email, 'utf8'\)\.toString\('base64url'\)\}/);
});

test('financial transaction and expense edits preserve a validated editedAt timestamp', () => {
  const backend = fs.readFileSync(path.resolve(__dirname, '../index.js'), 'utf8');
  assert.match(backend, /transaction: \[[^\]]*'editedAt'\]/);
  assert.match(backend, /expense: \[[^\]]*'editedAt'\]/);
  assert.match(backend, /data\.editedAt !== undefined && \(typeof data\.editedAt !== 'string' \|\| data\.editedAt\.length > 40\)/);
});


test('editedAt is behaviorally validated for transactions and expenses', () => {
  const backend = fs.readFileSync(path.resolve(__dirname, '../index.js'), 'utf8');
  const start = backend.indexOf('const FINANCIAL_RECORD_TYPES');
  const end = backend.indexOf('exports.saveFinancialRecord', start);
  assert.ok(start >= 0 && end > start);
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
  const transaction = { id: 1, kind: 'sale', date: '2026-12-30', total: 100, editedAt: '2026-12-31T12:00:00Z' };
  const expense = { id: 2, category: 'اجاره', amount: 100, date: '2026-12-30', editedAt: '2026-12-31T12:00:00Z' };
  assert.equal(validate('transaction', transaction).editedAt, transaction.editedAt);
  assert.equal(validate('expense', expense).editedAt, expense.editedAt);
  assert.throws(() => validate('transaction', { ...transaction, editedAt: 123 }), /invalid-argument/);
  assert.throws(() => validate('expense', { ...expense, editedAt: {} }), /invalid-argument/);
  assert.throws(() => validate('transaction', { ...transaction, editedAt: 'x'.repeat(41) }), /invalid-argument/);
  assert.throws(() => validate('expense', { ...expense, editedAt: 'x'.repeat(41) }), /invalid-argument/);
});
