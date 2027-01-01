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
