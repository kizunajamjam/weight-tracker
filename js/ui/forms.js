// 入力フォーム（ラン記録・体重・予定編集・中止理由）。各画面から共通で使う。
import { esc, openSheet, showErrors, bindSeg, segHtml, toast } from './dom.js';
import { icon } from './icons.js';
import { termBtn } from '../core/glossary.js';
import { RUN_TYPES, PLAN_TYPES, PAIN_LEVELS, PAIN_LOCATIONS, SKIP_REASONS } from '../core/config.js';
import { fmtPace, paceSecPerKm, fmtDuration } from '../core/running.js';
import { formatMD } from '../core/date.js';
import { ValidationError } from '../data/repo.js';

function handle(fn, root) {
  try { fn(); return true; } catch (e) {
    if (e instanceof ValidationError) { showErrors(root, e.errors); toast(e.message, 'error'); }
    else { console.error(e); toast(e.message || '保存に失敗しました', 'error'); }
    return false;
  }
}

const segVal = (root, name) => root.querySelector(`[data-seg="${name}"]`)?.dataset.value ?? '';

// ---------------- ラン記録 ----------------
/**
 * @param {object} ctx { repo, today }
 * @param {object} opts { run?: 既存記録（編集）, session?: 予定から記録 }
 */
export function openRunForm(ctx, { run = null, session = null, date = null } = {}) {
  const today = ctx.today();
  const eff = session?.adjustment?.applied ? { ...session, ...session.adjustment.to } : session;
  const v = run ?? {
    date: [session?.date, date].find((d) => d && d <= today) ?? today,
    type: eff && RUN_TYPES[eff.type] ? eff.type : 'easy',
    distanceKm: eff?.distanceKm || '',
    durationSec: null, avgHr: '', maxHr: '', rpe: '', fatigue: '', painLevel: 0, painLocation: '', note: '',
  };
  const h = v.durationSec ? Math.floor(v.durationSec / 3600) : '';
  const m = v.durationSec ? Math.floor((v.durationSec % 3600) / 60) : '';
  const s = v.durationSec ? v.durationSec % 60 : '';
  const typeOpts = Object.entries(RUN_TYPES).map(([value, t]) => ({ value, label: t.short }));
  const body = `
    <form novalidate>
      ${session ? `<div class="notice tone-info" style="margin:0 0 12px">予定: ${esc(eff.title)} ${eff.distanceKm ? `${eff.distanceKm}km` : ''}</div>` : ''}
      <div class="field"><label>日付</label><input type="date" name="date" value="${esc(v.date)}" max="${today}"><div class="err" data-err="date"></div></div>
      <div class="field"><span class="lbl">種類</span>${segHtml('type', typeOpts, v.type)}<div class="err" data-err="type"></div></div>
      <div class="inline-fields">
        <div class="field"><label>距離 (km)</label><input type="number" name="distanceKm" inputmode="decimal" step="0.01" min="0" value="${esc(v.distanceKm)}" placeholder="8.0"><div class="err" data-err="distanceKm"></div></div>
        <div class="field"><label>時間 (時:分:秒)</label>
          <div class="dur"><input type="number" name="dh" inputmode="numeric" min="0" max="12" value="${esc(h)}" placeholder="0"><span>:</span>
          <input type="number" name="dm" inputmode="numeric" min="0" max="59" value="${esc(m)}" placeholder="45"><span>:</span>
          <input type="number" name="ds" inputmode="numeric" min="0" max="59" value="${esc(s)}" placeholder="00"></div>
          <div class="err" data-err="durationSec"></div></div>
      </div>
      <div class="small muted mb8">平均ペース: <strong data-pace>--</strong> /km</div>
      <div class="field"><span class="lbl">きつさ (RPE 1=楽 〜 10=限界)${termBtn('rpe')}</span>${segHtml('rpe', Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: i + 1 })), v.rpe, { compact: true, toggle: true })}<div class="err" data-err="rpe"></div></div>
      <div class="field"><span class="lbl">疲労度 (1=元気 〜 5=疲労困憊)</span>${segHtml('fatigue', [1, 2, 3, 4, 5].map((n) => ({ value: n, label: n })), v.fatigue, { compact: true, toggle: true })}<div class="err" data-err="fatigue"></div></div>
      <div class="field"><span class="lbl">痛み・違和感</span>${segHtml('painLevel', PAIN_LEVELS, v.painLevel ?? 0)}
        <select name="painLocation" class="mt8" ${(v.painLevel ?? 0) > 0 ? '' : 'hidden'}>
          <option value="">部位を選択</option>
          ${Object.entries(PAIN_LOCATIONS).map(([k, l]) => `<option value="${k}" ${v.painLocation === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}
        </select><div class="err" data-err="painLevel"></div><div class="err" data-err="painLocation"></div></div>
      <details class="more" ${v.avgHr || v.maxHr || v.note ? 'open' : ''}><summary>＋ 心拍・メモ</summary>
        <div class="inline-fields mt8">
          <div class="field"><label>平均心拍</label><input type="number" name="avgHr" inputmode="numeric" value="${esc(v.avgHr ?? '')}" placeholder="150"><div class="err" data-err="avgHr"></div></div>
          <div class="field"><label>最大心拍（任意）</label><input type="number" name="maxHr" inputmode="numeric" value="${esc(v.maxHr ?? '')}" placeholder="172"><div class="err" data-err="maxHr"></div></div>
        </div>
        <div class="field"><label>メモ</label><textarea name="note" maxlength="500" placeholder="コース・天候・感想など">${esc(v.note ?? '')}</textarea><div class="err" data-err="note"></div></div>
      </details>
      <div class="btn-row">
        ${run ? '<button type="button" class="btn btn-danger" data-act="delete">削除</button>' : ''}
        <button type="submit" class="btn btn-primary">${run ? '更新' : '保存'}</button>
      </div>
    </form>`;

  openSheet(run ? 'ランを編集' : 'ランを記録', body, (root, close) => {
    const f = root.querySelector('form');
    root.querySelectorAll('[data-seg]').forEach((seg) => bindSeg(seg, () => {
      if (seg.dataset.seg === 'painLevel') f.painLocation.hidden = seg.dataset.value === '0' || !seg.dataset.value;
    }));
    const dur = () => {
      const [hh, mm, ss] = [f.dh.value, f.dm.value, f.ds.value];
      if (!hh && !mm && !ss) return null;
      return (+hh || 0) * 3600 + (+mm || 0) * 60 + (+ss || 0);
    };
    const updatePace = () => {
      const p = paceSecPerKm(parseFloat(f.distanceKm.value), dur());
      root.querySelector('[data-pace]').textContent = p ? fmtPace(p) : '--';
    };
    f.addEventListener('input', updatePace);
    updatePace();
    root.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
      if (confirm('このラン記録を削除しますか？')) { ctx.repo.deleteRun(run.id); close(); toast('削除しました'); }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = {
        date: f.date.value,
        type: segVal(root, 'type'),
        distanceKm: f.distanceKm.value,
        durationSec: dur(),
        avgHr: f.avgHr.value, maxHr: f.maxHr.value,
        rpe: segVal(root, 'rpe'), fatigue: segVal(root, 'fatigue'),
        painLevel: segVal(root, 'painLevel') || 0, painLocation: f.painLocation.value,
        note: f.note.value,
        planSessionId: run?.planSessionId ?? session?.id ?? null,
      };
      const ok = handle(() => {
        if (run) ctx.repo.updateRun(run.id, { ...run, ...input });
        else ctx.repo.addRun(input);
      }, root);
      if (ok) {
        close();
        toast(run ? '更新しました' : 'ランを記録しました');
        if (!run && input.painLevel >= 2) setTimeout(() => toast('痛みがある場合は無理をせず休養を優先しましょう'), 2700);
      }
    });
  });
}

// ---------------- 体重 ----------------
export function openWeightForm(ctx, { date = null } = {}) {
  const today = ctx.today();
  const d = date ?? today;
  const cur = ctx.repo.state.weights[d]?.weight ?? '';
  const body = `
    <form novalidate>
      <div class="field"><label>日付</label><input type="date" name="date" value="${esc(d)}" max="${today}"><div class="err" data-err="date"></div></div>
      <div class="field"><label>体重 (kg)</label><input class="big-input" type="number" name="weight" inputmode="decimal" step="0.1" value="${esc(cur)}" placeholder="70.0"><div class="err" data-err="weight"></div></div>
      <div class="btn-row">
        ${cur !== '' ? '<button type="button" class="btn btn-danger" data-act="delete">削除</button>' : ''}
        <button type="submit" class="btn btn-primary">保存</button>
      </div>
    </form>`;
  openSheet(cur !== '' ? '体重を編集' : '体重を記録', body, (root, close) => {
    const f = root.querySelector('form');
    f.date.addEventListener('change', () => { f.weight.value = ctx.repo.state.weights[f.date.value]?.weight ?? ''; });
    root.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
      if (confirm(`${formatMD(f.date.value)} の体重を削除しますか？`)) { ctx.repo.deleteWeight(f.date.value); close(); toast('削除しました'); }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      if (handle(() => ctx.repo.upsertWeight(f.date.value, f.weight.value), root)) { close(); toast('体重を保存しました'); }
    });
  });
}

// ---------------- 予定の編集 ----------------
export function openSessionForm(ctx, { session = null, date = null, type = 'easy' } = {}) {
  const v = session ?? { date, type, distanceKm: '', title: type === 'soccer' ? 'サッカー' : '', detail: '', optional: false };
  const opts = Object.entries(PLAN_TYPES).map(([value, t]) => ({ value, label: t.short }));
  const body = `
    <form novalidate>
      <div class="field"><label>日付</label><input type="date" name="date" value="${esc(v.date)}"><div class="err" data-err="date"></div></div>
      <div class="field"><span class="lbl">種類</span>${segHtml('type', opts, v.type)}<div class="err" data-err="type"></div></div>
      <div class="field"><label>距離 (km)</label><input type="number" name="distanceKm" inputmode="decimal" step="0.1" value="${esc(v.distanceKm || '')}"><div class="err" data-err="distanceKm"></div></div>
      <div class="field"><label>タイトル</label><input type="text" name="title" maxlength="40" value="${esc(v.title)}"><div class="err" data-err="title"></div></div>
      <div class="field"><label>内容</label><textarea name="detail" maxlength="200">${esc(v.detail)}</textarea><div class="err" data-err="detail"></div></div>
      <label class="row small"><input type="checkbox" name="optional" ${v.optional ? 'checked' : ''}> 任意（余裕がある時だけ。週目標に含めない）</label>
      <div class="btn-row">
        ${session ? '<button type="button" class="btn btn-danger" data-act="delete">削除</button>' : ''}
        <button type="submit" class="btn btn-primary">保存</button>
      </div>
    </form>`;
  openSheet(session ? '予定を編集' : '予定を追加', body, (root, close) => {
    const f = root.querySelector('form');
    root.querySelectorAll('[data-seg]').forEach((seg) => bindSeg(seg, (val) => {
      if (!f.title.value || Object.values(PLAN_TYPES).some((t) => t.label === f.title.value)) f.title.value = PLAN_TYPES[val]?.label ?? '';
      f.distanceKm.disabled = val === 'rest' || val === 'soccer';
    }));
    f.distanceKm.disabled = v.type === 'rest' || v.type === 'soccer';
    root.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
      if (confirm('この予定を削除しますか？')) { ctx.repo.deleteSession(session.id); close(); toast('削除しました'); }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = { date: f.date.value, type: segVal(root, 'type'), distanceKm: f.distanceKm.value, title: f.title.value, detail: f.detail.value, optional: f.optional.checked };
      if (handle(() => ctx.repo.upsertSession(session?.id ?? null, input), root)) { close(); toast('予定を保存しました'); }
    });
  });
}

// ---------------- 中止・未実施の理由 ----------------
export function openSkipForm(ctx, session) {
  const body = `
    <form novalidate>
      <div class="small muted mb8">${esc(formatMD(session.date))} ${esc(session.title)}</div>
      <div class="field"><span class="lbl">理由</span>${segHtml('reason', Object.entries(SKIP_REASONS).map(([value, label]) => ({ value, label })), session.skipReason)}<div class="err" data-err="reason"></div></div>
      <div class="field"><label>メモ（任意）</label><input type="text" name="note" maxlength="200" value="${esc(session.skipNote || '')}" placeholder="例: 右膝に違和感"><div class="err" data-err="note"></div></div>
      <div class="btn-row"><button type="submit" class="btn btn-primary">記録する</button></div>
    </form>`;
  openSheet('中止・未実施の記録', body, (root, close) => {
    root.querySelectorAll('[data-seg]').forEach((seg) => bindSeg(seg));
    const f = root.querySelector('form');
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      if (handle(() => ctx.repo.skipSession(session.id, { reason: segVal(root, 'reason'), note: f.note.value }), root)) {
        close();
        const r = segVal(root, 'reason');
        toast(r === 'pain' || r === 'sick' ? '記録しました。回復を最優先にしましょう' : '記録しました');
      }
    });
  });
}

/** ラン記録の1行表示 */
// ランの強度チェック（main.js が描画のたびに設定する）
let runCheck = () => null;
export function setRunCheck(fn) { runCheck = typeof fn === 'function' ? fn : () => null; }

export function runLine(r) {
  const t = RUN_TYPES[r.type] || RUN_TYPES.other;
  const chk = runCheck(r);
  const pace = fmtPace(paceSecPerKm(r.distanceKm, r.durationSec));
  const extra = [r.avgHr ? `心拍${r.avgHr}` : '', r.rpe ? `RPE${r.rpe}` : '', r.painLevel > 0 ? `痛み:${PAIN_LOCATIONS[r.painLocation] ?? '痛み'}` : ''].filter(Boolean).join(' · ');
  return `<div class="list-item clickable" data-run="${esc(r.id)}">
      <span class="type-badge" style="background:${t.color}">${esc(t.short)}</span>
      <div class="main"><div class="title">${r.distanceKm}km <span class="muted small">${fmtDuration(r.durationSec)} · ${pace}/km</span>${r.externalId?.startsWith('garmin:') ? ` <span class="garmin-mark" title="Garminから取り込み">${icon('watch', { label: 'Garmin から取り込み' })}</span>` : ''}</div>
      <div class="meta">${esc(formatMD(r.date))}${extra ? ` · ${esc(extra)}` : ''}${r.note ? ` · ${esc(r.note.slice(0, 30))}` : ''}</div>
      ${chk?.level === 'warn' ? `<div class="xsmall" style="color:var(--tone-warn-fg)">${icon('warn')}${esc(chk.text)}</div>` : ''}</div>
      <span class="muted">›</span>
    </div>`;
}
