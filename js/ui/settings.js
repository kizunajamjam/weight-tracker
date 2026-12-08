// 大会・減量計画・連携・バックアップの設定（右上の⚙ の画面に表示）
import { STEP_BASELINE } from '../core/nutrition.js';
import { esc, showErrors, toast, fmtKg } from './dom.js';
import { icon } from './icons.js';
import { validateSettings } from '../core/validation.js';
import { parseDuration, fmtDuration, fmtPace } from '../core/running.js';
import { evaluatePlan, RATE_LEVELS } from '../core/weight.js';
import { formatYMD, formatShort } from '../core/date.js';
import { trainingZones, realisticGoal } from '../core/fitness.js';
import { openWeeklyReport } from './review.js';
import { termBtn } from '../core/glossary.js';
import { ValidationError } from '../data/repo.js';

// 設定画面は、グループ（大会・目標・食事 / 練習 / 連携 / アカウント・表示・データ）ごとに描く（index.html の各グループの中）

/** 大会・目標・食事 */
export function renderGoalSettings(root, ctx) {
  const st = ctx.repo.state;
  const s = st.settings;
  const ms = s.weightPlan.milestones;
  const ev = evaluatePlan(ms, { targetWeight: s.body.targetWeight });
  root.innerHTML = `
    <form class="card" data-form="settings" novalidate>
      <div class="card-title">大会・目標</div>
      <div class="field"><label>大会日</label><input type="date" name="raceDate" value="${esc(s.race.date)}"><div class="err" data-err="raceDate"></div></div>
      <div class="field"><label>目標タイム（時:分:秒）</label><input type="text" name="targetTime" inputmode="numeric" value="${esc(fmtDuration(s.race.targetTimeSec))}"><div class="err" data-err="targetTimeSec"></div>
        <div class="xsmall muted" data-pace>目標ペース ${fmtPace(s.race.targetTimeSec / s.race.distanceKm)}/km</div></div>
      <div class="field"><label class="row"><input type="checkbox" name="deficitAuto" ${s.nutrition.deficitAuto !== false ? 'checked' : ''}> 食事の目標を減量計画のペースに合わせる</label>
        <div class="xsmall muted">1日のカロリー赤字を計画の減り方から自動で決めます（上限 ${esc(s.nutrition.maxDeficitKcal ?? 700)}kcal）。</div></div>
      <div class="field"><label class="row"><input type="checkbox" name="conservative" ${s.nutrition.conservative !== false ? 'checked' : ''}> 推定の食事は悲観的に数える（おすすめ）</label>
        <div class="xsmall muted">推定（AI・手入力）は 食塩+20%・脂質とカロリー+10%・タンパク質−10%・炭水化物−5% で数えます。</div></div>
      <div class="field"><label class="row"><input type="checkbox" name="stepsBonus" ${s.nutrition.stepsBonus === true ? 'checked' : ''}> 多く歩いた日は目標カロリーを増やす</label>
        <div class="xsmall muted">オンにすると、${STEP_BASELINE.toLocaleString()}歩（ランの分を除く）より多い分の7割を目標に足します。少なかった日に減らすのは、オフでも同じです。</div></div>
      <div class="field" data-deficit-manual ${s.nutrition.deficitAuto !== false ? 'hidden' : ''}><label>1日の目標カロリー赤字 (kcal)</label><input type="number" name="deficitKcal" inputmode="numeric" step="50" value="${esc(s.nutrition.deficitKcal)}"><div class="err" data-err="deficitKcal"></div>
        <div class="xsmall muted">目安 300〜500kcal。糖質の下限は練習内容に応じて自動で確保します。</div></div>
      <div class="xsmall muted mb8">身長 ${esc(s.body.heightCm)}cm · 目標体重 ${fmtKg(s.body.targetWeight)}kg（下の「体重の目標」で変更できます）</div>
      <button class="btn btn-primary btn-block" type="submit">保存</button>
    </form>

    <div class="card" data-form="plan">
      <div class="card-title">減量計画（マイルストーン）</div>
      <div data-rows>${ms.map((m) => msRow(m)).join('')}</div>
      <div class="err small" data-err="milestones"></div>
      <div class="row mt8"><button class="btn btn-ghost btn-sm" data-act="add-ms">＋ 行を追加</button><span class="grow"></span><button class="btn btn-primary btn-sm" data-act="save-ms">計画を保存</button></div>
      ${ev.segments.map((g) => `<div class="xsmall mt4">${esc(formatYMD(g.from))}〜: 週 ${g.kgPerWeek}kg（${g.pctPerWeek}%）<span class="chip tone-${RATE_LEVELS[g.level].tone}">${RATE_LEVELS[g.level].label}</span></div>`).join('')}
      <div class="xsmall muted mt8">体重の 0.5〜0.8%/週 が走力を保ちやすい推奨範囲、1%/週 を超えると警告します。</div>
    </div>`;
  bindGoal(root, ctx);
}

