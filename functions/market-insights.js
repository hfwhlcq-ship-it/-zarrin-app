'use strict';

const crypto = require('node:crypto');

const MARKET_KINDS = new Set(['sale', 'buy', 'molten', 'currency']);
const MARKET_DIRECTIONS = new Set(['sale', 'buy']);

function deriveMarketContribution({ recordId, record, enabled }) {
  if (enabled !== true || !record || record.type !== 'transaction' ||
      record.deletedAt != null || !record.data || typeof record.data !== 'object') return null;
  const data = record.data;
  const direction = data.direction || (data.kind === 'sale' || data.kind === 'buy' ? data.kind : null);
  if (!MARKET_KINDS.has(data.kind) || !MARKET_DIRECTIONS.has(direction) ||
      !Number.isSafeInteger(data.total) || data.total <= 0 ||
      typeof data.date !== 'string') return null;

  // Preserve a coarse month only. Accept ISO or slash-separated year/month;
  // never retain the original date, time, record payload, or customer fields.
  const match = /^(\\d{4})[-/](\\d{1,2})/.exec(data.date.trim());
  if (!match) return null;
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) return null;
  const period = `${match[1]}-${String(monthNumber).padStart(2, '0')}`;
  const safeId = String(recordId || '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(safeId)) return null;

  return Object.freeze({
    contributionId: crypto.createHash('sha256').update(safeId).digest('hex'),
    period,
    kind: data.kind,
    direction,
    amountToman: data.total
  });
}

function contributionDelta(previous, next) {
  const delta = { saleCount: 0, saleAmountToman: 0, buyCount: 0, buyAmountToman: 0 };
  for (const [value, sign] of [[previous, -1], [next, 1]]) {
    if (!value) continue;
    const prefix = value.direction === 'sale' ? 'sale' : value.direction === 'buy' ? 'buy' : null;
    if (!prefix || !MARKET_KINDS.has(value.kind) ||
        !Number.isSafeInteger(value.amountToman) || value.amountToman <= 0) {
      throw new TypeError('Invalid market contribution');
    }
    delta[`${prefix}Count`] += sign;
    delta[`${prefix}AmountToman`] += sign * value.amountToman;
  }
  return delta;
}

function isMarketBucketPublishable(distinctShopCount, minimum = 5) {
  return Number.isSafeInteger(distinctShopCount) &&
    Number.isSafeInteger(minimum) && minimum >= 5 &&
    distinctShopCount >= minimum;
}

module.exports = { deriveMarketContribution, contributionDelta, isMarketBucketPublishable };
