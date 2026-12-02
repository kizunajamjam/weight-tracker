// 疲労・怪我リスクの評価と練習調整の提案（純粋関数）
// ラン記録（RPE・疲労度・痛み）、練習負荷、毎日のコンディション記録（睡眠・疲労感・筋肉痛・痛み・体調）から判定する。
import { addDays } from './date.js';
import { RUN_TYPES, PAIN_LOCATIONS } from './config.js';
import { consecutiveRunDays, acuteChronicRatio } from './running.js';
import { garminSignals } from './garmin.js';

export const READINESS_LEVELS = Object.freeze({
  good:    { label: '良好',     icon: 'dot', tone: 'good' },
  caution: { label: '注意',     icon: 'dot', tone: 'warn' },
  rest:    { label: '休養推奨', icon: 'dot', tone: 'danger' },
});

/**
 * @param {object} p
 * @param {Array} p.runs
 * @param {string} p.today
 * @param {number|null} [p.weightLossPctPerWeek] 減量ペース（%/週）
 * @param {object} [p.recovery] 毎日のコンディション { 'YYYY-MM-DD': { sleepHours, sleepQuality, fatigue, soreness, painLevel, painLocation, condition } }
 */
export function assessReadiness({ runs, today, weightLossPctPerWeek = null, plannedLossPctPerWeek = null, recovery = {}, garminDaily = null, weekCapKm = null }) {
  const reasons = [];
  let level = 'good';
  const raise = (lv) => { if (lv === 'rest' || (lv === 'caution' && level === 'good')) level = lv; };

  const recent = runs
    .filter((r) => r.date <= today && r.date >= addDays(today, -3))
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  // 痛み（直近3日以内の最新の記録を優先）
  const painRun = recent.find((r) => (r.painLevel ?? 0) > 0);
  if (painRun) {
    const where = PAIN_LOCATIONS[painRun.painLocation] ?? '';
    if (painRun.painLevel >= 2) {
      raise('rest');
      reasons.push({ tone: 'danger', text: `${painRun.date} に${where ? `${where}の` : ''}痛みの記録があります。痛みが引くまで休養またはごく軽い運動にしましょう。続く場合は医療機関へ。` });
    } else {
      raise('caution');
      reasons.push({ tone: 'warn', text: `${painRun.date} に${where ? `${where}の` : ''}違和感の記録があります。ポイント練習はジョグに変更を検討してください。` });
    }
  }

  // 疲労度（1〜5）
  const last2 = recent.filter((r) => r.date >= addDays(today, -2));
  const fatigued = last2.filter((r) => (r.fatigue ?? 0) >= 4);
  if (fatigued.some((r) => r.fatigue >= 5) || fatigued.length >= 2) {
    raise('rest');
    reasons.push({ tone: 'danger', text: '強い疲労が続いています。今日は休養かリカバリーランにしましょう。' });
  } else if (fatigued.length === 1) {
    raise('caution');
    reasons.push({ tone: 'warn', text: '疲労度が高めです。強度を落として様子を見ましょう。' });
  }

  // 直近3日のハードな練習
  const hard = recent.filter((r) => (r.rpe ?? 0) >= 8 || RUN_TYPES[r.type]?.hard && r.type !== 'long');
  if (hard.length >= 2) {
    raise('caution');
    reasons.push({ tone: 'warn', text: '直近3日でハードな練習が2回以上あります。今日は軽めにしましょう。' });
  }

  // 連続ラン日数
  const streak = consecutiveRunDays(runs, today);
  if (streak >= 4) {
    raise('caution');
    reasons.push({ tone: 'warn', text: `${streak}日連続で走っています。休養日を入れましょう。` });
  }

  // 急性:慢性 負荷比
  const acwr = acuteChronicRatio(runs, today);
  if (acwr != null && acwr > 1.5) {
    // 休み明けなどで「普段」が少ないと倍率は大きくなる。直近7日の距離が、アプリが決めた今週の上限（無理なく増やせる量）以内なら、
    // 計画どおりの増やし方なので注意にはしない（脚の違和感にだけ気をつける）
    const acuteKm = runs.filter((r) => r.date > addDays(today, -7) && r.date <= today).reduce((s, r) => s + (r.distanceKm || 0), 0);
    if (weekCapKm != null && acuteKm <= weekCapKm * 1.1) {
      reasons.push({ tone: 'muted', text: '走る量を増やしている途中です。計画どおりの増やし方なので大丈夫。すね・ふくらはぎ・足の違和感には早めに気づけるように。' });
    } else {
      raise('caution');
      reasons.push({ tone: 'warn', text: `直近1週間の練習負荷が普段の ${acwr} 倍です。急な増加は怪我のリスクが高まります。` });
    }
  }

  // 減量ペース
  // 減量ペースは注意喚起のみ（これだけで練習を軽くする判定にはしない）
  if (weightLossPctPerWeek != null && weightLossPctPerWeek > 1.0) {
    // 自分で決めた計画どおりなら、注意だけ（計画より速いときは警告）
    if (plannedLossPctPerWeek != null && weightLossPctPerWeek <= plannedLossPctPerWeek + 0.3) reasons.push({ tone: 'muted', text: '減量は計画どおり（速めのペース）。きつい練習の日の糖質は削らないようにしましょう。' });
    else reasons.push({ tone: 'warn', text: '減量ペースが速すぎます。エネルギー不足は疲労・怪我の原因になります。' });
  }

  // 毎日のコンディション記録（今日の分。なければ昨日の分）
  const logDate = recovery[today] ? today : recovery[addDays(today, -1)] ? addDays(today, -1) : null;
  const log = logDate ? recovery[logDate] : null;
  const when = logDate === today ? '今朝' : '昨日';
  if (log) {
    if ((log.painLevel ?? 0) >= 2) {
      raise('rest');
      reasons.push({ tone: 'danger', text: `${when}の記録で${PAIN_LOCATIONS[log.painLocation] ? `${PAIN_LOCATIONS[log.painLocation]}に` : ''}痛みがあります。休養を優先し、続く場合は医療機関へ。` });
    } else if ((log.painLevel ?? 0) === 1) {
      raise('caution');
      reasons.push({ tone: 'warn', text: `${PAIN_LOCATIONS[log.painLocation] ? `${PAIN_LOCATIONS[log.painLocation]}に` : ''}違和感があります。ポイント練習は控えめに。` });
    }
    if ((log.condition ?? 5) <= 1) { raise('rest'); reasons.push({ tone: 'danger', text: '体調がかなり悪いようです。今日は休みましょう。' }); }
    else if ((log.condition ?? 5) === 2) { raise('caution'); reasons.push({ tone: 'warn', text: '体調が優れません。無理をせず軽めにしましょう。' }); }
    if ((log.fatigue ?? 0) >= 5) { raise('rest'); reasons.push({ tone: 'danger', text: '起床時の疲労感が非常に強いです。休養かごく軽いリカバリーに。' }); }
    else if ((log.fatigue ?? 0) === 4) { raise('caution'); reasons.push({ tone: 'warn', text: '起床時の疲労感が強めです。強度を落としましょう。' }); }
    if ((log.soreness ?? 0) >= 3) { raise('caution'); reasons.push({ tone: 'warn', text: '強い筋肉痛があります。ポイント練習は回復してからにしましょう。' }); }
    if (log.sleepHours != null && log.sleepHours < 5.5) { raise('caution'); reasons.push({ tone: 'warn', text: `睡眠が ${log.sleepHours} 時間と短めです。強度を落としましょう。` }); }
    else if ((log.sleepQuality ?? 5) <= 1) { raise('caution'); reasons.push({ tone: 'warn', text: '睡眠の質がかなり悪かったようです。様子を見ながら軽めに。' }); }
  }
  // 慢性的な睡眠不足（直近3日の平均）
  const sleeps = [0, 1, 2].map((i) => recovery[addDays(today, -i)]?.sleepHours).filter((v) => v != null);
  if (sleeps.length >= 3) {
    const avg = sleeps.reduce((a, b) => a + b, 0) / sleeps.length;
    if (avg < 6) { raise('caution'); reasons.push({ tone: 'warn', text: `直近3日の睡眠が平均 ${Math.round(avg * 10) / 10} 時間です。回復が追いつかず怪我のリスクが上がります。` }); }
  }

  // Garmin（HRV・安静時心拍・Body Battery）
  for (const g of garminSignals(garminDaily, today)) {
    raise(g.level);
    reasons.push({ tone: 'warn', text: g.text });
  }

  return { level, reasons, acwr, streak };
}

