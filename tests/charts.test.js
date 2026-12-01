import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartSummary } from '../js/ui/charts.js';

test('グラフの内容を文章に（期間・各系列の最初と最新）', () => {
  const t = chartSummary({ data: { labels: ['11/1', '11/8', '11/15'], datasets: [{ label: '体重', data: [72.3, null, 71.24] }, { label: '計画', data: [] }] } });
  assert.equal(t, 'グラフ（11/1〜11/15）。体重: 11/1 72.3 → 11/15 71.2');
  const p = chartSummary({ data: { labels: ['a', 'b'], datasets: [{ label: 'ペース', data: [360, 330] }] }, options: { scales: { y: { ticks: { callback: (v) => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}` } } } } });
  assert.match(p, /6:00 → b 5:30/);
});
