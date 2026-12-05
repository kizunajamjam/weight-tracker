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
  assert.deepEqual(w.map((x) => x.menu.key), ['buildA', 'buildBPlus', 'circuitCPlus'], 'B・C は筋トレだけの日なので増量版');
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
      if (menu.slot === 'A') assert.ok(!next.some((t) => HARD.includes(t)), `${date} ${menu.key} の翌日が ${next}`);
      else if (menu.slot === 'B') assert.ok(!next.includes('soccer') && !next.includes('race'), `${date} B の翌日が試合`);
      else assert.ok(!next.includes('soccer') && addDays(date, 1) !== RACE, `${date} C の翌日が試合・大会`);
    }
  }
  assert.equal(strengthPlanOn(plan, '2026-12-15', RACE)?.key, 'buildA', '火曜の閾値走の日に A');
});

test('A と B は2日以上あける', () => {
  const plan = gen();
  for (let ws = '2026-11-30'; ws < '2027-01-18'; ws = addDays(ws, 7)) {
    const w = weekStrengthPlan(plan, ws, RACE);
    const a = w.find((x) => x.menu.slot === 'A');
    const b = w.find((x) => x.menu.slot === 'B');
    if (a && b) assert.ok(Math.abs(Date.parse(b.date) - Date.parse(a.date)) >= 2 * 864e5, ws);
    assert.equal(new Set(w.map((x) => x.date)).size, w.length, `${ws} 同じ日に2つ入れない`);
  }
});

test('メニューの順番: 難しい種目を先に、体幹は最後。進め方が決まっている', async () => {
  const { STRENGTH_MENUS, FORMATS } = await import('../js/core/strengthPlan.js');
  for (const m of Object.values(STRENGTH_MENUS)) assert.ok(FORMATS[m.format], `${m.key} の進め方`);
  const ids = (k) => STRENGTH_MENUS[k].items.map((i) => i.exerciseId);
  assert.equal(ids('buildA')[0], 'splitsquat', '脚の重い種目を元気なうちに');
  assert.equal(ids('baseA').at(-1), 'plank', '体幹は最後');
  assert.equal(STRENGTH_MENUS.circuitC.format, 'circuit');
});

test('音声ガイドのタイムライン: 準備 → 回数（テンポ）→ 休憩。片脚は左右。サーキットは周回', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const { buildTimeline, repPosition, timelineSec } = await import('../js/core/workoutSession.js');
  const t = buildTimeline(STRENGTH_MENUS.baseA);
  assert.deepEqual(t.slice(0, 5).map((s) => s.kind), ['prep', 'reps', 'prep', 'reps', 'rest']);
  assert.equal(t[1].sub, '1/3セット・右脚');
  assert.equal(t[3].sub, '1/3セット・左脚');
  assert.equal(t[1].sec, 8 * 3, 'ブルガリアン: 下ろす2秒＋上げる1秒 × 8回');
  assert.equal(t[4].sec, 75, '脚の種目のセット間は75秒');
  assert.ok(!t.at(-1).kind.includes('rest'), '最後は休憩で終わらない');
  const two = buildTimeline(STRENGTH_MENUS.baseA, { maxSets: 2 });
  assert.ok(timelineSec(two) < timelineSec(t));
  const pos = repPosition(t[1], 4.5); // 2回目の「下ろす」
  assert.deepEqual([pos.rep, pos.label], [2, '下ろす']);
  const c = buildTimeline(STRENGTH_MENUS.circuitC);
  assert.equal(c.filter((s) => s.kind === 'rest').length, 2, '3周で休憩は2回');
  assert.ok(c.filter((s) => s.kind === 'rest').every((s) => s.sec === 60));
});

test('筋トレのインターバル形式: 運動40秒 → 休憩20秒。片脚は左右、サーキットは1周ごとに1分休憩', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const { buildTimeline, INTERVAL_PRESETS } = await import('../js/core/workoutSession.js');
  const p = INTERVAL_PRESETS[0];
  const c = buildTimeline(STRENGTH_MENUS.circuitC, { interval: p });
  assert.equal(c[0].kind, 'prep');
  assert.deepEqual([c[1].kind, c[1].sec, c[1].label], ['reps', 40, '運動'], '回数の種目はテンポつき');
  assert.deepEqual([c[2].kind, c[2].sec], ['rest', 20]);
  const works = c.filter((s) => s.interval);
  assert.equal(works.length, (6 + 1) * 3, '6種目（ランジは左右）× 3周');
  assert.equal(c.filter((s) => s.kind === 'rest' && s.sec === 60).length, 2, '周の間は1分');
  assert.equal(c.at(-1).kind, 'hold', '最後は運動（マウンテンクライマーは秒数なのでキープ）で終わる');
  const a = buildTimeline(STRENGTH_MENUS.baseA, { interval: p, maxSets: 2 });
  assert.equal(a[1].sub, '1/2セット・右脚');
  assert.equal(a[3].sub, '1/2セット・左脚');
});