/**
 * 判定結果に応じて今日の予定の調整案を返す（調整不要なら null）。
 * 元の予定は残し、ユーザーが適用を選んだときだけ置き換える。
 */
export function suggestAdjustment(session, readiness) {
  if (!session || !readiness || readiness.level === 'good') return null;
  const { type, distanceKm } = session;
  if (type === 'rest' || (type === 'race' && !session.tt)) return null; // 大会は調整しない（タイムトライアルはする）
  if (readiness.level === 'rest') {
    return {
      to: { type: 'rest', distanceKm: 0, title: '休養日', detail: 'ストレッチ・散歩程度。痛みが続く場合は無理をしない' },
      reason: '疲労・痛みのため休養を推奨',
    };
  }
  const hard = ['interval', 'threshold', 'long'].includes(type) || (type === 'race' && session.tt);
  if (hard) {
    const km = Math.max(4, Math.round(distanceKm * 0.7));
    return {
      to: { type: 'easy', distanceKm: km, title: 'イージージョグ（調整）', detail: 'ポイント練習を軽いジョグに変更。体調が戻ったら後日に回す' },
      reason: '疲労のため強度と距離を下げる',
    };
  }
  const km = Math.max(3, Math.round(distanceKm * 0.8));
  if (km >= distanceKm) return null;
  return {
    to: { type: 'recovery', distanceKm: km, title: 'リカバリーラン（調整）', detail: 'かなりゆっくり。きつければ中止して休養' },
    reason: '疲労のため距離を短縮',
  };
}
