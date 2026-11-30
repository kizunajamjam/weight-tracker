// 疲労・怪我リスクの評価と練習調整の提案（純粋関数）
// 第1段階ではラン記録（RPE・疲労度・痛み）と練習負荷から判定する。
// 第2段階で毎日のコンディション記録（睡眠・筋肉痛など）を recoveryLogs として追加できる設計。
import { addDays } from './date.js';
import { RUN_TYPES, PAIN_LOCATIONS } from './config.js';
import { consecutiveRunDays, acuteChronicRatio } from './running.js';

export const READINESS_LEVELS = Object.freeze({
  good:    { label: '良好',     icon: '🟢', tone: 'good' },
  caution: { label: '注意',     icon: '🟡', tone: 'warn' },
  rest:    { label: '休養推奨', icon: '🔴', tone: 'danger' },
});

/**
 * @param {object} p
 * @param {Array} p.runs
 * @param {string} p.today
 * @param {number|null} [p.weightLossPctPerWeek] 減量ペース（%/週）
 * @param {Array} [p.recoveryLogs] 将来拡張: [{date, sleepHours, sleepQuality, fatigue, soreness, pain, condition}]
 */
export function assessReadiness({ runs, today, weightLossPctPerWeek = null, recoveryLogs = [] }) {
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
    raise('caution');
    reasons.push({ tone: 'warn', text: `直近1週間の練習負荷が普段の ${acwr} 倍です。急な増加は怪我のリスクが高まります。` });
  }

  // 減量ペース
  // 減量ペースは注意喚起のみ（これだけで練習を軽くする判定にはしない）
  if (weightLossPctPerWeek != null && weightLossPctPerWeek > 1.0) {
    reasons.push({ tone: 'warn', text: '減量ペースが速すぎます。エネルギー不足は疲労・怪我の原因になります。' });
  }

  // 将来: 日々のコンディション記録
  const log = recoveryLogs.find((l) => l.date === today);
  if (log) {
    if (log.sleepHours != null && log.sleepHours < 5.5) { raise('caution'); reasons.push({ tone: 'warn', text: '睡眠不足です。強度を落としましょう。' }); }
    if ((log.fatigue ?? 0) >= 4) { raise('caution'); reasons.push({ tone: 'warn', text: '起床時の疲労感が強めです。' }); }
    if ((log.pain ?? 0) >= 2) { raise('rest'); reasons.push({ tone: 'danger', text: '痛みがあります。休養を優先しましょう。' }); }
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
  if (type === 'rest' || type === 'race') return null;
  if (readiness.level === 'rest') {
    return {
      to: { type: 'rest', distanceKm: 0, title: '休養日', detail: 'ストレッチ・散歩程度。痛みが続く場合は無理をしない' },
      reason: '疲労・痛みのため休養を推奨',
    };
  }
  const hard = ['interval', 'threshold', 'long'].includes(type);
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
