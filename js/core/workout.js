// 時計（Garmin Connect のワークアウト）に入れる手順（純粋関数）
// 計画の練習を、ウォームアップ・本練習・くり返し・クールダウンの手順に分解して表示する。
// Garmin Connect アプリ →「トレーニングと計画」→「ワークアウト」→「作成」→「ランニング」で同じ順に入れると、
// 時計がペースの合図をしてくれる。

import { diffDays } from './date.js';
import { WEEK_BLOCKS, weeksBeforeRace, effectiveSession } from './plan.js';

/** 手順の定義。km はその日の距離（縮めた場合も合わせる） */
const BUILDERS = {
  strides: (km) => [
    { label: 'ジョグ', dist: Math.max(1, km - 1), zone: 'easy' },
    { repeat: 5, steps: [{ label: '流し', time: 20, note: '8割の力で' }, { label: '歩き・ジョグ', time: 60 }] },
  ],
  tt5k: () => [
    { label: 'ウォームアップ', dist: 2, zone: 'easy' },
    { label: '5km 全力', dist: 5, note: 'ここだけ別のアクティビティにすると「レース」として取り込まれます' },
    { label: 'クールダウン', dist: 2, zone: 'easy' },
  ],
  thr12x2: () => [wu(), { repeat: 2, steps: [{ label: '閾値走', time: 720, zone: 'threshold' }, { label: 'ジョグ', time: 180 }] }, cd()],
  tempo15: () => [wu(), { label: 'テンポ走', time: 900, zone: 'threshold' }, { repeat: 4, steps: [{ label: '流し', time: 20 }, { label: 'ジョグ', time: 60 }] }, cd()],
  int1000x5: () => [wu(), { repeat: 5, steps: [{ label: '速く', dist: 1, zone: 'interval' }, { label: 'ジョグ', dist: 0.4 }] }, cd()],
  int1000x6: () => [wu(), { repeat: 6, steps: [{ label: '速く', dist: 1, zone: 'interval' }, { label: 'ジョグ', dist: 0.4 }] }, cd()],
  thr10x3: () => [wu(), { repeat: 3, steps: [{ label: '閾値走', time: 600, zone: 'threshold' }, { label: 'ジョグ', time: 120 }] }, cd()],
  thr10x2: () => [wu(), { repeat: 2, steps: [{ label: '閾値走', time: 600, zone: 'threshold' }, { label: 'ジョグ', time: 120 }] }, cd()],
  longLast5: (km) => [{ label: 'ゆっくり', dist: Math.max(1, km - 5), zone: 'long' }, { label: '大会ペース', dist: 5, zone: 'race' }],
  longMid8: (km) => {
    const e = Math.max(1, km - 8);
    return [{ label: 'ゆっくり', dist: Math.ceil(e / 2), zone: 'long' }, { label: '大会ペース', dist: 8, zone: 'race' }, { label: 'ゆっくり', dist: Math.max(0.5, e - Math.ceil(e / 2)), zone: 'long' }];
  },
  longCheck5: (km) => {
    const e = Math.max(1, km - 5);
    return [{ label: 'ゆっくり', dist: Math.ceil(e / 2), zone: 'long' }, { label: '大会ペース', dist: 5, zone: 'race' }, { label: 'ゆっくり', dist: Math.max(0.5, e - Math.ceil(e / 2)), zone: 'long' }];
  },
  sharpen: () => [wu(), { repeat: 4, steps: [{ label: '大会ペース', dist: 1, zone: 'race' }, { label: 'ジョグ', dist: 0.4 }] }, cd()],
};
function wu() { return { label: 'ウォームアップ', dist: 2, zone: 'easy' }; }
function cd() { return { label: 'クールダウン', lap: true, zone: 'easy' }; }

// 週ごとのひな形 → 手順の種類
const QUALITY_KEYS = { 8: 'strides', 7: 'tt5k', 6: 'thr12x2', 5: 'tempo15', 4: 'int1000x5', 3: 'thr10x3', 2: 'int1000x6', 1: 'thr10x2' };
const LONG_KEYS = { 3: 'longLast5', 2: 'longMid8', 1: 'longCheck5' };

/** その練習の手順の種類（手順がない普通のジョグなどは null） */
export function workoutKeyFor(session, raceDate) {
  if (!session?.generated) return null;
  const e = effectiveSession(session);
  if (session.adjustment?.applied || e.type !== session.type) return null; // 体調で変更した日は手順なし
  const wb = Math.min(8, weeksBeforeRace(session.date, raceDate));
  if (wb === 0) return diffDays(session.date, raceDate) === 5 && e.type === 'interval' ? 'sharpen' : null;
  const block = WEEK_BLOCKS[wb];
  if (!block) return null;
  if (e.type === block.quality.type && (e.type !== 'easy' || e.title === block.quality.title)) return QUALITY_KEYS[wb] ?? null;
  if (e.type === 'long') return LONG_KEYS[wb] ?? null;
  return null;
}

/**
 * 手順を作る。zones は練習ペース帯（fitness.trainingZones の zones）
 * @returns {null | Array<{ text: string, pace: [number, number] | null }>}
 */
export function workoutSteps(session, raceDate, zones) {
  const key = workoutKeyFor(session, raceDate);
  if (!key) return null;
  const km = effectiveSession(session).distanceKm || 0;
  const fmtSec = (s) => (s % 60 ? `${Math.floor(s / 60)}分${s % 60}秒` : s >= 60 ? `${s / 60}分` : `${s}秒`);
  const fmtDist = (d) => (d < 1 ? `${Math.round(d * 1000)}m` : `${Math.round(d * 10) / 10}km`);
  const one = (st) => {
    const len = st.lap ? 'ラップボタンで終了' : st.dist != null ? fmtDist(st.dist) : fmtSec(st.time);
    return { text: `${st.label} ${len}${st.note ? `（${st.note}）` : ''}`, pace: st.zone ? zones?.[st.zone] ?? null : null };
  };
  return BUILDERS[key](km).map((st) => (st.repeat
    ? { text: `${st.repeat}回くり返し: ${st.steps.map((x) => one(x).text).join(' → ')}`, pace: st.steps[0].zone ? zones?.[st.steps[0].zone] ?? null : null }
    : one(st)));
}
