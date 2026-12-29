'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Android exposes only the intended authenticated Firebase callables', () => {
  const java = read('app/src/main/java/com/zarrin/app/MainActivity.java');
  const gradle = read('app/build.gradle');
  assert.match(gradle, /com\.google\.firebase:firebase-functions/);
  assert.match(java, /FirebaseFunctions\.getInstance\(\)/);
  assert.match(java, /"createShop".*"updateShop".*"createInvite"/s);
  assert.match(java, /"acceptInvite".*"updateMemberAccess".*"saveFinancialRecord"/s);
  assert.match(java, /loadShopRecords/);
  assert.match(java, /FirebaseFirestore\.getInstance\(\)/);
  assert.match(java, /firebaseAuth\.getCurrentUser\(\) == null/);
});

test('WebView has an explicit shop onboarding, invitation and cloud sync path', () => {
  const html = read('app/src/main/assets/index.html');
  assert.match(html, /function createCloudShop\(\)/);
  assert.match(html, /function createCloudInvite\(\)/);
  assert.match(html, /function acceptCloudInvite\(\)/);
  assert.match(html, /function syncCloudRecords\(\)/);
  assert.match(html, /records\.update':true/);
  assert.match(html, /accounting\.post':true/);
  assert.match(html, /loadNativeRecords\(cloudShopId\)/);
  assert.match(html, /expectedRevision:known/);
  assert.match(html, /تعارض نیازمند بررسی/);
  assert.match(html, /delete data\.attachments/);
  assert.match(html, /delete data\.receipt/);
});

test('trusted backend accepts validated shared financial record types', () => {
  const backend = read('functions/index.js');
  assert.match(backend, /new Set\(\['transaction', 'expense', 'cash_entry', 'journal', 'stock_movement', 'settlement', 'account'\]\)/);
  assert.match(backend, /if \(type === 'transaction'\)/);
  assert.match(backend, /type === 'expense'/);
  assert.match(backend, /type === 'cash_entry'/);
  assert.match(backend, /expectedRevision !== before\.revision/);
  assert.match(backend, /exports\.__test = \{[^}]*validateFinancialPayload/s);
});

test('Firestore keeps shared financial record access behind active membership permissions', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /function canReadRecord\(shopId\)/);
  assert.match(rules, /permissionEnabledByDefault\(shopId, 'records\.read_all'\)/);
  assert.match(rules, /hasPermission\(shopId, 'accounting\.post'\)/);
  assert.match(rules, /allow delete: if false/);
});