test('途中から再開: 指定位置以降の最初の運動から、「続きから」の準備を入れて始める', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const { buildTimeline, resumeTimeline } = await import('../js/core/workoutSession.js');
  const t = buildTimeline(STRENGTH_MENUS.baseA);
  const r = resumeTimeline(t, 4); // 4 は休憩 → 次の運動（2セット目・右脚）から
  assert.equal(r[0].kind, 'prep');
  assert.match(r[0].say, /^続きから。スプリットスクワット、2\/3セット・右脚/);
  assert.equal(r[1].abs, 6);
  assert.equal(r[1].kind, 'reps');
  assert.equal(r.length, t.length - 6 + 1);
});

test('筋トレだけの日（ランのない休養日）は強化版。ランのある日・回復週・調整期は通常版', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const plan = gen();
  const types = (d) => plan.filter((s) => s.date === d && !s.optional && s.status !== 'skipped').map((s) => s.type);
  for (let ws = '2026-11-30'; ws < '2027-01-31'; ws = addDays(ws, 7)) {
    for (const { date, menu } of weekStrengthPlan(plan, ws, RACE)) {
      if (menu.plus) assert.ok(types(date).every((t) => t === 'rest'), `${date} ${menu.key} はランのない日だけ`);
    }
  }
  assert.ok(weekStrengthPlan(plan, '2026-12-21', RACE).every((x) => !x.menu.plus), '回復週は増やさない');
  assert.ok(weekStrengthPlan(plan, '2026-11-30', RACE).some((x) => x.menu.key === 'baseBPlus'));
  // 強化版は「時間は増やさず、きつく」: ガイドの時間は30分以内、運動している時間の割合は通常版より高い。
  // 脚の重い種目（ブルガリアン・ノルディック・片脚RDL）のセット数は増やさない
  const { buildTimeline, timelineSec, INTERVAL_PRESETS } = await import('../js/core/workoutSession.js');
  const guide = (k) => {
    const m = STRENGTH_MENUS[k];
    const t = buildTimeline(m, { interval: INTERVAL_PRESETS.find((p) => p.key === (m.interval ?? (m.format === 'circuit' ? '40-20' : null))) ?? null });
    const total = timelineSec(t);
    return { min: total / 60, density: t.filter((x) => x.kind === 'reps' || x.kind === 'hold').reduce((a, x) => a + x.sec, 0) / total };
  };
  const heavy = (k) => STRENGTH_MENUS[k].items.filter((i) => ['splitsquat', 'slrdl'].includes(i.exerciseId)).reduce((a, i) => a + i.sets, 0);
  for (const [base, plus] of [['baseA', 'baseAPlus'], ['buildA', 'buildAPlus'], ['baseB', 'baseBPlus'], ['buildB', 'buildBPlus'], ['peakB', 'peakBPlus'], ['circuitC', 'circuitCPlus']]) {
    const g = guide(plus);
    assert.ok(g.min <= 30, `${plus} は30分以内（${g.min.toFixed(1)}分）`);
    assert.ok(Math.abs(g.min - STRENGTH_MENUS[plus].minutes) <= 3, `${plus} の表示の分数`);
    assert.ok(g.density > guide(base).density + 0.05, `${plus} は運動の密度が高い`);
    assert.equal(heavy(plus), heavy(base), `${plus} で脚の重い種目のセット数は増やさない`);
    assert.equal(STRENGTH_MENUS[plus].slot, STRENGTH_MENUS[base].slot);
    assert.ok(STRENGTH_MENUS[plus].key.length <= 20, 'menuKey の保存形式に収まる');
  }
  const a = buildTimeline(STRENGTH_MENUS.baseAPlus);
  assert.equal(a.find((x) => x.kind === 'rest').sec, 45, 'A＋ の脚の休憩は45秒（通常75秒）');
});

test('インターバルでも回数の種目はテンポ音つき: 時間いっぱい同じリズムで、目安の回数はメニューに近い', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const { buildTimeline, INTERVAL_PRESETS, repPosition } = await import('../js/core/workoutSession.js');
  const t = buildTimeline(STRENGTH_MENUS.baseBPlus, { interval: INTERVAL_PRESETS.find((p) => p.key === '45-15') });
  const reps = t.filter((s) => s.kind === 'reps');
  assert.ok(reps.length > 0 && reps.every((s) => s.open && s.sec === 45 && s.tempo.length >= 2), 'テンポつきの運動');
  for (const id of ['slhipbridge', 'pushup', 'pronerow', 'adductor']) {
    const s = reps.find((x) => x.exerciseId === id);
    const menuReps = STRENGTH_MENUS.baseBPlus.items.find((i) => i.exerciseId === id).reps;
    assert.ok(Math.abs(s.reps - menuReps) <= 3, `${id}: 目安 ${s.reps}回（メニュー ${menuReps}回）`);
    assert.ok(s.tempo.some((p) => p.tone === 'up') && s.tempo.some((p) => p.tone === 'down'), `${id}: 上げる・下ろすの音`);
  }
  assert.ok(t.filter((s) => s.kind === 'hold').every((s) => ['mountainclimber'].includes(s.exerciseId)), '秒数の種目はキープ');
  assert.equal(repPosition(reps[0], 0.5).label, '上げる');
  assert.match(t[0].say, /上げる1秒、止める1秒、下ろす2秒/, '最初の種目のテンポを声で');
  const rests = t.filter((s) => s.kind === 'rest');
  assert.match(rests.find((r) => r.say.includes('プッシュアップ')).say, /プッシュアップ.*下ろす2秒、押す1秒/, '初めての種目は休憩中にテンポを予告');
  assert.ok(!rests.slice(6).some((r) => /秒、/.test(r.say)), '2周目からは言わない');
});

