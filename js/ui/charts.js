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
  return chart;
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
