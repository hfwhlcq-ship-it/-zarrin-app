'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { __test } = require('../index');

test('permission validator defaults ordinary shared read and create to enabled', () => {
  assert.deepEqual(__test.validatePermissions({}), {
    'records.read_all': true,
    'records.create': true
  });
});

test('permission validator preserves explicit false values', () => {
  assert.deepEqual(__test.validatePermissions({
    'records.read_all': false,
    'records.create': false,
    'records.update': true
  }), {
    'records.read_all': false,
    'records.create': false,
    'records.update': true
  });
});

test('permission validator rejects unknown permission keys', () => {
  assert.throws(() => __test.validatePermissions({ 'owner.superuser': true }), {
    code: 'invalid-argument'
  });
});

test('permission validator rejects non-boolean permission values', () => {
  assert.throws(() => __test.validatePermissions({ 'records.create': 'yes' }), {
    code: 'invalid-argument'
  });
});

test('device policy contains exactly five fixed slots', () => {
  assert.deepEqual(__test.DEVICE_SLOTS, ['slot-1', 'slot-2', 'slot-3', 'slot-4', 'slot-5']);
});
