// ストレッチの音声ガイド: メニューの「量」（30秒×左右・10回・1〜2分 など）から、タイムラインを作る（純粋関数）
// 形は筋トレのガイドと同じ（prep: 種目名とやり方を読み上げ / hold: のばす・動かす）。

const SEC_PER_REP = 2.5;

/**
 * 量の文字列を読み取る
 * @returns {{ sec: number, sides: boolean, sets: number, mode: 'hold'|'move', reps: number|null }}
 */
export function parseAmount(amount) {
  const s = String(amount ?? '');
  const sides = /左右/.test(s);
  const setsM = s.match(/×\s*(\d+)\s*$/);
  const sets = setsM ? Math.min(5, Number(setsM[1])) : 1;
  const dash = s.match(/(\d+)\s*m\s*×\s*(\d+)/);
  if (dash) return { sec: 15, sides: false, sets: Math.min(5, Number(dash[2])), mode: 'move', reps: null };
  const min = s.match(/(\d+)(?:\s*〜\s*(\d+))?\s*分/);
  if (min) return { sec: Math.round(((Number(min[1]) + Number(min[2] ?? min[1])) / 2) * 60), sides, sets, mode: 'hold', reps: null };
  const sec = s.match(/(\d+)\s*秒/);
  if (sec) return { sec: Number(sec[1]), sides, sets, mode: 'hold', reps: null };
  const reps = s.match(/(\d+)\s*(回|歩)/);
  if (reps) {
    const n = Number(reps[1]) * (/各/.test(s) ? 2 : 1);
    return { sec: Math.max(15, Math.round(n * SEC_PER_REP)), sides, sets, mode: 'move', reps: n };
  }
  return { sec: 30, sides, sets, mode: 'hold', reps: null };
}

/** ストレッチのルーティン（ROUTINES の1つ）のタイムライン */
export function stretchTimeline(routine) {
  const steps = [];
  const n = routine.items.length;
  routine.items.forEach((it, i) => {
    const p = parseAmount(it.amount);
    if (/ジョグ|ダッシュ|ステップ|ランジ|スイング|回し/.test(it.name)) p.mode = 'move'; // 動きのあるメニュー
    const sides = p.sides ? ['右', '左'] : [null];
    const label = p.mode === 'move' ? (p.reps ? `${p.reps}回` : /ジョグ/.test(it.name) ? 'ジョグ' : '動く') : /呼吸/.test(it.name) ? '呼吸' : /ほぐす/.test(it.name) ? 'ほぐす' : 'のばす';
    steps.push({ kind: 'prep', sec: i === 0 ? 10 : 8, title: it.name, sub: `${i + 1}/${n}`, say: `${it.name}。${it.how}`, how: it.how });
    for (let s = 1; s <= p.sets; s++) {
      sides.forEach((side, k) => {
        const sub = [`${i + 1}/${n}`, side ? `${side}側` : null, p.sets > 1 ? `${s}/${p.sets}回目` : null].filter(Boolean).join('・');
        if (k > 0 || s > 1) steps.push({ kind: 'prep', sec: 5, title: it.name, sub, say: side ? `反対側、${side}` : 'もう1回', how: it.how });
        steps.push({ kind: 'hold', sec: p.sec, label, title: it.name, sub, how: it.how, breathe: p.mode === 'hold', move: p.mode === 'move' });
      });
    }
  });
  return steps;
}
