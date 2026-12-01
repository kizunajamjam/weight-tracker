import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonesForRun, zoneShares, checkEasyRun, intensityBalance, recentTooHard } from '../js/core/intensity.js';

const easy = (date, z, extra = {}) => ({ id: date, date, type: 'easy', distanceKm: 8, durationSec: 2880, garmin: { hrZones: z }, ...extra });

test('ゾーンの取得と割合', () => {
  assert.deepEqual(zonesForRun({ externalId: 'garmin:9' }, [{ id: '9', hrZones: [1, 2, 3, 4, 5] }]), [1, 2, 3, 4, 5]);
  assert.equal(zonesForRun({}, []), null);
  assert.deepEqual(zoneShares([600, 1800, 400, 200, 0]), { easy: 80, mid: 13, hard: 7, totalSec: 3000 });
  assert.equal(zoneShares([0, 0, 0, 0, 0]), null);
});

test('ジョグの判定: Z3 以上 30% 超で速すぎ（ロング走は 40%）', () => {
  assert.equal(checkEasyRun(easy('d', [600, 1800, 400, 200, 0])).level, 'ok');
  const w = checkEasyRun(easy('d', [300, 900, 1200, 600, 0]));
  assert.equal(w.level, 'warn');
  assert.match(w.text, /Z3以上 60%/);
  assert.equal(checkEasyRun(easy('d', [300, 1500, 1200, 0, 0], { type: 'long' })).level, 'ok', 'ロング走 40% はOK');
  assert.equal(checkEasyRun(easy('d', [0, 0, 3000, 0, 0], { type: 'threshold' })), null, 'ポイント練習は対象外');
});

test('心拍ゾーンがなければペースで判定', () => {
  const tz = { zones: { easy: [330, 365] } };
  const fast = { date: 'd', type: 'easy', distanceKm: 10, durationSec: 3000 }; // 5:00/km
  assert.equal(checkEasyRun(fast, { tz }).level, 'warn');
  assert.equal(checkEasyRun({ ...fast, durationSec: 3400 }, { tz }).level, 'ok');
  assert.equal(checkEasyRun(fast, {}), null, '判定材料がなければ何も言わない');
});

test('2週間のバランスと直近の速すぎたジョグ', () => {
  const runs = [easy('2026-11-25', [0, 2400, 400, 100, 0]), easy('2026-11-29', [0, 1000, 1500, 500, 0]), easy('2026-11-01', [0, 0, 3000, 0, 0])];
  const b = intensityBalance(runs, [], '2026-12-01');
  assert.equal(b.runs, 2, '14日より前は含めない');
  assert.equal(b.easy, 58); // (2400 + 1000) / 5900
  assert.equal(b.advice.tone, 'danger', '60% 未満は強めに注意');
  const th = recentTooHard(runs, { today: '2026-12-01' });
  assert.equal(th.run.date, '2026-11-29');
  assert.equal(recentTooHard(runs, { today: '2026-12-05' }), null, '3日より前は対象外');
  assert.equal(intensityBalance([], [], '2026-12-01'), null);
});

test('アプリの心拍の目安があれば、平均心拍で判定する（Garmin のゾーンより優先）', () => {
  const hr = { recovery: [119, 140], easy: [133, 149], long: [136, 154], threshold: [163, 173], interval: [171, 181], race: [165, 174] };
  const tz = { hr, zones: {} };
  const run = { type: 'easy', avgHr: 147, durationSec: 2400, distanceKm: 6, garmin: { hrZones: [0, 60, 2000, 340, 0] } };
  const ok = checkEasyRun(run, { tz });
  assert.equal(ok.level, 'ok', 'Garmin では Z3 が多くても、アプリの目安内なら OK');
  assert.equal(checkEasyRun({ ...run, avgHr: 158 }, { tz }).level, 'warn');
  const runs = [{ ...run, date: '2026-12-01' }, { ...run, date: '2026-12-02', avgHr: 168, durationSec: 1200 }];
  const b = intensityBalance(runs, [], '2026-12-02', 14, hr);
  assert.equal(b.by, 'avgHr');
  assert.equal(b.easy, 67);
  assert.equal(b.hard, 33);
});

test('強度のバランスの割合は合計 100%（マイナスにならない）', () => {
  const hr = { recovery: [119, 132], easy: [133, 153], long: [133, 153], threshold: [163, 172], interval: [173, 188], race: [154, 168] };
  const runs = [{ date: '2026-12-01', avgHr: 140, durationSec: 101 * 60 }, { date: '2026-12-02', avgHr: 170, durationSec: 99 * 60 }];
  const b = intensityBalance(runs, [], '2026-12-02', 14, hr);
  assert.equal(b.easy + b.mid + b.hard, 100);
  assert.ok(b.mid >= 0);
});
