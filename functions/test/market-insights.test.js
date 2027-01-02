'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  deriveMarketContribution,
  contributionDelta,
  isMarketBucketPublishable
} = require('../market-insights');

test('derives only minimized monthly contributions from opted-in active transactions', () => {
  const result = deriveMarketContribution({
    recordId: 'tx-123',
    enabled: true,
    record: {
      type: 'transaction',
      revision: 3,
      data: {
        kind: 'molten', direction: 'sale', total: 125000000,
        date: '1405/10/11', name: 'Customer name', phone: '09120000000',
        note: 'private note', cardNumber: '1234'
      }
    }
  });
  assert.deepEqual(result, {
    contributionId: require('node:crypto').createHash('sha256').update('tx-123').digest('hex'),
    period: '1405-10', kind: 'molten', direction: 'sale',
    amountToman: 125000000
  });
  assert.equal(Object.hasOwn(result, 'name'), false);
  assert.equal(Object.hasOwn(result, 'phone'), false);
});

test('excludes non-consenting, deleted, malformed and ambiguous-direction records', () => {
  const base = { type: 'transaction', data: { kind: 'sale', direction: 'sale', total: 100, date: '2027-01-02' } };
  assert.equal(deriveMarketContribution({ recordId: 'tx-1', record: base, enabled: false }), null);
  assert.equal(deriveMarketContribution({ recordId: 'tx-1', record: { ...base, deletedAt: 'x' }, enabled: true }), null);
  assert.equal(deriveMarketContribution({ recordId: 'tx-1', record: { ...base, data: { ...base.data, kind: 'molten', direction: undefined } }, enabled: true }), null);
  const inferred = deriveMarketContribution({ recordId: 'tx-2', record: { ...base, data: { kind: 'sale', total: 100, date: '2027-01-02' } }, enabled: true });
  assert.equal(inferred.direction, 'sale');
  assert.equal(deriveMarketContribution({ recordId: 'tx-1', record: { ...base, data: { ...base.data, date: 'not-a-date' } }, enabled: true }), null);
});

test('computes deterministic create, update and removal deltas', () => {
  const oldValue = { kind: 'sale', direction: 'sale', amountToman: 1000 };
  const newValue = { kind: 'molten', direction: 'buy', amountToman: 2500 };
  assert.deepEqual(contributionDelta(null, oldValue), {
    saleCount: 1, saleAmountToman: 1000, buyCount: 0, buyAmountToman: 0
  });
  assert.deepEqual(contributionDelta(oldValue, newValue), {
    saleCount: -1, saleAmountToman: -1000, buyCount: 1, buyAmountToman: 2500
  });
  assert.deepEqual(contributionDelta(oldValue, null), {
    saleCount: -1, saleAmountToman: -1000, buyCount: 0, buyAmountToman: 0
  });
});

test('suppresses buckets below five distinct shops', () => {
  assert.equal(isMarketBucketPublishable(4), false);
  assert.equal(isMarketBucketPublishable(5), true);
  assert.equal(isMarketBucketPublishable(4, 4), false);
  assert.equal(isMarketBucketPublishable(6, 6), true);
});
