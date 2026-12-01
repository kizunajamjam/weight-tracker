// 第2段階の入力フォーム: 食事・よく食べるメニュー・朝のチェックイン（体調）・筋トレ
import { esc, openSheet, showErrors, bindSeg, segHtml, toast, fmtKg, clearErrorsOnInput } from './dom.js';
import { MEAL_SLOTS, NUTRIENTS, sortPresets } from '../core/meals.js';
import { PAIN_LEVELS, PAIN_LOCATIONS } from '../core/config.js';
import { STRENGTH_CATEGORIES, EXERCISES, EXERCISE_BY_ID, TEMPLATES, lastSession } from '../core/strength.js';
import { formatMD, addDays } from '../core/date.js';
import { ValidationError } from '../data/repo.js';
import { validateRecovery } from '../core/validation.js';

function handle(fn, root) {
  try { fn(); return true; } catch (e) {
    if (e instanceof ValidationError) { showErrors(root, e.errors); toast(e.message); }
    else { console.error(e); toast(e.message || '保存に失敗しました'); }
    return false;
  }
}
const segVal = (root, name) => root.querySelector(`[data-seg="${name}"]`)?.dataset.value ?? '';
const bindAllSegs = (root, onChange) => root.querySelectorAll('[data-seg]').forEach((seg) => bindSeg(seg, (v) => onChange?.(seg.dataset.seg, v)));

/** 今の時刻から食事の区分を推測 */
export function guessSlot(now = new Date()) {
  const h = now.getHours() + now.getMinutes() / 60;
  if (h < 10.5) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 17.5) return 'snack';
  return 'dinner';
}

const slotOpts = Object.entries(MEAL_SLOTS).map(([value, label]) => ({ value, label }));

function nutrientFields(v) {
  return `<div class="nutri-grid">${NUTRIENTS.map((n) => `<div class="field"><label>${n.label} (${n.unit})</label>
    <input type="number" name="${n.key}" inputmode="decimal" step="${n.digits ? '0.1' : '1'}" min="0" value="${esc(v[n.key] ?? '')}" placeholder="0"><div class="err" data-err="${n.key}"></div></div>`).join('')}</div>`;
}
const readNutrients = (f) => Object.fromEntries(NUTRIENTS.map((n) => [n.key, f[n.key].value]));

// ---------------- 食事（手入力・編集） ----------------
export function openMealForm(ctx, { meal = null, date, slot } = {}) {
  const today = ctx.today();
  const v = meal ?? { date: date ?? today, slot: slot ?? guessSlot(), name: '', amount: '' };
  const body = `<form novalidate>
    <div class="inline-fields"><div class="field"><label>日付</label><input type="date" name="date" value="${esc(v.date)}" max="${today}"><div class="err" data-err="date"></div></div></div>
    <div class="field"><span class="lbl">区分</span>${segHtml('slot', slotOpts, v.slot)}<div class="err" data-err="slot"></div></div>
    <div class="inline-fields">
      <div class="field" style="flex:2"><label>食品名</label><input type="text" name="name" maxlength="40" value="${esc(v.name)}" placeholder="例: 鶏むね肉の定食"><div class="err" data-err="name"></div></div>
      <div class="field"><label>量</label><input type="text" name="amount" maxlength="20" value="${esc(v.amount)}" placeholder="1人前"><div class="err" data-err="amount"></div></div>
    </div>
    ${nutrientFields(v)}
    <label class="row small mb8"><input type="checkbox" name="asPreset"> よく食べるメニューにも登録する</label>
    <div class="btn-row">
      ${meal ? '<button type="button" class="btn btn-danger" data-act="delete">削除</button>' : ''}
      <button type="submit" class="btn btn-primary">${meal ? '更新' : '記録'}</button>
    </div></form>`;
  openSheet(meal ? '食事を編集' : '食事を記録', body, (root, close) => {
    bindAllSegs(root);
    const f = root.querySelector('form');
    root.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
      if (confirm('この食事の記録を削除しますか？')) { ctx.repo.deleteMeal(meal.id); close(); toast('削除しました'); }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = { date: f.date.value, slot: segVal(root, 'slot'), name: f.name.value, amount: f.amount.value, ...readNutrients(f) };
      const ok = handle(() => {
        if (f.asPreset.checked) ctx.repo.savePreset(null, input);
        if (meal) ctx.repo.updateMeal(meal.id, input); else ctx.repo.addMeal(input);
      }, root);
      if (ok) { close(); toast(meal ? '更新しました' : '記録しました'); }
    });
  });
}

