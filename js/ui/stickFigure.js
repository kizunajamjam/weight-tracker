// 棒人間のアニメーション（筋トレ・ストレッチの音声ガイド用）
//
// 横から見た棒人間。右（+x）を向いている。角度の決め方:
//   t（胴体）: 真上から、前（右）に倒れる向きがプラス。90 なら頭が右で横向き、-90 なら頭が左
//   腕・脚: 真下から、前（右）に回る向きがプラス（[上の骨, 下の骨]、どちらも絶対角度）
//   足先 f: 真下から（90 なら前向きで床に平ら）
// ポーズは anchor（どの関節をどこに置くか）で位置を決める。2つのポーズを補間して動かす。

// アイコン（Phosphor の person-simple-run）に合わせて、頭は大きめで首との間をあける
const L = { torso: 28, neck: 12.5, head: 9.5, upper: 13, fore: 13, thigh: 17, shin: 17, foot: 5 };
export const GROUND = 90;
const rad = (d) => (d * Math.PI) / 180;
const limb = (p, ang, len) => [p[0] + Math.sin(rad(ang)) * len, p[1] + Math.cos(rad(ang)) * len];

/** 腰を (0,0) としたときの各関節 */
function joints(p) {
  const H = [0, 0];
  const S = [Math.sin(rad(p.t)) * L.torso, -Math.cos(rad(p.t)) * L.torso];
  const head = [Math.sin(rad(p.t)) * (L.torso + L.neck), -Math.cos(rad(p.t)) * (L.torso + L.neck)];
  const arms = p.arms.map(([a1, a2]) => { const e = limb(S, a1, L.upper); return [e, limb(e, a2, L.fore)]; });
  const legs = p.legs.map(([l1, l2, f = 90]) => { const k = limb(H, l1, L.thigh); const a = limb(k, l2, L.shin); return [k, a, limb(a, f, L.foot)]; });
  return { H, S, head, arms, legs };
}

const POINT = {
  hip: (j) => j.H, shoulder: (j) => j.S, head: (j) => j.head,
  hand0: (j) => j.arms[0][1], hand1: (j) => j.arms[1][1],
  knee0: (j) => j.legs[0][0], knee1: (j) => j.legs[1][0],
  ankle0: (j) => j.legs[0][1], ankle1: (j) => j.legs[1][1],
  toe0: (j) => j.legs[0][2], toe1: (j) => j.legs[1][2],
};

/** ポーズ → 画面上の関節の位置 */
export function layout(p) {
  const j = joints(p);
  const [ax, ay] = p.at ?? [60, GROUND];
  const ref = POINT[p.anchor ?? 'ankle0'](j);
  const dx = ax - ref[0]; const dy = ay - ref[1];
  const mv = (q) => [q[0] + dx, q[1] + dy];
  return { H: mv(j.H), S: mv(j.S), head: mv(j.head), arms: j.arms.map((a) => a.map(mv)), legs: j.legs.map((l) => l.map(mv)), props: p.props ?? [] };
}

/** 2つのポーズの間（k: 0〜1） */
export function lerpPose(a, b, k) {
  const n = (x, y) => x + (y - x) * k;
  const pair = (A, B) => A.map((v, i) => (Array.isArray(v) ? pair(v, B[i]) : n(v, B[i] ?? v)));
  return { ...a, t: n(a.t, b.t), arms: pair(a.arms, b.arms), legs: pair(a.legs.map((l) => [l[0], l[1], l[2] ?? 90]), b.legs.map((l) => [l[0], l[1], l[2] ?? 90])), at: pair(a.at ?? [60, GROUND], b.at ?? [60, GROUND]), anchor: k < 0.5 ? a.anchor : b.anchor, props: a.props };
}

const f1 = (v) => Math.round(v * 10) / 10;
/** カーブの強さ（1 で標準のスプライン。大きいほど丸く膨らむ） */
export let CURVE = 1.3;
export const setCurve = (v) => { CURVE = v; };
const pt = (q) => `${f1(q[0])} ${f1(q[1])}`;
/**
 * 関節をなめらかにつなぐ線（アイコンの棒人間のように、手足が弓なりのカーブになる）。
 * 関節を通るスプライン（Catmull-Rom → 3次ベジェ）。胴体から脚もひと続きのカーブになる
 */