/** 練習（ペース・心拍・攻めモード） */
export function renderTrainingSettings(root, ctx) {
  root.innerHTML = paceCard(ctx);
  bindTraining(root, ctx);
}

/** 連携（Garmin・iPhone の歩数） */
export function renderLinkSettings(root, ctx) {
  root.innerHTML = `${garminCard(ctx)}${healthCard(ctx)}`;
  root.querySelector('[data-act="copy-uid"]')?.addEventListener('click', async () => {
    const v = root.querySelector('[data-uid]').value;
    try { await navigator.clipboard.writeText(v); toast('コピーしました'); } catch { root.querySelector('[data-uid]').select(); toast('選択した ID をコピーしてください'); }
  });
}

/** データ（レポート・書き出し・読み込み） */
export function renderDataSettings(root, ctx) {
  const st = ctx.repo.state;
  root.innerHTML = `
    <div class="card"><button class="link" data-act="open-report">先週のレポートを見る ›</button></div>
    <div class="card">
      <div class="card-title">データ</div>
      <div class="small mb8">Googleでログインしていれば、ラン・筋トレ・食事・コンディションの記録、練習計画、設定も体重と同じように他の端末と同期されます。念のためのバックアップとして書き出すこともできます。</div>
      <div class="btn-row"><button class="btn btn-ghost" data-act="export">書き出し（JSON）</button>
        <label class="btn btn-ghost">読み込み<input type="file" accept="application/json,.json" data-act="import" hidden></label></div>
      <div class="xsmall muted mt8">体重 ${Object.keys(st.weights).length}件 · ラン ${st.runs.length}件 · 食事 ${st.meals.length}件 · 筋トレ ${st.strength.length}件 · 体調 ${Object.keys(st.recovery).length}件 · 予定 ${st.planSessions.length}件${st.meta.updatedAt ? ` · 最終更新 ${esc(new Date(st.meta.updatedAt).toLocaleString('ja-JP'))}` : ''}</div>
    </div>`;
  bindData(root, ctx);
}

const GARMIN_GUIDE = 'https://github.com/kizunajamjam/weight-tracker/blob/master/docs/GARMIN_SETUP.md';

