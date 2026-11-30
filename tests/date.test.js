import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, diffDays, addMonths, weekStart, isValidDateStr, dateRange, formatMD } from '../js/core/date.js';

test('addDays / diffDays は月・年またぎで正しい', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(diffDays('2026-11-30', '2027-01-31'), 62);
});

test('addMonths は月末をクランプする', () => {
  assert.equal(addMonths('2026-11-30', 1), '2026-12-30');
  assert.equal(addMonths('2026-11-30', 2), '2027-01-30');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
});

test('weekStart は月曜日を返す', () => {
  assert.equal(weekStart('2026-11-30'), '2026-11-30'); // 月
  assert.equal(weekStart('2026-12-06'), '2026-11-30'); // 日
  assert.equal(weekStart('2027-01-31'), '2027-01-25');
});

test('isValidDateStr', () => {
  assert.ok(isValidDateStr('2027-01-31'));
  assert.ok(!isValidDateStr('2027-02-30'));
  assert.ok(!isValidDateStr('2027/01/31'));
  assert.ok(!isValidDateStr(null));
});

test('dateRange / formatMD', () => {
  assert.deepEqual(dateRange('2026-12-30', '2027-01-01'), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.equal(formatMD('2026-11-30'), '11/30（月）');
});