test('メニューはヨガマットだけでできる種目だけ（椅子・机・段差・足を固定する家具はいらない）', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const { EXERCISE_BY_ID, TEMPLATES } = await import('../js/core/strength.js');
  for (const m of Object.values(STRENGTH_MENUS)) for (const it of m.items) assert.ok(!EXERCISE_BY_ID[it.exerciseId].equip, `${m.key}: ${it.name}（${EXERCISE_BY_ID[it.exerciseId].equip}）`);
  for (const t of TEMPLATES) for (const it of t.items) assert.ok(!EXERCISE_BY_ID[it.exerciseId].equip, `${t.name}: ${it.name}`);
  const { STRENGTH_POSES } = await import('../js/ui/stickFigure.js');
  const { EXERCISE_GUIDE } = await import('../js/core/exerciseGuide.js');
  for (const id of ['splitsquat', 'adductor', 'pronerow']) { assert.ok(STRENGTH_POSES[id], `${id} の棒人間`); assert.ok(EXERCISE_GUIDE[id], `${id} のやり方`); }
});

test('足の痛みがある日は、立つ種目・つま先の種目を寝てできる種目に替える（ランを休む日は筋トレを出す）', async () => {
  const { STRENGTH_MENUS, footSafeMenu, strengthToday, lowerLegPain } = await import('../js/core/strengthPlan.js');
  const STANDING = ['splitsquat', 'squat', 'lunge', 'slrdl', 'calf', 'monsterwalk', 'mountainclimber', 'pikepushup', 'bulgarian', 'stepup'];
  for (const m of Object.values(STRENGTH_MENUS).filter((x) => !x.foot)) {
    const f = footSafeMenu(m);
    assert.equal(f.key, `${m.key}Foot`);
    assert.ok(f.foot && f.items.length >= 2, m.key);
    assert.ok(f.items.every((i) => !STANDING.includes(i.exerciseId)), `${m.key}: ${f.items.map((i) => i.exerciseId)}`);
    assert.equal(new Set(f.items.map((i) => i.exerciseId)).size, f.items.length, `${m.key}: 同じ種目を2回入れない`);
    assert.ok(/^[a-zA-Z0-9_-]{1,20}$/.test(f.key), '記録の menuKey に使える');
  }
  assert.equal(footSafeMenu(STRENGTH_MENUS.baseBPlus).items.find((i) => i.exerciseId === 'pushup').name, 'プッシュアップ（膝つき）');
  assert.equal(footSafeMenu(STRENGTH_MENUS.baseBPlusFoot).key, 'baseBPlusFoot');

  const state = { settings: { race: { date: RACE } }, planSessions: gen(), recovery: {}, runs: [] };
  assert.equal(strengthToday(state, '2026-12-05').menu, null, '痛みがなければ、ロング走の日は筋トレなし');
  state.recovery['2026-12-04'] = { painLevel: 2, painLocation: 'foot' };
  assert.ok(lowerLegPain(state, '2026-12-05'), '昨日の痛みも見る');
  const t = strengthToday(state, '2026-12-05');
  assert.equal(t.footPain, true);
  assert.equal(t.menu.key, 'baseBPlusFoot', 'ランを休む日は、筋トレだけの日の B を足をかばう形で');
  assert.equal(strengthToday(state, '2026-12-03').footPain, false, '前の日の痛みは見ない');
  state.recovery['2026-12-06'] = { painLevel: 1, painLocation: 'calf' };
  assert.equal(strengthToday(state, '2026-12-06').menu.key, 'circuitCPlusFoot', '予定の筋トレも足をかばう形に');
  state.recovery['2026-12-05'] = { painLevel: 0 };
  assert.equal(lowerLegPain(state, '2026-12-05'), false, '今日「痛みなし」なら戻る');
  state.recovery['2026-12-05'] = { painLevel: 1, painLocation: 'knee' };
  assert.equal(lowerLegPain(state, '2026-12-05'), false, '膝は対象外');
});