function paceCard(ctx) {
  const tz = trainingZones(ctx.repo.state, ctx.today());
  const t = ctx.repo.state.settings.training;
  const f = tz.fitness;
  const hr = tz.hr;
  const row = (label, z, k) => (z ? `<tr><td>${label}</td><td>${fmtPace(z[0])}〜${fmtPace(z[1])}/km</td>${hr ? `<td>${hr[k] ? `${hr[k][0]}〜${hr[k][1]}` : ''}</td>` : ''}</tr>` : '');
  return `<div class="card" data-form="pace">
    <div class="card-title">練習ペースの基準</div>
    ${f ? `<div class="small">今の実力: ハーフ換算 <strong>${fmtDuration(f.halfTimeSec)}</strong>（${fmtPace(f.racePaceSec)}/km）</div>
      <div class="xsmall muted">${esc(formatShort(f.basedOn.date))} の ${f.basedOn.distanceKm}km ${fmtDuration(f.basedOn.durationSec)}（直近8週の全力の記録 ${f.count}回のうち最高）から換算 · ${esc(formatShort(tz.asOf))} までのデータ</div>
      ${(() => { const g = realisticGoal(f, ctx.repo.state.settings.race.targetTimeSec, Math.floor(tz.daysToRace / 7)); return g ? `<div class="notice tone-ok">目標まで km あたり約${g.gapSecPerKm}秒。大会までの練習で縮む分を見込むと、<strong>${fmtDuration(g.timeSec)} 前後</strong>が現実的な目安です。目標タイムは上の「大会・目標」で変えられます。</div>` : ''; })()}`
      : '<div class="small muted">まだ全力の記録がありません。レースや5kmのタイムトライアルを種類「レース」、またはきつさ8以上で記録すると、ハーフのタイムに換算します。それまでは目標タイムからペースを計算します。</div>'}
    <table class="tbl mt8">${hr ? '<thead><tr><th></th><th>ペース</th><th>心拍（拍/分）</th></tr></thead>' : ''}<tbody>
      ${row('ジョグ', tz.zones.easy, 'easy')}${row('ロング走', tz.zones.long, 'long')}${row('閾値走', tz.zones.threshold, 'threshold')}${row('インターバル', tz.zones.interval, 'interval')}${row('大会ペース', tz.zones.race, 'race')}
    </tbody></table>
    ${tz.hrModel ? `<div class="xsmall muted mt4">${tz.hrModel.confirmed
      ? `${termBtn('lthr')} 心拍の基準: <strong>乳酸閾値の心拍（LTHR）${tz.hrModel.lthr.lthr}拍</strong>（${esc(formatShort(tz.hrModel.lthr.date))} の全力の記録 ${tz.hrModel.lthr.distanceKm}km の平均心拍から推定）。閾値走・大会ペースの強さを一番正確に表せる基準です。練習の心拍の目安・ジョグの判定・強度のバランス・時計の設定は、すべて下の同じゾーンを使います（ジョグ・ロング走＝Z2、閾値走＝Z4、インターバル＝Z5）。`
      : `<strong>心拍の基準はまだ決まっていません。</strong>これまでの最高心拍（${tz.hrBasis.maxHr}）は全力で走ったときのものではないため、本当の最大心拍より低い可能性が高く、心拍の目安には使っていません。<br>
         タイムトライアルやレースを<strong>時計で心拍つきで記録</strong>すると、その心拍から「乳酸閾値の心拍」を出して、心拍の目安・ジョグの判定・時計の心拍ゾーンを自動で決めます。それまでは、ペースの目安と「会話できるか」で判断してください（時計の心拍ゾーンの設定も、まだ変えなくて大丈夫です）。`}</div>` : ''}
    ${tz.watchZones ? `<details class="more mt8" data-hr-zones ${ctx.repo.state.meta.hrZonesSeen !== tz.hrModel.signature ? 'open' : ''}><summary class="small">${icon('watch')}時計の心拍ゾーンをアプリと同じにする</summary>
      <div class="xsmall">心拍ゾーンとは ${termBtn('hrZones')}</div>
      <div class="xsmall mt8">時計の心拍ゾーン（Z1〜Z5）とアプリの目安は、区切り方が違うとずれます（目安どおりに走っても時計では「Z3」になる、など）。次の値を Garmin Connect アプリに入れると、時計とアプリが同じになります。</div>
      <table class="tbl mt8"><thead><tr><th>ゾーン</th><th>心拍（拍/分）</th><th>アプリでは</th></tr></thead><tbody>
        ${tz.watchZones.map((z) => `<tr><td>Z${z.zone}</td><td>${z.from}〜${z.to}</td><td>${['回復', 'ジョグ・ロング走（楽）', '中間', '閾値走', 'インターバル・全力'][z.zone - 1]}</td></tr>`).join('')}
      </tbody></table>
      <ol class="how-steps xsmall mt8">
        <li>Garmin Connect アプリ →「︙（その他）」→「Garmin デバイス」→ Venu 4 →「ユーザー設定」→「心拍ゾーン」（名前は「心拍数ゾーン」などのことも）</li>
        <li>ゾーンの決め方を<strong>自分で入力（カスタム／BPM）</strong>にする。自動で変わる設定（自動検出）があればオフ</li>
        <li>各ゾーンの<strong>下限</strong>に、この5つの数字を入れる: <strong>Z1 ${tz.watchZones[0].from}・Z2 ${tz.watchZones[1].from}・Z3 ${tz.watchZones[2].from}・Z4 ${tz.watchZones[3].from}・Z5 ${tz.watchZones[4].from}</strong></li>
        <li>時計と同期する。走るときは、ジョグ・ロング走は時計の <strong>Z2</strong>、閾値走は <strong>Z4</strong> を目安に</li>
      </ol>
      ${ctx.repo.state.meta.hrZonesSeen !== tz.hrModel.signature ? `<button class="btn btn-primary btn-sm mt8" data-act="hr-zones-done" data-sig="${tz.hrModel.signature}">✓ 時計に入れた</button>` : `<div class="xsmall mt8">${icon('done')}時計に設定済み</div>`}
      <div class="xsmall muted mt4">基準が更新されると（全力の記録が増えたときなど）、ホームでお知らせします。そのときは時計の設定も合わせて直してください。</div>
    </details>` : ''}
    <div class="field mt8"><label for="set-wdmax">平日に走れる距離</label>
      <select id="set-wdmax" name="weekdayMaxKm">${[['', '制限なし'], ['6', '6km まで'], ['8', '8km まで'], ['10', '10km まで'], ['12', '12km まで'], ['15', '15km まで']].map(([v, l]) => `<option value="${v}" ${String(t.weekdayMaxKm ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="xsmall muted">月〜金の予定をこの距離までにします（ポイント練習はアップ・ダウンを短く）。サッカーで平日に移った予定も同じです。</div></div>
    <div class="field mt8"><label for="set-longkm">ロング走の距離</label>
      <select id="set-longkm" name="longKm">${[['', '計画どおり（13→18km に増やす）'], ['16', '毎週 16km'], ['18', '毎週 18km'], ['20', '毎週 20km'], ['22', '毎週 22km']].map(([v, l]) => `<option value="${v}" ${String(t.longKm ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="xsmall muted">土日のロング走だけこの距離。土日にサッカーがある週は、試合がロング走の代わり（平日に移さない）。週の距離を減らすときもそのままで、ほかのランを短くする。回復週は8割、大会前2週は計画どおり。</div></div>
    <label class="row small mt8"><input type="checkbox" name="followActual" ${t.followActual !== false ? 'checked' : ''}> 週の距離を、前の週の実績に合わせて減らす（ケガの予防）</label>
    <div class="xsmall muted">オフにすると、計画どおりの距離になります（急に増えるので、痛みが出たらオンに戻してください）。</div>
    <label class="row small mt8"><input type="checkbox" name="aggressive" ${t.progression !== 'standard' ? 'checked' : ''}> ${icon('fire')}攻めモード（調子がいい週は距離を多めに増やす）</label>${termBtn('aggressive')}
    <div class="xsmall muted">前の週を予定どおりこなし、疲れや痛みのサインがなければ、週の距離を +30%（最大 +8km）まで増やします。サインがあれば +20%、痛みがあれば +10%。</div>
    <label class="row small mt8"><input type="checkbox" name="adaptivePace" ${t.adaptivePace !== false ? 'checked' : ''}> 実力が目標より遅いときは練習ペースを遅めにする（おすすめ）</label>
    <div class="xsmall muted">今の実力が目標より遅いときだけ、練習ペースを遅めにします（目標タイム ${fmtDuration(ctx.repo.state.settings.race.targetTimeSec)} のペースより速くはしません）。大会ペース走は常に目標ペースです。</div>
  </div>`;
}

const HEALTH_GUIDE = 'https://github.com/kizunajamjam/weight-tracker/blob/master/docs/HEALTH_STEPS_SETUP.md';

function healthCard(ctx) {
  const h = ctx.repo.health ?? {};
  const days = Object.keys(h.data?.steps ?? {}).length;
  return `<div class="card">
    <div class="card-title">iPhone ヘルスケア（歩数）</div>
    ${h.syncedAt
      ? `<div class="notice tone-good">受信中（最終 ${esc(new Date(h.syncedAt).toLocaleString('ja-JP'))}・${days}日分）</div>`
      : '<div class="small muted">未設定です。iPhone の「ショートカット」から、ウォッチをつけていない時間も含めた歩数を送れます（1日2回の自動送信）。</div>'}
    <div class="mt8"><a class="link" href="${HEALTH_GUIDE}" target="_blank" rel="noopener">設定手順を見る ›</a></div>
  </div>`;
}

function garminCard(ctx) {
  const g = ctx.repo.garmin ?? {};
  const uid = ctx.uid?.();
  const acts = g.data?.activities?.length ?? 0;
  const days = Object.keys(g.data?.daily ?? {}).length;
  const imported = ctx.repo.state.runs.filter((r) => r.externalId?.startsWith('garmin:')).length;
  let status;
  if (g.error === 'auth') status = '<div class="notice tone-danger">Garmin のキーが無効か期限切れです。Garmin Connect でキーを作り直し、GitHub の GARMIN_API_KEY を更新してください。</div>';
  else if (g.error) status = '<div class="notice tone-warn">前回の同期で Garmin からデータを取得できませんでした。しばらくすると自動で再試行されます。</div>';
  else if (g.syncedAt) status = `<div class="notice tone-good">同期中（最終 ${esc(new Date(g.syncedAt).toLocaleString('ja-JP'))}）</div>`;
  else status = '<div class="small muted">未設定です。設定すると、Garmin のラン・睡眠・HRV・安静時心拍・Body Battery が自動で取り込まれます（30分〜2時間おき）。</div>';
  return `<div class="card">
    <div class="card-title">Garmin 連携</div>
    ${status}
    ${g.syncedAt ? `<div class="xsmall muted mt8">取得済み: アクティビティ ${acts}件 · 日別データ ${days}日分 · 取り込んだラン ${imported}件</div>` : ''}
    <div class="mt8"><a class="link" href="${GARMIN_GUIDE}" target="_blank" rel="noopener">設定手順を見る ›</a></div>
    ${uid ? `<div class="field mt8"><label>あなたのユーザーID（GitHub の FIREBASE_UID に登録）</label>
        <div class="row"><input type="text" readonly value="${esc(uid)}" data-uid class="grow"><button class="btn btn-ghost btn-sm" data-act="copy-uid">コピー</button></div></div>`
      : '<div class="xsmall muted mt8">ユーザーIDを表示するには、「アカウント・表示・データ」の「Googleでログイン」からログインしてください。</div>'}
  </div>`;
}

function msRow(m) {
  return `<div class="inline-fields mb8" data-ms>
    <input type="date" name="msDate" value="${esc(m.date)}" aria-label="日付">
    <input type="number" name="msWeight" inputmode="decimal" step="0.1" value="${esc(m.weight == null ? '' : fmtKg(m.weight))}" aria-label="体重">
    <button class="icon-btn" data-act="del-ms" style="flex:0" aria-label="削除">✕</button></div>`;
}

function bindGoal(root, ctx) {
  const form = root.querySelector('[data-form="settings"]');
  form.targetTime.addEventListener('input', () => {
    const t = parseDuration(form.targetTime.value);
    root.querySelector('[data-pace]').textContent = t ? `目標ペース ${fmtPace(t / ctx.repo.settings.race.distanceKm)}/km` : '形式: 1:29:59';
  });
  form.deficitAuto.addEventListener('change', () => { root.querySelector('[data-deficit-manual]').hidden = form.deficitAuto.checked; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const res = validateSettings({ raceDate: form.raceDate.value, targetTimeSec: parseDuration(form.targetTime.value), deficitKcal: form.deficitKcal.value, deficitAuto: form.deficitAuto.checked });
    showErrors(form, res.errors);
    if (!res.ok) { toast(Object.values(res.errors)[0]); return; }
    const v = res.value;
    const { raceChanged } = ctx.repo.updateSettings({ race: { date: v.raceDate, targetTimeSec: v.targetTimeSec }, nutrition: { deficitAuto: v.deficitAuto, conservative: form.conservative.checked, stepsBonus: form.stepsBonus.checked, ...(v.deficitKcal != null ? { deficitKcal: v.deficitKcal } : {}) } });
    toast('設定を保存しました');
    if (raceChanged && confirm('大会日または目標タイムが変わりました。練習計画（未着手分）を作り直しますか？')) ctx.repo.regeneratePlan();
  });

  const planBox = root.querySelector('[data-form="plan"]');
  const rows = planBox.querySelector('[data-rows]');
  planBox.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add-ms') {
      const last = [...rows.querySelectorAll('[data-ms]')].at(-1);
      rows.insertAdjacentHTML('beforeend', msRow({ date: last?.querySelector('[name="msDate"]').value ?? '', weight: Number(last?.querySelector('[name="msWeight"]').value) || null }));
    } else if (act === 'del-ms') {
      e.target.closest('[data-ms]').remove();
    } else if (act === 'save-ms') {
      const ms = [...rows.querySelectorAll('[data-ms]')].map((r) => ({ date: r.querySelector('[name="msDate"]').value, weight: r.querySelector('[name="msWeight"]').value }));
      try { ctx.repo.setWeightPlan(ms, 'custom'); toast('減量計画を保存しました'); } catch (err) {
        planBox.querySelector('[data-err="milestones"]').textContent = err instanceof ValidationError ? err.message : '保存に失敗しました';
      }
    }
  });

}

function bindTraining(root, ctx) {
  const paceBox = root.querySelector('[data-form="pace"]');
  paceBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act="hr-zones-done"]');
    if (b) { ctx.repo.markHrZonesSeen(b.dataset.sig); toast('時計の心拍ゾーンを設定済みにしました'); }
  });
  paceBox.querySelector('[name="weekdayMaxKm"]').addEventListener('change', (e) => {
    ctx.repo.setWeekdayMaxKm(e.target.value || null);
    toast(e.target.value ? `平日の予定を ${e.target.value}km までにしました` : '平日の距離の制限をなくしました');
  });
  paceBox.querySelector('[name="longKm"]').addEventListener('change', (e) => {
    ctx.repo.setLongKm(e.target.value || null);
    toast(e.target.value ? `ロング走を毎週 ${e.target.value}km にしました` : 'ロング走を計画どおりにしました');
  });
  paceBox.querySelector('[name="followActual"]').addEventListener('change', (e) => {
    ctx.repo.setFollowActual(e.target.checked);
    toast(e.target.checked ? '実績に合わせて距離を減らします' : '計画どおりの距離にしました');
  });
  paceBox.querySelector('[name="aggressive"]').addEventListener('change', (e) => {
    ctx.repo.updateSettings({ training: { progression: e.target.checked ? 'aggressive' : 'standard' } });
    toast('保存しました');
  });
  paceBox.querySelector('[name="adaptivePace"]').addEventListener('change', () => {
    ctx.repo.updateSettings({ training: { adaptivePace: paceBox.querySelector('[name="adaptivePace"]').checked } });
    toast('保存しました');
  });

}

function bindData(root, ctx) {
  root.querySelector('[data-act="open-report"]').addEventListener('click', () => openWeeklyReport(ctx));
  root.querySelector('[data-act="export"]').addEventListener('click', () => {
    const blob = new Blob([ctx.repo.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `weight-tracker-condition-${ctx.today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  root.querySelector('[data-act="import"]').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('ラン記録・計画・設定を読み込んだデータで置き換え、体重記録は追加・上書きします。よろしいですか？')) return;
    try { ctx.repo.importJSON(await file.text()); toast('読み込みました'); } catch (err) { toast(err.message); }
  });
}