// ---------------- よく食べるメニューから追加 ----------------
export function openQuickAdd(ctx, { date, slot }) {
  const presets = sortPresets(ctx.repo.state.mealPresets);
  const prev = ctx.repo.state.meals.filter((m) => m.date === addDays(date, -1) && m.slot === slot);
  const body = `
    <div class="field"><span class="lbl">区分</span>${segHtml('slot', slotOpts, slot)}</div>
    <div class="field"><span class="lbl">量</span>${segHtml('factor', [0.5, 1, 1.5, 2].map((x) => ({ value: x, label: `×${x}` })), 1, { compact: true })}</div>
    <div class="xsmall muted mb8">タップで記録されます（続けて追加できます）</div>
    <div data-list>${presets.map((p) => `<div class="list-item clickable" data-preset="${esc(p.id)}">
        <div class="main"><div class="title">${esc(p.name)} <span class="muted small">${esc(p.amount)}</span></div>
        <div class="meta">${p.kcal}kcal · P${p.protein} F${p.fat} C${p.carbs}</div></div><span class="add-mark">＋</span></div>`).join('') || '<div class="empty-state">登録されたメニューがありません</div>'}</div>
    <div class="btn-row">
      ${prev.length ? `<button class="btn btn-ghost" data-act="copy">前日と同じ（${prev.length}品）</button>` : ''}
      <button class="btn btn-ghost" data-act="manual">手入力</button>
    </div>`;
  openSheet(`${formatMD(date)} の食事を追加`, body, (root, close) => {
    bindAllSegs(root);
    root.addEventListener('click', (e) => {
      const p = e.target.closest('[data-preset]');
      const act = e.target.closest('[data-act]')?.dataset.act;
      const s = segVal(root, 'slot') || slot;
      if (p) {
        const ok = handle(() => ctx.repo.addMealFromPreset(p.dataset.preset, date, s, Number(segVal(root, 'factor')) || 1), root);
        if (ok) { p.classList.add('added'); toast(`${MEAL_SLOTS[s]}に追加しました`); }
      } else if (act === 'copy') {
        const n = ctx.repo.copyMeals(addDays(date, -1), date, s);
        close(); toast(`${n}品を追加しました`);
      } else if (act === 'manual') {
        close(); openMealForm(ctx, { date, slot: s });
      }
    });
  });
}

// ---------------- よく食べるメニューの登録・編集 ----------------
export function openPresetForm(ctx, { preset = null } = {}) {
  const v = preset ?? { name: '', amount: '' };
  const body = `<form novalidate>
    <div class="inline-fields">
      <div class="field" style="flex:2"><label>メニュー名</label><input type="text" name="name" maxlength="40" value="${esc(v.name)}" placeholder="例: 自家製カレー"><div class="err" data-err="name"></div></div>
      <div class="field"><label>量</label><input type="text" name="amount" maxlength="20" value="${esc(v.amount)}" placeholder="1皿"><div class="err" data-err="amount"></div></div>
    </div>
    ${nutrientFields(v)}
    ${preset?.builtin ? '<div class="xsmall muted mb8">初期登録の値は目安です。商品の栄養成分表示に合わせて編集してください。</div>' : ''}
    <div class="btn-row">
      ${preset ? '<button type="button" class="btn btn-danger" data-act="delete">削除</button>' : ''}
      <button type="submit" class="btn btn-primary">保存</button>
    </div></form>`;
  openSheet(preset ? 'メニューを編集' : 'メニューを登録', body, (root, close) => {
    const f = root.querySelector('form');
    root.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
      if (confirm(`「${preset.name}」を削除しますか？（記録済みの食事は残ります）`)) { ctx.repo.deletePreset(preset.id); close(); toast('削除しました'); }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      if (handle(() => ctx.repo.savePreset(preset?.id ?? null, { name: f.name.value, amount: f.amount.value, ...readNutrients(f) }), root)) { close(); toast('保存しました'); }
    });
  });
}

// ---------------- 朝のチェックイン（体重 + コンディション） ----------------
const scale5 = (lo, hi) => [1, 2, 3, 4, 5].map((n) => ({ value: n, label: n === 1 ? `1 ${lo}` : n === 5 ? `5 ${hi}` : String(n) }));
const SORENESS = [{ value: 0, label: 'なし' }, { value: 1, label: '軽い' }, { value: 2, label: '中' }, { value: 3, label: '強い' }];

