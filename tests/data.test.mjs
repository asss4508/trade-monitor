// Node tests for the page's month arithmetic, growth math and formatting: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, monthDiff, growth, yoy, mom, movingAvg, threeOnThree, pairedSums, fmtPct, fmtMoney, deltaClass, lastIndex } from '../assets/js/data.js';

test('month arithmetic', () => {
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(monthDiff('2021-01', '2026-12'), 71);
});

test('growth needs both windows complete', () => {
  const s = [...Array(12).fill(100), ...Array(12).fill(120)];
  assert.ok(Math.abs(yoy(s, 23) - 0.2) < 1e-12);
  assert.ok(Math.abs(growth(s, 23, 3) - 0.2) < 1e-12);
  assert.equal(yoy(s, 11), null);
  const gap = [...s];
  gap[11] = null;
  assert.equal(yoy(gap, 23), null);
  assert.equal(mom([100, 110], 1).toFixed(3), '0.100');
  assert.equal(movingAvg([1, 2, 3], 2), 2);
  assert.equal(movingAvg([1, null, 3], 2), null);
  assert.ok(Math.abs(threeOnThree([1, 1, 1, 2, 2, 2], 5) - 1) < 1e-12);
  assert.equal(lastIndex([1, null, 3, null]), 2);
});

test('shares use only months present on both sides', () => {
  const world = [100, 100, 100, 100];
  const korea = [null, null, 10, 30];
  const r = pairedSums(korea, world, 3, 12);
  assert.equal(r.months, 2);
  assert.equal(r.share, 0.2);
  const fetched = t => t >= 2;
  assert.equal(pairedSums(korea, world, 3, 12, fetched).share, 0.2);
});

test('formatting', () => {
  assert.equal(fmtPct(0.835), '+83.5%');
  assert.equal(fmtPct(2.372), '+237%');
  assert.equal(fmtPct(-0.053), '-5.3%');
  assert.equal(fmtMoney(4_537_400), '45.4');
  assert.equal(fmtMoney(4_537_400, 'mil'), '4,537');
  assert.equal(deltaClass(0.01), 'up');
  assert.equal(deltaClass(-0.01), 'down');
  assert.equal(deltaClass(null), 'flat');
});
