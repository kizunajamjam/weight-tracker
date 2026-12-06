import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMealPrompt, parseMealReply, extractJson, normalizeSlot } from '../js/core/mealImport.js';
import { DEFAULT_PRESETS } from '../js/core/meals.js';

const presets = DEFAULT_PRESETS.map((p, i) => ({ ...p, id: `p${i}` }));

test('AI に送る文: 日付・形式・よく食べるメニューの値・食べたもの', () => {
  const t = buildMealPrompt({ date: '2026-12-01', text: '朝 ごはんと納豆', presets });
  assert.match(t, /"date":"2026-12-01"/);
  assert.match(t, /ソイプロテイン 20g: 76kcal/);
  assert.match(t, /朝 ごはんと納豆$/);
});

test('答えの読み取り: 説明文や ``` があっても JSON を取り出す', () => {
  assert.deepEqual(extractJson('はい、こちらです。\n```json\n{"meals":[]}\n```\nどうぞ'), { meals: [] });
  assert.deepEqual(extractJson('[{"name":"a",}]'), [{ name: 'a' }], '末尾のカンマ');
  assert.equal(extractJson('JSONなし'), null);
});

test('答えの読み取り: 区分の日本語・キーの別名・数値の文字列・登録メニューの値', () => {
  const reply = `\`\`\`json
{"date":"2026-12-01","meals":[
 {"slot":"朝食","name":"ごはん","amount":"150g","kcal":240,"protein":4,"fat":0.5,"carbs":56,"salt":0},
 {"slot":"lunch","name":"サラダチキン","amount":"1個","エネルギー":"113kcal","たんぱく質":"24.1g","脂質":1.2,"炭水化物":0.3,"食塩相当量":1.1},
 {"slot":"夜","name":"豚汁","amount":"1杯","kcal":150,"protein":8,"fat":8,"carbs":10,"salt":2},
 {"slot":"なぞ","name":"謎の食べ物","kcal":100}
]}
\`\`\``;
  const r = parseMealReply(reply, { defaultDate: '2026-12-02', today: '2026-12-02', presets });
  assert.ok(r.ok);
  assert.equal(r.date, '2026-12-01', '答えの日付を使う');
  assert.deepEqual(r.meals.map((m) => m.slot), ['breakfast', 'lunch', 'dinner']);
  assert.equal(r.meals[0].kcal, 234, '登録してある「ごはん 150g」の値を使う');
  assert.equal(r.meals[0].presetId, 'p1');
  assert.equal(r.meals[1].protein, 24.1);
  assert.equal(r.meals[1].salt, 1.1);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0].reason, /朝食・昼食/);
});

test('7日先までの日付はそのまま（作り置きの弁当など）', () => {
  const reply = '{"date":"2026-12-04","meals":[{"slot":"lunch","name":"弁当","amount":"1個","kcal":600,"protein":30,"fat":15,"carbs":80,"salt":2}]}';
  assert.equal(parseMealReply(reply, { defaultDate: '2026-12-01', today: '2026-12-01', presets }).date, '2026-12-04');
});

test('遠すぎる未来の日付は選んでいる日に・同じものを2回貼っても二重にしない', () => {
  const reply = '{"date":"2027-05-01","meals":[{"slot":"snack","name":"バナナ","amount":"1本","kcal":93,"protein":1.1,"fat":0.2,"carbs":22.5,"salt":0}]}';
  const r1 = parseMealReply(reply, { defaultDate: '2026-12-01', today: '2026-12-01', presets });
  assert.equal(r1.date, '2026-12-01');
  const r2 = parseMealReply(reply, { defaultDate: '2026-12-01', today: '2026-12-01', presets, existing: r1.meals });
  assert.equal(r2.meals.length, 0);
  assert.equal(r2.skipped[0].reason, 'すでに記録済み');
  assert.equal(normalizeSlot('補食'), 'snack');
  assert.equal(parseMealReply('ごめんなさい', { defaultDate: '2026-12-01', today: '2026-12-01' }).ok, false);
});

test('崩れた答え（スマート引用符・meals が { } になっている）でも1品ずつ読み取る', () => {
  const reply = '{ “date”: “2026-12-01”, “meals”: { "slot": "breakfast", "name": "ソイプロテイン", "amount": "20g", "kcal": 76, "protein": 15.6, "fat": 0.8, "carbs": 1.2, "salt": 0.3 }, { "slot": "lunch", "name": "玄米ごはん", "amount": "220g", "kcal": 334, "protein": 5.5, "fat": 2.0, "carbs": 71.5, "salt": 0 }, { "slot": "lunch", "name": "ニチレイ むねから", "amount": "3個(約100g)", "kcal": 154, "protein": 15.9, "fat": 5.1, "carbs": 11.0, "salt": 1.5 } }';
  const r = parseMealReply(reply, { defaultDate: '2026-12-02', today: '2026-12-02', presets });
  assert.ok(r.ok);
  assert.equal(r.date, '2026-12-01');
  assert.deepEqual(r.meals.map((m) => m.name), ['ソイプロテイン', '玄米ごはん', 'ニチレイ むねから']);
  assert.equal(r.meals[0].presetId, 'p0', '登録メニュー（ソイプロテイン 20g）');
  assert.match(buildMealPrompt({ date: '2026-12-01', text: '' }), /```json/);
});

test('文字列の中の “ ” はそのまま。登録メニューは名前と量が同じときだけ使う', () => {
  const reply = '{"date":"2026-12-01","meals":[{"slot":"lunch","name":"“月見”そば","amount":"1杯","kcal":420,"protein":16,"fat":8,"carbs":70,"salt":5},{"slot":"dinner","name":"ごはん","amount":"大盛り150g×2","kcal":468,"protein":7.6,"fat":1,"carbs":111,"salt":0}]}';
  const r = parseMealReply(reply, { defaultDate: '2026-12-01', today: '2026-12-01', presets });
  assert.equal(r.meals[0].name, '“月見”そば');
  assert.equal(r.meals[1].kcal, 468, '量が違うので AI の値');
  assert.equal(r.meals[1].presetId, null);
});
