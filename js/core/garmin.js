// Garmin Connect（Personal API）のデータ変換（純粋関数）
// 同期スクリプト（scripts/garmin-sync.mjs, Node）とアプリ（ブラウザ）の両方から使う。
//
// Garmin の応答の項目名は公式に公開されていないため、Garmin Connect で一般的な項目名
// （activityId, distance[m], duration[s], averageHR ... など）を候補として複数試し、
// 見つからない項目は null にする（失敗しても同期全体は止めない）。

import { addDays } from './date.js';

/** ランニングとして取り込む Garmin のアクティビティ種別 */
export const RUN_TYPE_KEYS = Object.freeze([
  'running', 'street_running', 'track_running', 'trail_running', 'treadmill_running',
  'indoor_running', 'virtual_run', 'obstacle_run', 'ultra_run',
]);

export function isRunType(typeKey) {
  return !!typeKey && (RUN_TYPE_KEYS.includes(typeKey) || /run/.test(typeKey));
}

/** obj から候補パスを順に探して最初に見つかった値（'a.b.c' 形式） */
export function pick(obj, ...paths) {
  for (const p of paths) {
    let v = obj;
    for (const k of p.split('.')) { v = v == null ? undefined : v[k]; }
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const int = (v) => (v == null ? null : Math.round(v));

/** '2026-12-01 06:12:03' / '2026-12-01T06:12:03.0' → '2026-12-01' */
export function localDateOf(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : null;
}

/** 応答から配列を取り出す（配列そのもの、または中の最初の配列プロパティ） */
export function asList(res, ...keys) {
  if (Array.isArray(res)) return res;
  if (!res || typeof res !== 'object') return [];
  for (const k of keys) if (Array.isArray(res[k])) return res[k];
  const first = Object.values(res).find(Array.isArray);
  return first ?? [];
}

/** アクティビティ1件を共通形式に */
export function mapActivity(a) {
  const id = pick(a, 'activityId', 'activityUUID', 'id');
  const startLocal = pick(a, 'startTimeLocal', 'summaryDTO.startTimeLocal', 'startTime');
  const distanceM = num(pick(a, 'distance', 'summaryDTO.distance'));
  const durationS = num(pick(a, 'duration', 'elapsedDuration', 'summaryDTO.duration'));
  const movingS = num(pick(a, 'movingDuration', 'summaryDTO.movingDuration'));
  if (id == null || !startLocal) return null;
  return {
    id: String(id),
    date: localDateOf(startLocal),
    startTimeLocal: startLocal,
    typeKey: pick(a, 'activityType.typeKey', 'activityTypeDTO.typeKey', 'activityType') ?? null,
    name: pick(a, 'activityName') ?? '',
    distanceKm: distanceM == null ? null : r2(distanceM / 1000),
    durationSec: int(durationS),
    movingSec: int(movingS),
    avgHr: int(num(pick(a, 'averageHR', 'averageHeartRate', 'summaryDTO.averageHR'))),
    maxHr: int(num(pick(a, 'maxHR', 'maxHeartRate', 'summaryDTO.maxHR'))),
    cadence: int(num(pick(a, 'averageRunningCadenceInStepsPerMinute', 'averageRunCadence', 'summaryDTO.averageRunCadence'))),
    elevGain: int(num(pick(a, 'elevationGain', 'summaryDTO.elevationGain'))),
    calories: int(num(pick(a, 'calories', 'summaryDTO.calories'))),
    aerobicTE: r1(num(pick(a, 'aerobicTrainingEffect', 'summaryDTO.trainingEffect'))),
    anaerobicTE: r1(num(pick(a, 'anaerobicTrainingEffect', 'summaryDTO.anaerobicTrainingEffect'))),
    trainingLoad: int(num(pick(a, 'activityTrainingLoad', 'summaryDTO.activityTrainingLoad'))),
    vo2max: int(num(pick(a, 'vO2MaxValue', 'vo2MaxValue'))),
    // 心拍ゾーンごとの時間（秒）: [Z1, Z2, Z3, Z4, Z5]
    hrZones: hrZonesOf(a),
    eventType: pick(a, 'eventType.typeKey') ?? null, // 'race' ならレース
  };
}

function hrZonesOf(a) {
  const z = [1, 2, 3, 4, 5].map((i) => int(num(pick(a, `hrTimeInZone_${i}`))));
  return z.some((v) => v != null) ? z.map((v) => v ?? 0) : null;
}

/** VO2max（日別。/metrics-service/metrics/maxmet/daily）。ランニングの値（generic）を使う */
export function mapVo2max(item) {
  const v = num(pick(item, 'generic.vo2MaxPreciseValue', 'generic.vo2MaxValue', 'vo2MaxPreciseValue', 'vo2MaxValue', 'running.vo2MaxValue'));
  return { date: localDateOf(pick(item, 'generic.calendarDate', 'calendarDate', 'date')), vo2max: v == null ? null : r1(v) };
}

/** 睡眠（1日分） */
export function mapSleep(res) {
  const dto = res?.dailySleepDTO ?? res;
  const secs = num(pick(dto, 'sleepTimeSeconds', 'totalSleepSeconds', 'sleepTimeInSeconds'));
  const date = localDateOf(pick(dto, 'calendarDate'));
  return {
    date,
    sleepHours: secs == null ? null : r1(secs / 3600),
    sleepScore: int(num(pick(dto, 'sleepScores.overall.value', 'sleepScore', 'overallSleepScore.value'))),
    // 睡眠の応答に HRV・安静時心拍が含まれることがある
    hrv: int(num(pick(res, 'avgOvernightHrv'))),
    hrvStatus: pick(res, 'hrvStatus') ?? null,
    restingHr: int(num(pick(res, 'restingHeartRate'))),
  };
}

/** HRV（1日分の要約） */
export function mapHrv(item) {
  const s = item?.hrvSummary ?? item;
  return {
    date: localDateOf(pick(s, 'calendarDate')),
    hrv: int(num(pick(s, 'lastNightAvg', 'lastNightAverage'))),
    hrvWeekly: int(num(pick(s, 'weeklyAvg', 'weeklyAverage'))),
    hrvBaselineLow: int(num(pick(s, 'baseline.balancedLow', 'baseline.lowUpper'))),
    hrvBaselineHigh: int(num(pick(s, 'baseline.balancedUpper'))),
    hrvStatus: pick(s, 'status') ?? null,
  };
}

/** 心拍（1日分）: 安静時心拍 */
export function mapDailyHeartRate(res) {
  return {
    date: localDateOf(pick(res, 'calendarDate')),
    restingHr: int(num(pick(res, 'restingHeartRate'))),
    restingHr7d: int(num(pick(res, 'lastSevenDaysAvgRestingHeartRate'))),
  };
}

/**
 * 日別サマリー: Body Battery・ストレス・歩数・安静時心拍
 * Personal API（v2/dailysummaries）は { data: [{ bodyBattery: { maxValue }, stress: { avgLevel }, heartRate: { restingValue }, movement: { steps } }] }
 * の入れ子形式（2026/12 の実データで確認）。旧形式の平らな項目名も候補に残す。
 */
export function mapDailySummary(item) {
  return {
    date: localDateOf(pick(item, 'calendarDate', 'summaryDate', 'date')),
    restingHr: int(num(pick(item, 'heartRate.restingValue', 'restingHeartRate'))),
    bodyBatteryHigh: int(num(pick(item, 'bodyBattery.maxValue', 'bodyBatteryHighestValue', 'bodyBatteryHigh'))),
    bodyBatteryLow: int(num(pick(item, 'bodyBattery.minValue', 'bodyBatteryLowestValue', 'bodyBatteryLow'))),
    stressAvg: int(num(pick(item, 'stress.avgLevel', 'averageStressLevel', 'avgStressLevel'))),
    steps: int(num(pick(item, 'movement.steps.value', 'movement.steps.count', 'movement.steps.total', 'totalSteps', 'steps'))),
  };
}

/** null でない値だけを target[date] に上書き */
export function mergeDaily(target, entry) {
  if (!entry?.date) return target;
  const cur = target[entry.date] ?? {};
  for (const [k, v] of Object.entries(entry)) if (k !== 'date' && v != null) cur[k] = v;
  if (Object.keys(cur).length) target[entry.date] = cur;
  return target;
}

/**
 * 既存の同期データに新しい取得分を統合する。
 * - アクティビティは id で重複排除（新しい取得分を優先）
 * - 日別データは日付ごとに上書き
 * - 古いものは keepDays 日より前を削除（Firestore の容量対策）
 */
export function mergeGarminData(existing, incoming, today, keepDays = 120) {
  const from = addDays(today, -keepDays);
  const acts = new Map((existing?.activities ?? []).map((a) => [a.id, a]));
  for (const a of incoming.activities ?? []) acts.set(a.id, a);
  const daily = { ...(existing?.daily ?? {}) };
  for (const [d, v] of Object.entries(incoming.daily ?? {})) daily[d] = { ...(daily[d] ?? {}), ...v };
  for (const d of Object.keys(daily)) if (d < from) delete daily[d];
  return {
    version: 1,
    activities: [...acts.values()].filter((a) => a.date && a.date >= from).sort((a, b) => (a.startTimeLocal < b.startTimeLocal ? -1 : 1)),
    daily,
  };
}

/**
 * 項目名と型だけの一覧（値は出さない）。公開リポジトリの実行ログで応答の形を確認するため。
 */
export function schemaOf(obj, depth = 2, prefix = '') {
  if (Array.isArray(obj)) return obj.length ? schemaOf(obj[0], depth, `${prefix}[]`) : [`${prefix}[] (empty)`];
  if (obj === null || typeof obj !== 'object') return [`${prefix}: ${obj === null ? 'null' : typeof obj}`];
  if (depth < 0) return [`${prefix}: object`];
  return Object.keys(obj).sort().flatMap((k) => schemaOf(obj[k], depth - 1, prefix ? `${prefix}.${k}` : k));
}

// ---------------- アプリ側: ラン記録・体調判定への反映 ----------------

const RUN_PLAN_TYPES = ['easy', 'recovery', 'long', 'threshold', 'interval', 'race'];

/**
 * ランの種類を推定する。
 * - 名前に race / レース / 大会 → レース
 * - その日の計画があり、距離が予定の 60〜160% → 計画の種類（閾値走・インターバルなど）
 *   （予定と大きく違うランは、計画とは別のランとみなす: 例 予定 8km の閾値走の日の 3km ジョグ）
 * - 15km 以上 → ロング走、それ以外 → ジョグ
 * @param {{ distanceKm: number, name?: string }} act
 * @param {{ type: string, distanceKm: number } | null} planned その日の計画（調整後）
 */
export function inferRunType(act, planned = null) {
  if (act.eventType === 'race' || /race|レース|大会/i.test(act.name || '')) return 'race';
  // タイムトライアルの日: 5km 前後のアクティビティだけを全力の記録（レース）にする。
  // アップ・ダウン込みの1本（9km など）は全力の区間がわからないのでジョグ扱い（タイムは手で直せる）
  if (planned?.tt) return act.distanceKm >= 4.5 && act.distanceKm <= 5.8 ? 'race' : 'easy';
  if (planned && RUN_PLAN_TYPES.includes(planned.type) && planned.distanceKm > 0) {
    const ratio = act.distanceKm / planned.distanceKm;
    if (ratio >= 0.6 && ratio <= 1.6) return planned.type;
  }
  return act.distanceKm >= 15 ? 'long' : 'easy';
}

/** Garmin のランをアプリのラン記録の入力形式に変換する */
export function activityToRunInput(act, planned = null) {
  const type = inferRunType(act, planned);
  return {
    date: act.date,
    type,
    distanceKm: act.distanceKm,
    durationSec: act.movingSec && act.durationSec && act.movingSec < act.durationSec * 0.98 ? act.movingSec : act.durationSec,
    avgHr: act.avgHr,
    maxHr: act.maxHr != null && act.avgHr != null && act.maxHr < act.avgHr ? null : act.maxHr,
    rpe: null,
    fatigue: null,
    painLevel: 0,
    note: '',
    source: 'garmin',
    externalId: `garmin:${act.id}`,
  };
}

/**
 * Garmin の日別データから体調の注意点を出す。
 * - HRV が自分のベースラインより低い / ステータスが LOW・POOR
 * - 安静時心拍が直近7日平均より 7 拍以上高い
 * - Body Battery の最高値が 30 未満（回復しきれていない）
 */
export function garminSignals(daily, today) {
  const d = daily?.[today] ?? null;
  const out = [];
  if (!d) return out;
  const st = String(d.hrvStatus || '').toUpperCase();
  if (st === 'POOR' || st === 'LOW' || (d.hrv != null && d.hrvBaselineLow != null && d.hrv < d.hrvBaselineLow)) {
    out.push({ level: 'caution', text: `昨夜のHRV（${d.hrv ?? '-'}ms）がふだんより低めです。疲労が残っている可能性があります。` });
  }
  const prev = [1, 2, 3, 4, 5, 6, 7].map((i) => daily[addDays(today, -i)]?.restingHr).filter((v) => v != null);
  const base = d.restingHr7d ?? (prev.length >= 3 ? prev.reduce((a, b) => a + b, 0) / prev.length : null);
  if (d.restingHr != null && base != null && d.restingHr - base >= 7) {
    out.push({ level: 'caution', text: `安静時心拍が ${d.restingHr} 拍と、ふだん（約 ${Math.round(base)} 拍）より高めです。体調の変化に注意しましょう。` });
  }
  if (d.bodyBatteryHigh != null && d.bodyBatteryHigh < 30) {
    out.push({ level: 'caution', text: `Body Battery が最高 ${d.bodyBatteryHigh} までしか回復していません。強度を落としましょう。` });
  }
  return out;
}