/** 手足の骨の途中を、曲がっている外側へ少しふくらませる（全体がCの字の弓なりになる）。短い足先はそのまま */
export let BOW = 0.14;
export const setBow = (v) => { BOW = v; };
function bowed(pts, skipFirst = false) {
  if (pts.length < 3 || !BOW) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    const dx = q[0] - p[0]; const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    // となりの関節がこの骨のどちら側に曲がっているか。曲がりの外側へふくらませる（両側で逆向きなら、S字になるのでふくらませない）
    const sideOf = (r) => { const c = (dx * (r[1] - p[1]) - dy * (r[0] - p[0])) / (len || 1); return Math.abs(c) > 4 ? Math.sign(c) : 0; };
    const turn = (i >= 2 ? sideOf(pts[i - 2]) : 0) + (i + 1 < pts.length ? sideOf(pts[i + 1]) : 0);
    if (len > 8 && turn && !(skipFirst && i === 1)) {
      const nx = -dy / len; const ny = dx / len;
      const k = -Math.sign(turn) * BOW * len;
      out.push([(p[0] + q[0]) / 2 + nx * k, (p[1] + q[1]) / 2 + ny * k]);
    }
    out.push(q);
  }
  return out;
}
const poly = (all, cls, torso = false, foot = false) => {
  // 足先は短いので、カーブにせず足首から直線で（巻いてフックのようにならないように）
  const raw = foot ? all.slice(0, -1) : all;
  const pts = bowed(raw, torso);
  const P = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  let d = `M${pt(pts[0])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    const c1 = [p1[0] + ((p2[0] - p0[0]) / 6) * CURVE, p1[1] + ((p2[1] - p0[1]) / 6) * CURVE];
    const c2 = [p2[0] - ((p3[0] - p1[0]) / 6) * CURVE, p2[1] - ((p3[1] - p1[1]) / 6) * CURVE];
    d += `C${pt(c1)} ${pt(c2)} ${pt(p2)}`;
  }
  if (foot) d += `L${pt(all.at(-1))}`;
  return `<path d="${d}" class="${cls}"/>`;
};

const n2 = (v) => (Math.abs(v - 1) < 1e-4 ? '1' : v.toFixed(3));
/** キラキラ（4つの角の星） */
const star = (x, y, r) => `M${f1(x)} ${f1(y - r)}Q${f1(x)} ${f1(y)} ${f1(x + r)} ${f1(y)}Q${f1(x)} ${f1(y)} ${f1(x)} ${f1(y + r)}Q${f1(x)} ${f1(y)} ${f1(x - r)} ${f1(y)}Q${f1(x)} ${f1(y)} ${f1(x)} ${f1(y - r)}Z`;
/** 汗のしずく */
const drop = (x, y, r) => `M${f1(x)} ${f1(y - r * 2)}Q${f1(x + r * 1.5)} ${f1(y)} ${f1(x)} ${f1(y + r)}Q${f1(x - r * 1.5)} ${f1(y)} ${f1(x)} ${f1(y - r * 2)}Z`;
const CONFETTI = ['#ffffff', '#ffe066', '#8ff0c8', '#a8d8ff', '#ffc2e0'];

/** 人の線（奥の手足 → 胴体と手前の手足 → 頭） */
function bodyMarkup(g, cls = '', head = [0, 0]) {
  const far = poly([g.H, ...g.legs[1]], `sf-far${cls}`, false, true) + poly([g.S, ...g.arms[1]], `sf-far${cls}`);
  const near = poly([g.S, g.H, ...g.legs[0]], `sf-near${cls}`, true, true) + poly([g.S, ...g.arms[0]], `sf-near${cls}`);
  return `${far}${near}<circle cx="${f1(g.head[0] + head[0])}" cy="${f1(g.head[1] + head[1])}" r="${L.head}" class="sf-head${cls}"/>`;
}

/**
 * SVG の中身（viewBox 0 0 120 100）。アプリのアイコンと同じ、オレンジの背景に白い人。
 * 手前の手足は白、奥の手足は少し透ける白。関節は丸くつなぐ
 * fx（楽しく動かすための飾り。省略すると止まった絵）:
 *   dx, dy: 体ごと動かす（弾む・ジャンプ）/ sx, sy: 足元を中心に伸び縮み / rot: 足元を中心に傾ける
 *   ghosts: [{ pose, o }] 動きの残像 / shadow: 足元の影（跳ぶと小さくなる）
 *   sparkles: [{ x, y, r, o, c? }] キラキラ（c で色） / drops: [{ x, y, o }] 汗 / confetti: [{ x, y, a, c, o }] 紙吹雪
 *   head: [dx, dy] 頭だけ揺らす / bubbles: [{ x, y, r, o }] 背景の泡 / notes: [{ x, y, s, a, o }] 音符
 */
export function figureSvg(p, fx = {}) {
  const g = layout(p);
  const { dx = 0, dy = 0, sx = 1, sy = 1, rot = 0, ghosts = [], shadow = false, sparkles = [], drops = [], confetti = [], head = [0, 0], bubbles = [], notes = [] } = fx;
  const px = f1(g.H[0]);
  const moved = dx || dy || sx !== 1 || sy !== 1 || rot;
  const tf = moved ? ` transform="translate(${f1(px + dx)} ${f1(GROUND + dy)}) rotate(${f1(rot)}) scale(${n2(sx)} ${n2(sy)}) translate(${-px} ${-GROUND})"` : '';
  const props = g.props.map((r) => `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="2.5" class="sf-prop"/>`).join('');
  const shade = shadow ? `<ellipse cx="${f1(px + dx)}" cy="${GROUND + 3.5}" rx="${f1(15 * Math.max(0.45, 1 + Math.min(0, dy) / 28))}" ry="2.6" class="sf-shadow"/>` : '';
  const trail = ghosts.map(({ pose, o }) => `<g opacity="${f1(o * 100) / 100}">${bodyMarkup(layout(pose), ' sf-ghost')}</g>`).join('');
  const bub = bubbles.map((b) => `<circle cx="${f1(b.x)}" cy="${f1(b.y)}" r="${f1(b.r)}" class="sf-bubble" opacity="${f1(b.o * 100) / 100}"/>`).join('');
  const fxs = sparkles.map((k) => `<path d="${star(k.x, k.y, k.r)}" fill="${k.c == null ? '#fff6b8' : CONFETTI[k.c % CONFETTI.length]}" class="sf-spark" opacity="${f1(k.o * 100) / 100}"/>`).join('')
    + notes.map((n) => `<g transform="translate(${f1(n.x)} ${f1(n.y)}) rotate(${Math.round(n.a ?? 0)}) scale(${n2(n.s ?? 1)})" opacity="${f1(n.o * 100) / 100}" class="sf-note"><ellipse cx="0" cy="0" rx="2.4" ry="1.8" transform="rotate(-20)"/><path d="M2.1 -.6V-8.5Q5.6-7 5.4-3.6"/></g>`).join('')
    + drops.map((d) => `<path d="${drop(d.x, d.y, 2.3)}" class="sf-drop" opacity="${f1(d.o * 100) / 100}"/>`).join('')
    + confetti.map((c) => `<rect x="${f1(c.x - 2)}" y="${f1(c.y - 1)}" width="4" height="2.2" rx=".6" fill="${CONFETTI[c.c % CONFETTI.length]}" opacity="${f1(c.o * 100) / 100}" transform="rotate(${Math.round(c.a)} ${f1(c.x)} ${f1(c.y)})"/>`).join('');
  return `<defs><linearGradient id="sf-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9a2e"/><stop offset="1" stop-color="#ff4a1c"/></linearGradient></defs>
    <rect x="0" y="0" width="120" height="100" rx="20" fill="url(#sf-bg)"/>
    ${bub}<line x1="8" y1="${GROUND + 3.5}" x2="112" y2="${GROUND + 3.5}" class="sf-ground"/>${shade}${props}<g${tf}>${trail}${bodyMarkup(g, '', head)}</g>${fxs}`;
}

/** 頭の位置（キラキラや汗を出す場所） */
export function headOf(p) { return layout(p).head; }

// ---------------- ポーズ ----------------
// 省略形: P(t, [腕0, 腕1], [脚0, 脚1], anchor, at, props)
const P = (t, arms, legs, anchor = 'ankle0', at = [60, GROUND], props) => ({ t, arms, legs, anchor, at, props });
// 立ち姿は棒立ちにせず、ひじを少し曲げて元気よく
const STAND = P(2, [[16, 42], [-14, 18]], [[3, 1], [-3, -3]], 'ankle0', [62, GROUND]);
const BENCH = [[28, 72, 26, 18]];
/** アプリのアイコン（person-simple-run）と同じ走り: 前に傾き、腕を前後に大きく広げ、脚は大きく開く。[0] と [1] で左右が入れ替わる */
export const ICON_RUN = [
  P(30, [[68, 62], [-98, -72]], [[42, 4], [-22, -82]], 'hip', [56, 60]),
  P(30, [[-98, -72], [68, 62]], [[-22, -82], [42, 4]], 'hip', [56, 60]),
];
const BOX = [[62, 76, 26, 14]];

/** 筋トレ: { top, bottom }。テンポの「下ろす」で bottom へ、「上げる」で top へ。hold だけの種目は top を表示 */
export const STRENGTH_POSES = {
  squat: { top: P(0, [[85, 88], [80, 85]], [[0, 0], [0, 0]], 'ankle0', [62, GROUND]), bottom: P(40, [[95, 95], [90, 92]], [[82, -22], [82, -22]], 'ankle0', [62, GROUND]) },
  bulgarian: { top: P(8, [[2, 2], [-4, -4]], [[6, 0], [-29, -94, -90]], 'ankle0', [78, GROUND], BENCH), bottom: P(14, [[4, 4], [-2, -2]], [[78, -6], [-11, -151, -90]], 'ankle0', [78, GROUND], BENCH) },
  // 椅子のいらない片脚スクワット: 足は前後に開いたまま、腰を真下に下げる
  splitsquat: { top: P(4, [[6, 6], [-4, -4]], [[35, 5], [-35, -50, 20]], 'ankle0', [72, GROUND]), bottom: P(8, [[8, 8], [-2, -2]], [[72, 0], [-10, -80, 20]], 'ankle0', [72, GROUND]) },
  lunge: { top: STAND, bottom: P(0, [[10, 10], [-10, -10]], [[80, 0], [-18, -88, 0]], 'ankle0', [78, GROUND]) },
  stepup: { top: P(0, [[10, 10], [-10, -10]], [[0, 0], [-8, 20]], 'ankle0', [74, 76], BOX), bottom: P(18, [[20, 20], [-15, -15]], [[72, -4], [-6, -6]], 'ankle0', [74, 76], BOX) },
  calf: { top: P(0, [[6, 6], [-6, -6]], [[0, 0, 150], [0, 0, 150]], 'hip', [58, 51], [[58, 86, 30, 6]]), bottom: P(0, [[6, 6], [-6, -6]], [[0, 0, 100], [0, 0, 100]], 'hip', [58, 55], [[58, 86, 30, 6]]) },
  hipbridge: { top: P(-112, [[60, 60], [55, 55]], [[108, 14, 90], [104, 12, 90]], 'hip', [50, 76]), bottom: P(-90, [[90, 90], [88, 88]], [[130, 24], [126, 22]], 'hip', [50, 87]) },
  slhipbridge: { top: P(-112, [[60, 60], [55, 55]], [[108, 14, 90], [100, 100, 180]], 'hip', [50, 76]), bottom: P(-90, [[90, 90], [88, 88]], [[130, 24], [130, 110, 180]], 'hip', [50, 87]) },
  clamshell: { top: P(-90, [[-150, -40], [90, 90]], [[130, 50], [165, 50]], 'hip', [62, 86]), bottom: P(-90, [[-150, -40], [90, 90]], [[130, 50], [132, 52]], 'hip', [62, 86]) },
  monsterwalk: { top: P(10, [[20, 40], [-10, 20]], [[30, -5], [-20, -10]], 'ankle0', [72, GROUND]), bottom: P(10, [[20, 40], [-10, 20]], [[15, -10], [-5, -18]], 'ankle0', [66, GROUND]) },
  copenhagen: { top: P(-80, [[0, 90], [10, 90]], [[100, 90, 90], [100, 90, 90]], 'shoulder', [30, 78], [[78, 72, 30, 18]]), bottom: P(-100, [[0, 90], [10, 90]], [[95, 80, 90], [70, 60, 90]], 'shoulder', [30, 80], [[78, 72, 30, 18]]) },
  // 横向きに寝て、下の脚（伸ばした脚）を上げ下げ。上の脚は膝を曲げて前に
  adductor: { top: P(-90, [[-150, -40], [90, 90]], [[112, 112, 190], [150, 50]], 'hip', [62, 84]), bottom: P(-90, [[-150, -40], [90, 90]], [[93, 93, 180], [150, 50]], 'hip', [62, 84]) },
  nordic: { top: P(0, [[10, 20], [5, 15]], [[0, -90, 0], [0, -90, 0]], 'knee0', [44, 88]), bottom: P(55, [[110, 120], [105, 115]], [[-55, -90, 0], [-55, -90, 0]], 'knee0', [44, 88]) },
  slrdl: { top: P(0, [[5, 5], [-5, -5]], [[0, 0], [-6, 10]], 'ankle0', [56, GROUND]), bottom: P(85, [[175, 180], [178, 182]], [[-6, -6], [-95, -95, -10]], 'ankle0', [56, GROUND]) },
  legcurl: { top: P(-112, [[60, 60], [55, 55]], [[108, 14, 90], [104, 12, 90]], 'shoulder', [24, 86]), bottom: P(-104, [[60, 60], [55, 55]], [[100, 100, 180], [98, 98, 180]], 'shoulder', [24, 86]) },
  plank: { top: P(-100, [[0, -90], [5, -90]], [[80, 80, 0], [80, 80, 0]], 'shoulder', [30, 76]) },
  sideplank: { top: P(-102, [[0, -90], [-170, -170]], [[80, 80, 90], [82, 82, 90]], 'shoulder', [32, 76]) },
  deadbug: { top: P(-90, [[-180, -180], [-170, -170]], [[180, 90], [175, 90]], 'hip', [62, 87]), bottom: P(-90, [[-125, -120], [-180, -175]], [[180, 90], [100, 100, 180]], 'hip', [62, 87]) },
  birddog: { top: P(-90, [[0, 0], [5, 5]], [[0, 90, 90], [5, 90, 90]], 'hand0', [30, GROUND]), bottom: P(-90, [[0, 0], [-90, -90]], [[0, 90, 90], [92, 92, 0]], 'hand0', [30, GROUND]) },
  pushup: { top: P(-104, [[0, 0], [4, 4]], [[78, 78, 0], [78, 78, 0]], 'hand0', [30, GROUND]), bottom: P(-96, [[50, -45], [52, -43]], [[84, 84, 0], [84, 84, 0]], 'hand0', [30, GROUND]) },
  invrow: { top: P(-100, [[-170, -170], [-165, -165]], [[80, 80, 180], [80, 80, 180]], 'hand0', [34, 62], [[14, 60, 50, 4]]), bottom: P(-94, [[-170, -170], [-165, -165]], [[86, 86, 180], [86, 86, 180]], 'hand0', [34, 62], [[14, 60, 50, 4]]) },
  // うつ伏せで腕を前に伸ばす → 胸を少し浮かせて肘をわき腹へ引く
  pronerow: { top: P(-88, [[-100, -100], [-96, -96]], [[90, 90, 90], [92, 92, 90]], 'hip', [66, 85]), bottom: P(-76, [[70, -120], [74, -116]], [[90, 90, 90], [92, 92, 90]], 'hip', [66, 85]) },
  pikepushup: { top: P(-130, [[-20, -20], [-18, -18]], [[25, 25, 90], [27, 27, 90]], 'ankle0', [92, GROUND]), bottom: P(-150, [[40, -40], [42, -38]], [[28, 28, 90], [30, 30, 90]], 'ankle0', [92, GROUND]) },
  mountainclimber: { top: P(-104, [[0, 0], [4, 4]], [[78, 78, 0], [-70, 20, 0]], 'hand0', [30, GROUND]), bottom: P(-104, [[0, 0], [4, 4]], [[-70, 20, 0], [78, 78, 0]], 'hand0', [30, GROUND]) },
};

/** ストレッチ: 名前のキーワード → [始めのポーズ, 終わりのポーズ]（同じなら静止） */
const S = {
  calfWall: P(20, [[150, 150], [145, 145]], [[20, 0], [-30, -30]], 'ankle0', [70, GROUND], [[96, 20, 4, 70]]),
  calfBent: P(20, [[150, 150], [145, 145]], [[20, 0], [-20, -40]], 'ankle0', [70, GROUND], [[96, 20, 4, 70]]),
  ham: P(78, [[15, 15], [10, 10]], [[28, 28, 150], [-6, 0]], 'ankle1', [54, GROUND]),
  quad: P(0, [[15, 15], [-30, 150]], [[0, 0], [-15, 165, 180]], 'ankle0', [62, GROUND]),
  hipFlexor: P(-6, [[5, 5], [-5, -5]], [[75, 5], [-30, -90, 0]], 'ankle0', [78, GROUND]),
  fig4: P(-90, [[80, 80], [100, 100]], [[140, 60], [150, -10]], 'hip', [50, 87]),
  cat: P(-96, [[0, 0], [5, 5]], [[0, 90, 90], [5, 90, 90]], 'hand0', [30, GROUND]),
  cow: P(-84, [[0, 0], [5, 5]], [[0, 90, 90], [5, 90, 90]], 'hand0', [30, GROUND]),
  sit: P(-10, [[60, 70], [50, 60]], [[90, 90, 180], [85, 85, 180]], 'hip', [40, 86]),
  sitReach: P(45, [[85, 90], [80, 88]], [[90, 90, 180], [85, 85, 180]], 'hip', [40, 86]),
  child: P(100, [[92, 90], [94, 90]], [[59, -90, -90], [57, -90, -90]], 'knee0', [52, 88]),
  supine: P(-90, [[90, 90], [88, 88]], [[90, 90, 180], [92, 92, 180]], 'hip', [62, 87]),
  supineTowel: P(-90, [[-150, -160], [-145, -155]], [[180, 180, 270], [92, 92, 180]], 'hip', [62, 87]),
  kneeDrop: P(-90, [[-90, -90], [90, 90]], [[130, 24], [100, 40]], 'hip', [56, 87]),
  butterfly: P(-90, [[90, 90], [88, 88]], [[150, 30], [120, 40]], 'hip', [56, 87]),
  legsWall: P(-90, [[90, 90], [88, 88]], [[180, 180, 270], [178, 178, 270]], 'hip', [78, 87], [[90, 10, 4, 80]]),
  swingA: P(0, [[30, 60], [-20, -10]], [[0, 0], [-40, -30]], 'ankle0', [62, GROUND]),
  swingB: P(0, [[30, 60], [-20, -10]], [[0, 0], [60, 40]], 'ankle0', [62, GROUND]),
  kneeCircle: P(0, [[30, 60], [-20, -10]], [[0, 0], [100, 0]], 'ankle0', [62, GROUND]),
  runA: ICON_RUN[0],
  runB: ICON_RUN[1],
  sumoA: P(5, [[40, 80], [35, 75]], [[35, 0], [-35, 0]], 'hip', [60, 58]),
  sumoB: P(10, [[50, 90], [45, 85]], [[70, 0], [-70, 0]], 'hip', [60, 66]),
  sideA: P(0, [[20, 40], [-10, 20]], [[25, -5], [-25, 5]], 'hip', [60, 57]),
  sideB: P(0, [[20, 40], [-10, 20]], [[10, 0], [-10, 0]], 'hip', [64, 57]),
  stand: STAND,
  ball: P(10, [[40, 90], [30, 80]], [[60, -30], [10, 40, 90]], 'ankle0', [56, GROUND]),
};

const STRETCH_RULES = [
  [/ふくらはぎ（膝を曲げて）|ヒラメ/, ['calfBent', 'calfBent']],
  [/ふくらはぎをほぐす|足裏/, ['ball', 'ball']],
  [/タオル/, ['supineTowel', 'supineTowel']],
  [/足首回し/, ['calf', 'calf']],
  [/ふくらはぎ|カーフ/, ['calfWall', 'calfWall']],
  [/ハムストリングス/, ['ham', 'ham']],
  [/太もも前/, ['quad', 'quad']],
  [/股関節の前|腸腰筋/, ['hipFlexor', 'hipFlexor']],
  [/4の字|お尻/, ['fig4', 'fig4']],
  [/キャット/, ['cat', 'cow']],
  [/ワールド|ランジ/, ['stand', 'hipFlexor']],
  [/90\/90|開脚|内転筋/, ['sit', 'sitReach']],
  [/チャイルド/, ['child', 'child']],
  [/膝倒し|ひねり/, ['supine', 'kneeDrop']],
  [/合せき/, ['butterfly', 'butterfly']],
  [/壁に上げる/, ['legsWall', 'legsWall']],
  [/腹式呼吸/, ['supine', 'supine']],
  [/レッグスイング/, ['swingA', 'swingB']],
  [/股関節回し/, ['swingA', 'kneeCircle']],
  [/ジョグ|ダッシュ/, ['runA', 'runB']],
  [/シコ|相撲/, ['sumoA', 'sumoB']],
  [/サイドステップ|クロスステップ/, ['sideA', 'sideB']],
];

/** ストレッチの種目名 → [始め, 終わり]（分からなければ立ち姿） */
export function stretchPoses(name) {
  const hit = STRETCH_RULES.find(([re]) => re.test(name));
  if (!hit) return [STAND, STAND];
  return hit[1].map((k) => (k === 'calf' ? STRENGTH_POSES.calf.top : S[k]));
}

export const ALL_STRETCH_KEYS = Object.keys(S);

/** 休憩中の足踏み（腕も振る）と、ジャンプ（しゃがむ → 空中でバンザイ） */
export const MARCH_POSES = [
  P(2, [[-28, 30], [30, 95]], [[68, 0], [0, 0]], 'ankle1', [62, GROUND]),
  P(2, [[30, 95], [-28, 30]], [[0, 0], [68, 0]], 'ankle0', [62, GROUND]),
];
/** 休憩中のダンス: 足踏みしながら、こぶしを交互に突き上げる */
export const DANCE_POSES = [
  P(4, [[118, 168], [-30, 25]], [[62, -8], [0, 0]], 'ankle1', [62, GROUND]),
  P(4, [[-30, 25], [118, 168]], [[0, 0], [62, -8]], 'ankle0', [62, GROUND]),
];
export const JUMP_POSES = {
  crouch: P(22, [[-45, -25], [-40, -20]], [[58, -26], [56, -28]], 'ankle0', [60, GROUND]),
  // 腕を前後に大きく広げてバンザイ、脚は曲げて跳ぶ
  air: P(-6, [[150, 162], [-148, -164]], [[25, -35, 120], [-15, -60, 110]], 'ankle0', [60, GROUND]),
};
export const STAND_POSE = STAND;
export { S as STRETCH_POSE_LIB };
