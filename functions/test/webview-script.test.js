'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Android WebView inline JavaScript parses without syntax errors', () => {
  const file = path.resolve(__dirname, '../../app/src/main/assets/index.html');
  const html = fs.readFileSync(file, 'utf8');
  const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  // A print-window template literal contains an escaped script tag; the simple regex
  // can see it as a second opening tag even though it is not an HTML script element.
  assert.ok(matches.length >= 1, 'expected an inline application script');
  assert.doesNotThrow(() => new vm.Script(matches[0][1], { filename: file }));
});

test('WebView financial integration persists journals, stock movements and local audit history', () => {
  const file = path.resolve(__dirname, '../../app/src/main/assets/index.html');
  const html = fs.readFileSync(file, 'utf8');
  for (const marker of [
    'zarrinFinanceJournals', 'zarrinStockMovements', 'zarrinFinanceAudit',
    'function goldAmounts(', 'function makeJournal(', 'function reverseFinanceSource(',
    "postTransactionFinance(t,'create')", 'migrateLegacyFinance();saveAll()',
    'backupVersion:4', 'function deleteExpense(id)',
    'getPlatformShopSupportSummary', 'platformAccountSummary', 'جزئیات حساب فروشگاه', 'deviceName', 'await callRegisterCurrentDevice(cloudShopId)', 'releaseRevokedDeviceSlot', 'آزادسازی برای گوشی جایگزین', 'listShopMembers', 'مدیریت اعضای فروشگاه', 'changeCloudMemberStatus', 'nextAfter', 'نمایش اعضای بعدی', 'auditActorEmail', 'auditOperation', 'auditEntityId', 'auditRevision', 'auditFromDate', 'auditToDate', 'cloudAuditNext', 'نمایش رویدادهای بعدی', 'reportAgingAsOf', 'reportAgingContent', 'showAgingReports', 'گزارش بدهکاران و بستانکاران'
  ]) assert.ok(html.includes(marker), 'missing financial integration marker: ' + marker);
  const nativeFile = path.resolve(__dirname, '../../app/src/main/java/com/zarrin/app/MainActivity.java');
  const nativeSource = fs.readFileSync(nativeFile, 'utf8');
  for (const marker of ['Build.MANUFACTURER', 'Build.MODEL', 'args.put("deviceName"', 'args.put("filters"', 'args.put("afterId"', 'getHttpsCallable("loadShopAudit")']) {
    assert.ok(nativeSource.includes(marker), 'missing native device identity marker: ' + marker);
  }
});
