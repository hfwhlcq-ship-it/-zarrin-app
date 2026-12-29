'use strict';

// Deterministic financial primitives. All monetary values are integer toman.
// Weight is stored as integer milligrams; assay as thousandths of a karat;
// percentages as basis points (100 bps = 1%). No floating-point money math.

function assertSafeInteger(value, name, { min = 0 } = {}) {
  if (!Number.isSafeInteger(value) || value < min) throw new TypeError(name + ' must be a safe integer >= ' + min);
  return value;
}
function parseScaled(value, scale, name) {
  const raw = String(value).trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) throw new TypeError(name + ' must be a plain decimal number');
  const fraction = match[3] || '';
  const digits = String(scale).length - 1;
  if (fraction.length > digits) throw new RangeError(name + ' has too many decimal places');
  const whole = BigInt(match[2]);
  const frac = BigInt((fraction + '0'.repeat(digits)).slice(0, digits) || '0');
  const signed = (whole * BigInt(scale) + frac) * (match[1] === '-' ? -1n : 1n);
  const number = Number(signed);
  if (!Number.isSafeInteger(number)) throw new RangeError(name + ' is outside the safe range');
  return number;
}
function roundHalfUp(numerator, denominator) {
  const n = typeof numerator === 'bigint' ? numerator : BigInt(assertSafeInteger(numerator, 'numerator'));
  const d = typeof denominator === 'bigint' ? denominator : BigInt(assertSafeInteger(denominator, 'denominator', { min: 1 }));
  if (n < 0n || d <= 0n) throw new RangeError('roundHalfUp expects numerator >= 0 and denominator > 0');
  const result = (n + d / 2n) / d;
  const number = Number(result);
  if (!Number.isSafeInteger(number)) throw new RangeError('rounded amount is outside the safe range');
  return number;
}
function calculateGold(input) {
  const weightMg = assertSafeInteger(input.weightMg, 'weightMg');
  const pricePerGramToman = assertSafeInteger(input.pricePerGramToman, 'pricePerGramToman');
  const assayMilli = assertSafeInteger(input.assayMilli, 'assayMilli', { min: 1 });
  const wageBps = assertSafeInteger(input.wageBps ?? 0, 'wageBps');
  const profitBps = assertSafeInteger(input.profitBps ?? 0, 'profitBps');
  const taxBps = assertSafeInteger(input.taxBps ?? 0, 'taxBps');
  if (assayMilli > 24000) throw new RangeError('assayMilli cannot exceed 24000');
  if ([wageBps, profitBps, taxBps].some(v => v > 1000000)) throw new RangeError('percentage is outside supported range');
  const base = roundHalfUp(BigInt(weightMg) * BigInt(pricePerGramToman) * BigInt(assayMilli), 18000000n);
  const wage = roundHalfUp(BigInt(base) * BigInt(wageBps), 10000n);
  const profit = roundHalfUp(BigInt(base + wage) * BigInt(profitBps), 10000n);
  const tax = roundHalfUp(BigInt(wage + profit) * BigInt(taxBps), 10000n);
  return Object.freeze({ base, wage, profit, tax, total: base + wage + profit + tax });
}
function calculateCurrency(input) {
  const quantityMilli = assertSafeInteger(input.quantityMilli, 'quantityMilli', { min: 1 });
  const rateToman = assertSafeInteger(input.rateToman, 'rateToman', { min: 1 });
  return roundHalfUp(BigInt(quantityMilli) * BigInt(rateToman), 1000n);
}
function normalizeSettlement(total, paid) {
  assertSafeInteger(total, 'total');
  assertSafeInteger(paid, 'paid');
  if (paid > total) throw new RangeError('paid cannot exceed total');
  const remaining = total - paid;
  return Object.freeze({ total, paid, remaining, status: remaining === 0 ? 'paid' : paid === 0 ? 'unpaid' : 'partial' });
}
function assertBalancedJournal(journal) {
  if (!journal || !Array.isArray(journal.lines) || journal.lines.length < 2) throw new TypeError('journal must contain at least two lines');
  let debit = 0n, credit = 0n;
  for (const [index, line] of journal.lines.entries()) {
    const d = assertSafeInteger(line.debit ?? 0, 'line ' + index + ' debit');
    const c = assertSafeInteger(line.credit ?? 0, 'line ' + index + ' credit');
    if ((d > 0) === (c > 0)) throw new RangeError('each journal line must have exactly one positive side');
    if (typeof line.accountCode !== 'string' || !line.accountCode.trim()) throw new TypeError('each journal line requires accountCode');
    debit += BigInt(d); credit += BigInt(c);
  }
  if (debit <= 0n || debit !== credit) throw new RangeError('journal debits and credits must be equal and greater than zero');
  return Object.freeze({ debit: Number(debit), credit: Number(credit), balanced: true });
}
function buildTransactionJournal(transaction) {
  if (!transaction || typeof transaction !== 'object') throw new TypeError('transaction is required');
  const total = assertSafeInteger(transaction.total, 'transaction.total', { min: 1 });
  const paid = assertSafeInteger(transaction.paidAmount ?? total, 'transaction.paidAmount');
  const settlement = normalizeSettlement(total, paid);
  const kind = transaction.kind;
  const direction = transaction.direction || (kind === 'sale' ? 'sale' : 'buy');
  const lines = [];
  const add = (accountCode, debit, credit) => { if (debit || credit) lines.push({ accountCode, debit, credit }); };
  if (kind === 'sale' || kind === 'buy' || kind === 'molten' || kind === 'currency') {
    if (direction === 'sale') {
      add('CASH', paid, 0); add('ACCOUNTS_RECEIVABLE', settlement.remaining, 0);
      add(kind === 'currency' ? 'CURRENCY_SALES' : 'GOLD_SALES', 0, total);
    } else if (direction === 'buy') {
      add(kind === 'currency' ? 'CURRENCY_INVENTORY' : 'GOLD_INVENTORY', total, 0);
      add('CASH', 0, paid); add('ACCOUNTS_PAYABLE', 0, settlement.remaining);
    } else throw new RangeError('direction must be sale or buy');
  } else if (kind === 'expense') {
    if (paid !== total) throw new RangeError('expense journal requires a fully paid expense');
    add('OPERATING_EXPENSE', total, 0); add('CASH', 0, total);
  } else throw new RangeError('unsupported transaction kind');
  const journal = { sourceId: String(transaction.id ?? ''), lines };
  assertBalancedJournal(journal);
  return Object.freeze({ ...journal, lines: Object.freeze(lines.map(line => Object.freeze(line))) });
}
function createReversalJournal(original, reversalId) {
  assertBalancedJournal(original);
  if (!reversalId) throw new TypeError('reversalId is required');
  const journal = {
    id: String(reversalId), reversalOf: String(original.id ?? original.sourceId ?? ''),
    lines: original.lines.map(line => ({ accountCode: line.accountCode, debit: line.credit, credit: line.debit }))
  };
  assertBalancedJournal(journal);
  return Object.freeze({ ...journal, lines: Object.freeze(journal.lines.map(line => Object.freeze(line))) });
}
module.exports = { parseScaled, roundHalfUp, calculateGold, calculateCurrency, normalizeSettlement, assertBalancedJournal, buildTransactionJournal, createReversalJournal };
