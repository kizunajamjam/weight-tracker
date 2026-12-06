// 文章で書いた食事を AI（ChatGPT・Claude など）に栄養価を推定してもらい、その答えを貼り付けて取り込む（純粋関数）
//
// 1. buildMealPrompt: AI に送る文（形式の指定・よく食べるメニューの値・食べたもの）を作る
// 2. parseMealReply : AI の答え（JSON。前後の説明文や ``` があってもよい）を読み取り、食事の記録の形にする

import { MEAL_SLOTS, NUTRIENTS, MEAL_AHEAD_DAYS } from './meals.js';
import { addDays } from './date.js';
import { validateMeal } from './validation.js';

const SLOT_ALIASES = [
  ['breakfast', /^(breakfast|朝|朝食|朝ごはん|朝ご飯|あさ)/i],
  ['lunch', /^(lunch|昼|昼食|昼ごはん|昼ご飯|ランチ|ひる)/i],
  ['dinner', /^(dinner|supper|夜|夕|夕食|晩|晩ごはん|夜ごはん|夕飯|ディナー|よる)/i],
  ['snack', /^(snack|間食|おやつ|補食|捕食|その他|夜食)/i],
];
const KEY_ALIASES = {
  kcal: ['kcal', 'calories', 'calorie', 'energy', 'エネルギー', 'カロリー'],
  protein: ['protein', 'p', 'たんぱく質', 'タンパク質'],
  fat: ['fat', 'f', '脂質'],
  carbs: ['carbs', 'carb', 'carbohydrate', 'carbohydrates', 'c', '炭水化物', '糖質'],
  salt: ['salt', 'sodium_salt', '食塩', '食塩相当量', '塩分'],
};

export function normalizeSlot(v) {
  const s = String(v ?? '').trim();
  if (MEAL_SLOTS[s]) return s;
  return SLOT_ALIASES.find(([, re]) => re.test(s))?.[0] ?? null;
}

const num = (v) => {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const pickKey = (obj, names) => {
  for (const [k, v] of Object.entries(obj)) if (names.includes(k.toLowerCase())) return v;
  return undefined;
};
const norm = (s) => String(s ?? '').replace(/[\s　（）()]/g, '').toLowerCase();

/** AI に送る文 */
export function buildMealPrompt({ date, text, presets = [] }) {
  const pre = presets.slice(0, 12).map((p) => `- ${p.name} ${p.amount}: ${p.kcal}kcal, P${p.protein}, F${p.fat}, C${p.carbs}, 塩${p.salt}`).join('\n');
  return `あなたは管理栄養士です。下の「食べたもの」から、1品ずつ栄養価を推定して、次の形のJSONだけを \`\`\`json のコードブロックで答えてください（説明は不要です。meals は [ ] の配列）。

{"date":"${date}","meals":[{"slot":"breakfast","name":"ごはん","amount":"茶碗1杯(150g)","kcal":234,"protein":3.8,"fat":0.5,"carbs":55.7,"salt":0}]}

ルール:
- slot は breakfast（朝食）/ lunch（昼食）/ dinner（夕食）/ snack（間食・補食・プロテイン）のどれか。書いていなければ内容や時間から推定
- 1品ずつ分ける（定食は ごはん・主菜・汁物 などに分ける）。name は40文字以内、amount は20文字以内
- 量が書いていなければ一般的な1人前で推定し、amount に書く
- kcal は整数、protein・fat・carbs・salt（食塩相当量）はグラムで小数1桁
- コンビニや外食のメニューは、分かれば公表されている栄養成分を使う
${pre ? `- 次のものは、この値を使う（量が違えば比例させる）\n${pre}\n` : ''}
食べたもの（${date}）:
${(text || '').trim() || '（ここに食べたものを書いてください）'}`;
}

/** iPhone のスマート句読点（“ ” ‘ ’）や全角の記号を、JSON の記号に直す */
function fixQuotes(s) {
  // 区切りの位置（{ [ , : の後、: , } ] の前）にある曲がった引用符だけを直す。文字列の中の「“月見”そば」などは残す
  return String(s ?? '')
    .replace(/([{[,:]\s*)[“”„‟″＂]/g, '$1"')
    .replace(/[“”„‟″＂](\s*[:,}\]])/g, '"$1')
    .replace(/｛/g, '{').replace(/｝/g, '}').replace(/［/g, '[').replace(/］/g, ']');
}

const tryParse = (raw) => {
  for (const t of [raw, raw.replace(/,\s*([}\]])/g, '$1')]) { try { return JSON.parse(t); } catch { /* 次へ */ } }
  return null;
};

