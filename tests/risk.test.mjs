// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreHour, HIGH, ELEVATED, LOW } from '../js/risk.js';

const point = (o) => ({ air: [], soil: [], dew: [], precip: [], code: [], ...o });

test('freezing drizzle is always high risk', () => {
  const p = point({ air: [1], soil: [2], dew: [0], precip: [0.3], code: [57] });
  assert.equal(scoreHour(p, 0).level, HIGH);
});

test('flash freeze: rain above 0C, then air drops below 0C', () => {
  const p = point({ air: [3, 2, -2], soil: [3, 3, 1], dew: [2, 1, -3], precip: [1, 0.5, 0], code: [61, 61, 3] });
  const r = scoreHour(p, 2);
  assert.equal(r.level, HIGH);
  assert.equal(r.short, 'Flash freeze');
});

test('dry and cold is low risk, never called safe', () => {
  const p = point({ air: [-10], soil: [-6], dew: [-20], precip: [0], code: [0] });
  const r = scoreHour(p, 0);
  assert.equal(r.level, LOW);
  assert.doesNotMatch(r.reason, /safe/i);
});

test('wet roads near freezing are elevated', () => {
  const p = point({ air: [1.5], soil: [1.5], dew: [1], precip: [0.4], code: [61] });
  assert.equal(scoreHour(p, 0).level, ELEVATED);
});

test('Buffalo Dec 23 2022 replay turns high at the real flash freeze', () => {
  const d = JSON.parse(readFileSync(new URL('../data/buffalo-2022.json', import.meta.url)));
  const s = d.meta.startIndex; // Dec 23, midnight
  const highShare = (h) => d.commute.segments.filter((g) => scoreHour(d.points[g.point], h).level === HIGH).length / d.commute.segments.length;
  assert.equal(highShare(s + 6), 0, 'no high risk at 6 AM');
  assert.equal(highShare(s + 10), 1, 'whole route high at 10 AM');
});
