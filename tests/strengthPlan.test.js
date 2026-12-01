import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlan } from '../js/core/plan.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';
import { arrangeAroundSoccer } from '../js/core/soccer.js';
import { weekStrengthPlan, strengthTargetFor, strengthPlanOn } from '../js/core/strengthPlan.js';
import { addDays } from '../js/core/date.js';

const RACE = '2027-01-31';
const gen = () => generatePlan({ startDate: '2026-11-30', raceDate: RACE, racePaceSec: 256, weekdays: DEFAULT_SETTINGS.training.weekdays });
const HARD = ['interval', 'threshold', 'long', 'race', 'soccer'];

test('週3回（A: 脚・B: 股関節・C: 減量サーキット）、調整期は1回、大会週はなし', () => {
  const plan = gen();
  const w = weekStrengthPlan(plan, '2026-12-14', RACE); // 強化期
  assert.equal(w.length, 3);
  assert.deepEqual(w.map((x) => x.menu.key), ['buildA', 'buildB', 'circuitC']);
  assert.equal(w[2].date, '2026-12-20', 'C はロング走の翌日の休養日（日曜）');
  assert.equal(weekStrengthPlan(plan, '2027-01-04', RACE)[2].menu.key, 'circuitLight', '特異期は軽め');
  assert.equal(weekStrengthPlan(plan, '2026-11-30', RACE)[0].menu.key, 'baseA');
  assert.equal(strengthTargetFor(plan, '2027-01-25', RACE), 0, '大会週は筋トレなし');
  assert.equal(strengthTargetFor(plan, '2027-01-18', RACE), 1, '調整期は1回');
});

test('脚の筋トレはポイント練習の日に。きつい練習・試合の前日には入れない', () => {
  let plan = gen();
  plan = arrangeAroundSoccer([...plan, { id: 's1', date: '2026-12-13', type: 'soccer', title: '試合', distanceKm: 0, generated: false }], '2026-11-30').sessions;
  for (let ws = '2026-11-30'; ws < '2027-01-25'; ws = addDays(ws, 7)) {
    for (const { date, menu } of weekStrengthPlan(plan, ws, RACE)) {
      const next = plan.filter((s) => s.date === addDays(date, 1) && !s.optional).map((s) => s.type);
      const same = plan.filter((s) => s.date === date).map((s) => s.type);
      assert.ok(!same.includes('soccer') && !same.includes('race'), `${date} 試合・大会の日`);
      if (menu.key.endsWith('A')) assert.ok(!next.some((t) => HARD.includes(t)), `${date} ${menu.key} の翌日が ${next}`);
      else if (menu.key.endsWith('B')) assert.ok(!next.includes('soccer') && !next.includes('race'), `${date} B の翌日が試合`);
      else assert.ok(!next.includes('soccer') && addDays(date, 1) !== RACE, `${date} C の翌日が試合・大会`);
    }
  }
  assert.equal(strengthPlanOn(plan, '2026-12-15', RACE)?.key, 'buildA', '火曜の閾値走の日に A');
});

test('A と B は2日以上あける', () => {
  const plan = gen();
  for (let ws = '2026-11-30'; ws < '2027-01-18'; ws = addDays(ws, 7)) {
    const w = weekStrengthPlan(plan, ws, RACE);
    const a = w.find((x) => x.menu.key.endsWith('A'));
    const b = w.find((x) => x.menu.key.endsWith('B'));
    if (a && b) assert.ok(Math.abs(Date.parse(b.date) - Date.parse(a.date)) >= 2 * 864e5, ws);
    assert.equal(new Set(w.map((x) => x.date)).size, w.length, `${ws} 同じ日に2つ入れない`);
  }
});

test('メニューの順番: 難しい種目を先に、体幹は最後。進め方が決まっている', async () => {
  const { STRENGTH_MENUS, FORMATS } = await import('../js/core/strengthPlan.js');
  for (const m of Object.values(STRENGTH_MENUS)) assert.ok(FORMATS[m.format], `${m.key} の進め方`);
  const ids = (k) => STRENGTH_MENUS[k].items.map((i) => i.exerciseId);
  assert.ok(ids('buildA').indexOf('nordic') < ids('buildA').indexOf('slrdl'), '太もも裏が疲れる前にノルディック');
  assert.equal(ids('baseA').at(-1), 'plank', '体幹は最後');
  assert.equal(STRENGTH_MENUS.circuitC.format, 'circuit');
});
