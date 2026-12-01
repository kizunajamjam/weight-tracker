// Chart.js の薄いラッパー（CDN が読めない場合もアプリ全体は動くようにする）
const instances = new Map();

export const GRID = 'rgba(148,163,184,.25)';
export const TICK = { color: '#8a94a6', font: { size: 10 } };

export function renderChart(canvasId, config) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  instances.get(canvasId)?.destroy();
  instances.delete(canvasId);
  if (typeof window.Chart === 'undefined') {
    canvas.parentElement.innerHTML = '<div class="chart-fallback">グラフを表示できません（通信状態を確認してください）</div>';
    return null;
  }
  const chart = new window.Chart(canvas.getContext('2d'), config);
  instances.set(canvasId, chart);
  describeChart(canvas, config);
  return chart;
}

/**
 * グラフの内容を文章にして、読み上げで分かるようにする（JIS X 8341-3 1.1.1 非テキストコンテンツ）。
 * 期間と、各系列の最初・最新の値を書く
 */
export function chartSummary(config) {
  const labels = config.data?.labels ?? [];
  const fmt = config.options?.scales?.y?.ticks?.callback;
  const val = (v) => (v == null ? null : typeof fmt === 'function' ? fmt(v) : Math.round(v * 10) / 10);
  const parts = (config.data?.datasets ?? []).map((ds) => {
    const pts = (ds.data ?? []).map((v, i) => ({ v: typeof v === 'object' && v != null ? v.y : v, i })).filter((p) => p.v != null);
    if (!pts.length) return null;
    const first = pts[0]; const last = pts[pts.length - 1];
    return `${ds.label ?? '値'}: ${labels[first.i] ?? ''} ${val(first.v)} → ${labels[last.i] ?? ''} ${val(last.v)}`;
  }).filter(Boolean);
  const range = labels.length ? `${labels[0]}〜${labels[labels.length - 1]}` : '';
  return `グラフ（${range}）。${parts.join('。')}`;
}

function describeChart(canvas, config) {
  try {
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', chartSummary(config));
  } catch { /* 説明を付けられなくても表示は続ける */ }
}

/** root 内のグラフだけ破棄（既存アプリのグラフには触れない） */
export function destroyIn(root) {
  for (const [id, c] of instances) {
    if (!document.getElementById(id) || root.contains(document.getElementById(id))) { c.destroy(); instances.delete(id); }
  }
}

/** 日付ラベルを間引く x 軸 */
export function dateAxis(labels, maxTicks = 7) {
  const step = Math.max(1, Math.ceil(labels.length / maxTicks));
  return {
    ticks: { ...TICK, autoSkip: false, maxRotation: 0, callback: (v, i) => (i % step === 0 ? labels[i] : '') },
    grid: { color: (c) => (c.index % step === 0 ? GRID : 'transparent') },
  };
}