/** Garmin の日別データの1行表示 */
export function garminDailyLine(g) {
  if (!g) return '';
  const parts = [];
  if (g.sleepHours != null) parts.push(`睡眠 ${g.sleepHours}h${g.sleepScore != null ? `（スコア${g.sleepScore}）` : ''}`);
  if (g.hrv != null) parts.push(`HRV ${g.hrv}ms`);
  if (g.restingHr != null) parts.push(`安静時心拍 ${g.restingHr}`);
  if (g.bodyBatteryHigh != null) parts.push(`Body Battery ${g.bodyBatteryHigh}`);
  return parts.length ? `⌚ ${parts.join(' · ')}` : '';
}

export function checkinFormHtml(ctx, date) {
  const r = ctx.repo.state.recovery[date] ?? {};
  const g = ctx.repo.state.garmin?.data?.daily?.[date] ?? null;
  const gLine = garminDailyLine(g);
  const w = ctx.repo.state.weights[date]?.weight ?? '';
  const prevSleep = ctx.repo.state.recovery[addDays(date, -1)]?.sleepHours;
  const prevWeight = ctx.repo.state.weights[addDays(date, -1)]?.weight;
  return `<form novalidate data-form="checkin">
    ${gLine ? `<div class="xsmall muted mb8">${esc(gLine)}（Garminから）</div>` : ''}
    <div class="inline-fields">
      <div class="field"><label>体重 (kg)</label><input type="number" name="weight" inputmode="decimal" step="0.1" value="${esc(w)}" placeholder="${prevWeight != null ? fmtKg(prevWeight) : '70.0'}"><div class="err" data-err="weight"></div></div>
      <div class="field"><label>睡眠時間 (h)</label><input type="number" name="sleepHours" inputmode="decimal" step="0.5" min="0" max="16" value="${esc(r.sleepHours ?? g?.sleepHours ?? '')}" placeholder="${esc(prevSleep ?? '7')}"><div class="err" data-err="sleepHours"></div></div>
    </div>
    <div class="field"><span class="lbl">睡眠の質</span>${segHtml('sleepQuality', scale5('悪い', '良い'), r.sleepQuality, { compact: true, toggle: true })}</div>
    <div class="field"><span class="lbl">起床時の疲労感</span>${segHtml('fatigue', scale5('元気', '疲労困憊'), r.fatigue, { compact: true, toggle: true })}</div>
    <div class="field"><span class="lbl">筋肉痛</span>${segHtml('soreness', SORENESS, r.soreness, { compact: true, toggle: true })}</div>
    <div class="field"><span class="lbl">足・膝・股関節などの痛み</span>${segHtml('painLevel', PAIN_LEVELS, r.painLevel, { compact: true, toggle: true })}
      <select name="painLocation" class="mt8" ${(r.painLevel ?? 0) > 0 ? '' : 'hidden'}>
        <option value="">部位を選択</option>
        ${Object.entries(PAIN_LOCATIONS).map(([k, l]) => `<option value="${k}" ${r.painLocation === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}
      </select></div>
    <div class="field"><span class="lbl">全体的な体調</span>${segHtml('condition', scale5('悪い', '最高'), r.condition, { compact: true, toggle: true })}</div>
    <div class="err small" data-err="form"></div>
    <button type="submit" class="btn btn-primary btn-block">記録する</button>
  </form>`;
}

/** チェックインフォームのイベント設定。体重は入力があれば既存の体重記録へ保存 */
export function bindCheckinForm(root, ctx, date, onDone) {
  const f = root.querySelector('[data-form="checkin"]');
  if (!root.closest?.('.sheet') && !root.classList?.contains('sheet')) clearErrorsOnInput(f);
  bindAllSegs(f, (name, v) => { if (name === 'painLevel') f.painLocation.hidden = !v || v === '0'; });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = {
      sleepHours: f.sleepHours.value, sleepQuality: segVal(f, 'sleepQuality'), fatigue: segVal(f, 'fatigue'),
      soreness: segVal(f, 'soreness'), painLevel: segVal(f, 'painLevel'), painLocation: f.painLocation.value, condition: segVal(f, 'condition'),
    };
    const hasCondition = Object.entries(input).some(([k, v]) => k !== 'painLocation' && v !== '');
    const ok = handle(() => {
      if (!hasCondition && !f.weight.value) throw new ValidationError({ form: '体重か体調を1つ以上入力してください' });
      // 体調の入力を先に検証し、片方だけ保存される状態を防ぐ
      if (hasCondition) {
        const res = validateRecovery({ ...input, date }, { today: ctx.today() });
        if (!res.ok) throw new ValidationError(res.errors);
      }
      if (f.weight.value) ctx.repo.upsertWeight(date, f.weight.value);
      if (hasCondition) ctx.repo.upsertRecovery(date, input);
    }, f);
    if (ok) { toast('記録しました'); onDone?.(); }
  });
}

export function openCheckinForm(ctx, date) {
  const exists = !!ctx.repo.state.recovery[date];
  openSheet(`${formatMD(date)} のコンディション`, `${checkinFormHtml(ctx, date)}
    ${exists ? '<div class="btn-row"><button class="btn btn-danger" data-act="delete">体調の記録を削除</button></div>' : ''}`, (root, close) => {
    bindCheckinForm(root, ctx, date, close);
    root.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
      if (confirm('この日の体調の記録を削除しますか？（体重は残ります）')) { ctx.repo.deleteRecovery(date); close(); toast('削除しました'); }
    });
  });
}

/** 記録済みコンディションの1行要約 */
export function recoverySummary(r) {
  if (!r) return '';
  const parts = [];
  if (r.sleepHours != null) parts.push(`睡眠 ${r.sleepHours}h${r.sleepQuality ? `（質${r.sleepQuality}）` : ''}`);
  if (r.fatigue) parts.push(`疲労 ${r.fatigue}/5`);
  if (r.soreness != null) parts.push(`筋肉痛 ${SORENESS[r.soreness]?.label}`);
  if (r.painLevel != null) parts.push(r.painLevel > 0 ? `${PAIN_LOCATIONS[r.painLocation] ?? ''}${PAIN_LEVELS[r.painLevel].label}` : '痛みなし');
  if (r.condition) parts.push(`体調 ${r.condition}/5`);
  return parts.join(' · ');
}

// ---------------- 筋トレ ----------------
function exerciseOptions(selectedId) {
  return Object.entries(STRENGTH_CATEGORIES).map(([cat, label]) => `<optgroup label="${esc(label)}">
    ${EXERCISES.filter((e) => e.category === cat).map((e) => `<option value="${e.id}" ${e.id === selectedId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</optgroup>`).join('')
    + `<option value="custom" ${selectedId === 'custom' ? 'selected' : ''}>その他（自由入力）</option>`;
}

function itemRow(it = {}) {
  const id = it.exerciseId && EXERCISE_BY_ID[it.exerciseId] ? it.exerciseId : it.name ? 'custom' : 'squat';
  const unit = id === 'custom' ? (it.unit || 'reps') : EXERCISE_BY_ID[id].unit;
  return `<div class="st-item" data-item>
    <div class="row"><select name="exercise" class="grow">${exerciseOptions(id)}</select><button type="button" class="icon-btn" data-act="del-item" aria-label="削除">✕</button></div>
    <div class="inline-fields mt4" data-custom ${id === 'custom' ? '' : 'hidden'}>
      <input type="text" name="customName" maxlength="40" placeholder="種目名" value="${esc(id === 'custom' ? it.name ?? '' : '')}">
      <select name="customCat">${Object.entries(STRENGTH_CATEGORIES).map(([k, l]) => `<option value="${k}" ${it.category === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select name="customUnit"><option value="reps" ${unit === 'reps' ? 'selected' : ''}>回</option><option value="sec" ${unit === 'sec' ? 'selected' : ''}>秒</option></select>
    </div>
    <div class="row mt4"><input type="number" name="sets" inputmode="numeric" min="1" max="20" value="${esc(it.sets ?? 3)}" aria-label="セット数" style="width:70px"><span class="small muted">セット ×</span>
      <input type="number" name="reps" inputmode="numeric" min="1" value="${esc(it.reps ?? 10)}" aria-label="回数" style="width:80px"><span class="small muted" data-unit>${unit === 'sec' ? '秒' : '回'}</span></div>
  </div>`;
}

function readItems(root) {
  return [...root.querySelectorAll('[data-item]')].map((row) => {
    const id = row.querySelector('[name="exercise"]').value;
    if (id === 'custom') return { exerciseId: null, name: row.querySelector('[name="customName"]').value, category: row.querySelector('[name="customCat"]').value, unit: row.querySelector('[name="customUnit"]').value, sets: row.querySelector('[name="sets"]').value, reps: row.querySelector('[name="reps"]').value };
    const ex = EXERCISE_BY_ID[id];
    return { exerciseId: id, name: ex.name, category: ex.category, unit: ex.unit, sets: row.querySelector('[name="sets"]').value, reps: row.querySelector('[name="reps"]').value };
  });
}

export function openStrengthForm(ctx, { session = null, date = null } = {}) {
  const today = ctx.today();
  const d = session?.date ?? date ?? today;
  const prev = lastSession(ctx.repo.state.strength, today);
  const body = `<form novalidate>
    <div class="field"><label>日付</label><input type="date" name="date" value="${esc(d)}" max="${today}"><div class="err" data-err="date"></div></div>
    ${session ? '' : `<div class="field"><span class="lbl">メニューから入力</span><div class="seg">
      ${TEMPLATES.map((t) => `<button type="button" data-tpl="${t.id}">${esc(t.name)}</button>`).join('')}
      ${prev ? '<button type="button" data-tpl="prev">前回と同じ</button>' : ''}</div></div>`}
    <div data-items>${(session?.items ?? TEMPLATES[0].items).map(itemRow).join('')}</div>
    <div class="err small" data-err="items"></div>
    <button type="button" class="btn btn-ghost btn-sm mt8" data-act="add-item">＋ 種目を追加</button>
    <div class="field mt12"><label>メモ</label><input type="text" name="note" maxlength="200" value="${esc(session?.note ?? '')}" placeholder="例: 20分・膝の調子良好"><div class="err" data-err="note"></div></div>
    <div class="btn-row">
      ${session ? '<button type="button" class="btn btn-danger" data-act="delete">削除</button>' : ''}
      <button type="submit" class="btn btn-primary">${session ? '更新' : '記録'}</button>
    </div></form>`;
  openSheet(session ? '筋トレを編集' : '筋トレを記録', body, (root, close) => {
    const f = root.querySelector('form');
    const list = root.querySelector('[data-items]');
    root.addEventListener('change', (e) => {
      if (e.target.name === 'exercise' || e.target.name === 'customUnit') {
        const row = e.target.closest('[data-item]');
        const id = row.querySelector('[name="exercise"]').value;
        row.querySelector('[data-custom]').hidden = id !== 'custom';
        const unit = id === 'custom' ? row.querySelector('[name="customUnit"]').value : EXERCISE_BY_ID[id].unit;
        row.querySelector('[data-unit]').textContent = unit === 'sec' ? '秒' : '回';
      }
    });
    root.addEventListener('click', (e) => {
      const tpl = e.target.closest('[data-tpl]')?.dataset.tpl;
      if (tpl) {
        const items = tpl === 'prev' ? prev.items : TEMPLATES.find((t) => t.id === tpl).items;
        list.innerHTML = items.map(itemRow).join('');
        root.querySelectorAll('[data-tpl]').forEach((b) => b.classList.toggle('on', b.dataset.tpl === tpl));
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'add-item') list.insertAdjacentHTML('beforeend', itemRow({}));
      else if (act === 'del-item') e.target.closest('[data-item]').remove();
      else if (act === 'delete' && confirm('この筋トレの記録を削除しますか？')) { ctx.repo.deleteStrength(session.id); close(); toast('削除しました'); }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = { date: f.date.value, items: readItems(root), note: f.note.value };
      if (handle(() => (session ? ctx.repo.updateStrength(session.id, input) : ctx.repo.addStrength(input)), root)) { close(); toast(session ? '更新しました' : '筋トレを記録しました'); }
    });
  });
}

export function strengthLine(s) {
  const cats = [...new Set(s.items.map((i) => STRENGTH_CATEGORIES[i.category]))];
  const names = s.items.map((i) => i.name);
  return `<div class="list-item clickable" data-strength="${esc(s.id)}">
    <span class="type-badge" style="background:#0ea5e9">筋トレ</span>
    <div class="main"><div class="title">${esc(names.slice(0, 3).join('・'))}${names.length > 3 ? ` 他${names.length - 3}種目` : ''}</div>
    <div class="meta">${esc(formatMD(s.date))} · ${s.items.reduce((a, i) => a + i.sets, 0)}セット · ${esc(cats.join('・'))}${s.note ? ` · ${esc(s.note.slice(0, 20))}` : ''}</div></div>
    <span class="muted">›</span></div>`;
}
