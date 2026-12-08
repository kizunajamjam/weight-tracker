// アプリの初期設定値と列挙定義（UI に依存しない）

export const HALF_MARATHON_KM = 21.0975;

export const DEFAULT_SETTINGS = Object.freeze({
  race: {
    name: 'ハーフマラソン',
    date: '2027-01-31',
    distanceKm: HALF_MARATHON_KM,
    targetTimeSec: 90 * 60, // 1:30:00 切り
  },
  body: {
    heightCm: 169,
    targetWeight: 65.0,
    defaultStartWeight: 70.0,
  },
  // 減量計画（ユーザー希望値: 最初の1か月 -5.0kg（水分を含む）、その後は大会まで維持）
  // milestones は起動時（移行時）に開始日・開始体重から生成する
  weightPlan: {
    desiredSteps: [
      { months: 1, lossKg: 5.0 },
      { months: 1, lossKg: 0 },
    ],
    desiredVersion: 2,  // 希望値を変えたら上げる（希望の計画を使っている人の計画を作り直す）
    milestones: [],     // [{ date, weight }]
    source: 'desired',  // 'desired' | 'safe' | 'custom'
  },
  training: {
    runsPerWeek: 4,
    optionalRunsPerWeek: 1,
    // 曜日割当（0=日…6=土）
    weekdays: { quality: 2, easy1: 3, easy2: 5, long: 6, optional: 0 },
    adaptivePace: true, // 練習ペースを今の走力に合わせる
    weekdayMaxKm: 10, // 平日（月〜金）に走れる最大の距離（null は制限なし）。平日の予定はこれより長くしない
    longKm: 20, // 土日のロング走を毎週この距離にする（null は計画どおり。回復週は8割、調整期・大会週は計画どおり）
    prefsVersion: 1, // 上の既定値を変えたら上げる（まだ選んでいない人に新しい既定値を入れる）
    followActual: true, // 週の距離を、前の週の実績に合わせて減らす（false なら計画どおりの距離）
    progression: 'aggressive', // 週の距離の増やし方: 'aggressive'（調子がいい週は +30%）/ 'standard'（+20%）
    maxHr: null,        // 最大心拍（未設定ならランの記録から推定）
  },
  nutrition: {
    maintenanceKcalPerKg: 33, // 運動を除いた維持カロリーの目安（kcal/kg）
    deficitKcal: 500,         // 1日あたりの目標カロリー赤字（自動がオフのとき）
    deficitAuto: true,        // 減量計画のペースからカロリー赤字を自動で決める
    maxDeficitKcal: 700,      // 自動のときの上限（これ以上は練習の質が落ちやすい）
    stepsBonus: false,        // 多く歩いた日に目標カロリーを増やす（少なかった日に減らすのは常に）
    conservative: true,       // 推定の食事は悲観的に見積もる（食塩・脂質・カロリーは多め、タンパク質・炭水化物は少なめ）
    proteinGPerKg: 2.0,
    fatGPerKg: 0.8,
    saltMaxG: 7.5,
  },
});

// ランニング／練習の種類
export const RUN_TYPES = Object.freeze({
  easy:      { label: 'イージージョグ', short: 'ジョグ',   color: '#15803d', hard: false, defaultRpe: 3 },
  recovery:  { label: 'リカバリーラン', short: 'リカバリー', color: '#0f766e', hard: false, defaultRpe: 2 },
  long:      { label: 'ロング走',       short: 'ロング',   color: '#1d4ed8', hard: true,  defaultRpe: 5 },
  threshold: { label: '閾値走',         short: '閾値',     color: '#b45309', hard: true,  defaultRpe: 7 },
  interval:  { label: 'インターバル',   short: 'インター', color: '#b91c1c', hard: true,  defaultRpe: 8 },
  race:      { label: 'レース',         short: 'レース',   color: '#7e22ce', hard: true,  defaultRpe: 9 },
  other:     { label: 'その他',         short: 'その他',   color: '#475569', hard: false, defaultRpe: 4 },
});

// 計画に置ける種類（ラン種別 + 休養）
export const PLAN_TYPES = Object.freeze({
  ...RUN_TYPES,
  rest: { label: '休養日', short: '休養', color: '#64748b', hard: false, defaultRpe: 0 },
  soccer: { label: 'サッカー', short: 'サッカー', color: '#115e59', hard: true, defaultRpe: 7 },
});

export const SKIP_REASONS = Object.freeze({
  sick: '体調不良',
  pain: '痛み・違和感',
  fatigue: '疲労',
  time: '時間がない',
  weather: '天候',
  adjusted: '計画調整',
  other: 'その他',
});

export const PAIN_LEVELS = Object.freeze([
  { value: 0, label: 'なし' },
  { value: 1, label: '違和感' },
  { value: 2, label: '痛み' },
  { value: 3, label: '強い痛み' },
]);

export const PAIN_LOCATIONS = Object.freeze({
  foot: '足裏・足首',
  shin: 'すね',
  calf: 'ふくらはぎ',
  achilles: 'アキレス腱',
  knee: '膝',
  hamstring: 'ハムストリングス',
  thigh: '太もも前',
  hip: '股関節・お尻',
  back: '腰',
  other: 'その他',
});
