// サッカーの予定の取り込みと、試合に合わせた練習計画の組み替え（純粋関数）
//
// 組み替えのルール（サッカーの試合はハードな日として扱う）
//  1. 試合の日はランをしない（ジョグなど軽い予定は外す）
//  2. 試合の日・前日にあるハードな練習（ポイント練習・ロング走）は、同じ週の
//     「予定がなく、前後の日もハードでない日」に前倒しする（近い日から探す）
//  3. 試合の翌日にあるハードな練習は、空いている後ろの日に移す
//  4. 移せる日がなければ、軽いジョグ（距離 6 割）に変える
// 移動した練習には moved（元の日付と理由）を記録し、計画の再生成でも保持する。

import { addDays, diffDays, dayOfWeek, isValidDateStr } from './date.js';

export const HARD_TYPES = Object.freeze(['interval', 'threshold', 'long']);

const isRunSession = (s) => s.type !== 'rest' && s.type !== 'soccer';
const eff = (s) => (s.adjustment?.applied ? { ...s, ...s.adjustment.to } : s);
const isHard = (s) => HARD_TYPES.includes(eff(s).type) || s.type === 'soccer';
const pending = (s) => !s.status;

/**
 * チームの予定表から貼り付けた文字を解析する。
 * 例: '12/13(日) 9時半KO 練習試合 vs creation　審判：なし 場所:…'
 * 年は、今日から見て60日以上前になる日付なら翌年とみなす。今日より前の予定は除く。
 */
export function parseSoccerSchedule(text, today) {
  const out = [];
  const year = Number(today.slice(0, 4));
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/　/g, ' ').trim();
    const m = /^(?:(\d{4})[/.-])?(\d{1,2})\/(\d{1,2})\s*(?:[（(][日月火水木金土祝・]+[)）])?\s*(.*)$/.exec(line);
    if (!m) continue;
    const mm = String(m[2]).padStart(2, '0');
    const dd = String(m[3]).padStart(2, '0');
    let date = `${m[1] ?? year}-${mm}-${dd}`;
    if (!m[1] && isValidDateStr(date) && diffDays(date, today) > 60) date = `${year + 1}-${mm}-${dd}`;
    if (!isValidDateStr(date) || date < today) continue;
    const rest = m[4].trim();
    const title = (rest.split(/\s+(?:審判|場所|集合|持ち物|備考)/)[0] || 'サッカー').slice(0, 40);
    out.push({ date, title, detail: rest.slice(0, 200) });
  }
  // 同じ日が複数あれば最初の1件
  return out.filter((e, i) => out.findIndex((x) => x.date === e.date) === i);
}

function findSlot(sessions, moving, candidates, today) {
  for (const d of candidates) {
    if (d < today) continue;
    const onDay = sessions.filter((s) => s !== moving && s.date === d);
    if (onDay.some((s) => !s.optional)) continue; // 予定がある日は使わない（任意の練習だけなら置き換える）
    const neighbors = sessions.filter((s) => s !== moving && (s.date === addDays(d, -1) || s.date === addDays(d, 1)));
    if (neighbors.some(isHard)) continue;
    return d;
  }
  return null;
}

/**
 * 試合に合わせて計画を組み替える（同じ入力に2回適用しても結果は変わらない）。
 * @returns {{ sessions: Array, changes: Array<{ type: 'moved'|'removed'|'eased', from, to?, title }> }}
 */
export function arrangeAroundSoccer(input, today) {
  let sessions = input.map((s) => ({ ...s }));
  const changes = [];
  const matches = sessions.filter((s) => s.type === 'soccer' && s.date >= today && pending(s)).sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const match of matches) {
    const d = match.date;
    const ws = addDays(d, -((dayOfWeek(d) + 6) % 7)); // 試合の週の月曜日
    // 1. 試合の日の軽い予定は外す
    for (const s of sessions.filter((x) => x.date === d && x !== match && isRunSession(x) && pending(x) && !HARD_TYPES.includes(eff(x).type))) {
      sessions = sessions.filter((x) => x !== s);
      changes.push({ type: 'removed', from: d, title: s.title });
    }
    // 試合の翌日の任意のランは外す（回復を優先）
    for (const s of sessions.filter((x) => x.date === addDays(d, 1) && x.optional && pending(x))) {
      sessions = sessions.filter((x) => x !== s);
      changes.push({ type: 'removed', from: s.date, title: s.title });
    }
    // 2・3. 当日・前日・翌日のハードな練習を移す
    const targets = sessions.filter((s) => s !== match && isRunSession(s) && pending(s) && HARD_TYPES.includes(eff(s).type)
      && (s.date === d || s.date === addDays(d, -1) || s.date === addDays(d, 1)));
    for (const s of targets) {
      // 土日だけのロング走（平日は時間がない）は、平日に移さず、試合をロング走の代わりにする
      if (s.weekendLong && eff(s).type === 'long') {
        sessions = sessions.filter((x) => x !== s);
        changes.push({ type: 'removed', from: s.date, title: s.title, reason: '試合がロング走の代わり' });
        continue;
      }
      const after = s.date > d;
      const candidates = after
        ? [2, 3].map((i) => addDays(d, i))
        : [2, 3, 4, 5].map((i) => addDays(d, -i)).filter((x) => x >= ws);
      const slot = findSlot(sessions, s, candidates, today);
      const from = s.date;
      if (slot) {
        // 移動先にある任意の練習は外す
        sessions = sessions.filter((x) => !(x.date === slot && x.optional && x !== s));
        s.date = slot;
        s.moved = { from, reason: 'サッカー' };
        const dow = dayOfWeek(slot);
        if (s.weekdayMaxKm && dow >= 1 && dow <= 5 && s.distanceKm > s.weekdayMaxKm) s.distanceKm = s.weekdayMaxKm; // 平日は走れる距離まで
        s.edited = true;
        changes.push({ type: 'moved', from, to: slot, title: s.title });
      } else if (from === d) {
        sessions = sessions.filter((x) => x !== s);
        changes.push({ type: 'removed', from, title: s.title });
      } else {
        const km = Math.max(4, Math.round(s.distanceKm * 0.6));
        Object.assign(s, { type: 'easy', distanceKm: km, title: 'イージージョグ（試合の前後）', detail: `${s.title}の予定を、試合の${after ? '翌日' : '前日'}のため軽いジョグに変更`, paceRange: null, adjustment: null, edited: true, moved: { from, reason: 'サッカー', eased: true } });
        changes.push({ type: 'eased', from, title: s.title });
      }
    }
  }
  sessions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { sessions, changes };
}

/** 組み替え結果の説明文 */
export function describeChanges(changes) {
  return changes.map((c) => {
    const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
    if (c.type === 'moved') return `${md(c.from)} の${c.title} → ${md(c.to)} に移動`;
    if (c.type === 'eased') return `${md(c.from)} の${c.title} → 軽いジョグに変更`;
    return `${md(c.from)} の${c.title} → ${c.reason ?? '試合の前後のため休み'}`;
  });
}