/** 文字列の中の、入れ子がそろった { … } をすべて取り出す（文字列の中の括弧は数えない） */
function balancedObjects(s) {
  const out = [];
  let depth = 0; let start = -1; let inStr = false; let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}' && depth > 0) { depth--; if (depth === 0) out.push(s.slice(start, i + 1)); }
  }
  return out;
}

function sliceJson(s) {
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : s;
  const a = body.indexOf('{'); const b = body.indexOf('[');
  const start = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  return start < 0 || end <= start ? null : body.slice(start, end + 1);
}

/** 答えの中から JSON の部分を取り出す。形が崩れていても、1品ずつの { … } を拾って組み立て直す */
export function extractJson(text) {
  const plain = String(text ?? '');
  const first = sliceJson(plain);
  const direct = first && tryParse(first);
  if (direct) return direct; // 崩れていなければ、そのまま読む
  const s = fixQuotes(plain);
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : s;
  const a = body.indexOf('{'); const b = body.indexOf('[');
  const start = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  if (start < 0) return null;
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  if (end <= start) return null;
  const raw = body.slice(start, end + 1);
  const ok = tryParse(raw);
  if (ok) return ok;
  // よくある崩れ: "meals": { {…}, {…} }（配列の [ ] が { } になっている）など → 1品ずつ拾う
  const items = [];
  const scan = (str) => {
    for (const o of balancedObjects(str)) {
      const v = tryParse(o);
      if (v && typeof v === 'object' && !Array.isArray(v) && ('name' in v || 'food' in v || '食品名' in v)) items.push(v);
      else if (!v) scan(o.slice(1, -1)); // 外側の { } が壊れているときは、中を調べる
    }
  };
  scan(raw);
  if (!items.length) return null;
  const date = raw.match(/"date"\s*:\s*"(\d{4}-\d{2}-\d{2})"/)?.[1];
  return date ? { date, meals: items } : { meals: items };
}

/**
 * AI の答えを読み取る
 * @param {string} text
 * @param {{ defaultDate: string, today: string, presets?: Array, existing?: Array }} o
 * @returns {{ ok: boolean, error?: string, date: string, meals: Array, skipped: Array<{ name, reason }> }}
 */
export function parseMealReply(text, { defaultDate, today, presets = [], existing = [] }) {
  const data = extractJson(text);
  if (!data) return { ok: false, error: 'JSON が見つかりませんでした。AI の答えを全部コピーして貼り付けてください。', date: defaultDate, meals: [], skipped: [] };
  const list = Array.isArray(data) ? data : Array.isArray(data.meals) ? data.meals : Array.isArray(data.items) ? data.items : [];
  const d = typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date) && data.date <= addDays(today, MEAL_AHEAD_DAYS) ? data.date : defaultDate;
  const meals = [];
  const skipped = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name ?? raw.food ?? raw['食品名'] ?? raw['料理名'] ?? '').trim().slice(0, 40);
    const amount = String(raw.amount ?? raw.quantity ?? raw['量'] ?? '').trim().slice(0, 20);
    const slot = normalizeSlot(raw.slot ?? raw.meal ?? raw['区分']);
    const nutr = {};
    for (const n of NUTRIENTS) {
      const v = num(pickKey(raw, KEY_ALIASES[n.key]));
      nutr[n.key] = v == null ? 0 : n.digits === 0 ? Math.round(v) : Math.round(v * 10) / 10;
    }
    // よく食べるメニューと同じ名前・同じ量なら、登録してある値を使う
    const p = presets.find((x) => norm(x.name) === norm(name) && (!amount || norm(x.amount) === norm(amount)));
    const input = p
      ? { date: d, slot, name: p.name, amount: p.amount, presetId: p.id ?? null, kcal: p.kcal, protein: p.protein, fat: p.fat, carbs: p.carbs, salt: p.salt }
      : { date: d, slot, name, amount, ...nutr };
    if (!slot) { skipped.push({ name: name || '（名前なし）', reason: '朝食・昼食・夕食・間食のどれか分かりません' }); continue; }
    const res = validateMeal(input, { today });
    if (!res.ok) { skipped.push({ name: name || '（名前なし）', reason: Object.values(res.errors)[0] }); continue; }
    const dup = existing.some((m) => m.date === d && m.slot === res.value.slot && m.name === res.value.name && m.kcal === res.value.kcal);
    if (dup) { skipped.push({ name: res.value.name, reason: 'すでに記録済み' }); continue; }
    meals.push(res.value);
  }
  if (!meals.length && !skipped.length) return { ok: false, error: '食事が1つも見つかりませんでした。', date: d, meals, skipped };
  return { ok: true, date: d, meals, skipped };
}
