/**
 * 차트 공통 계층 (Chart.js 래퍼).
 *
 * 화면 코드는 여기의 빌더만 쓰고 Chart.js 옵션을 직접 만들지 않는다.
 * 색은 CSS 토큰(--series-1 … --series-8 등)에서 읽으므로 테마를 바꾸면 차트도 따라 바뀐다.
 *
 * 차트 작성 원칙
 *  - 계열이 하나면 계열색 1번만 쓴다. 막대마다 다른 색을 칠하지 않는다.
 *  - 계열색은 순서대로 배정하고 8개를 넘기지 않는다 (넘으면 '기타'로 묶거나 상위 N개만).
 *  - y축은 하나만 쓴다. 단위·규모가 다른 지표는 차트를 나눈다.
 *  - 상태색(양호·주의·위험)은 의미가 있을 때만 쓰고 계열색과 섞지 않는다.
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});
  const instances = [];

  const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  /** '#rrggbb' → 'rgba(r,g,b,a)' */
  function alpha(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /** 현재 테마의 차트 색 */
  function theme() {
    return {
      series: [1, 2, 3, 4, 5, 6, 7, 8].map(i => cssVar(`--series-${i}`)),
      muted: cssVar('--series-muted'),
      grid: cssVar('--chart-grid'),
      ink: cssVar('--ink'),
      ink2: cssVar('--ink-2'),
      ink3: cssVar('--ink-3'),
      surface: cssVar('--surface'),
      good: cssVar('--good'),
      warn: cssVar('--warn'),
      bad: cssVar('--bad'),
      markWarn: cssVar('--mark-warn'),
      markBad: cssVar('--mark-bad'),
    };
  }

  const reducedMotion = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** 테마가 바뀔 때마다 Chart.js 전역 기본값을 다시 맞춘다 */
  function applyDefaults() {
    const t = theme();
    Chart.defaults.color = t.ink3;
    Chart.defaults.borderColor = t.grid;
    Chart.defaults.font.family = cssVar('--font') || 'sans-serif';
    Chart.defaults.font.size = 11;
    Chart.defaults.animation.duration = reducedMotion() ? 0 : 350;
    Chart.defaults.plugins.legend.labels.boxWidth = 10;
    Chart.defaults.plugins.legend.labels.boxHeight = 10;
    Chart.defaults.plugins.legend.labels.padding = 12;
    Chart.defaults.plugins.legend.labels.color = t.ink2;
    Chart.defaults.plugins.tooltip.backgroundColor = t.ink;
    Chart.defaults.plugins.tooltip.titleColor = t.surface;
    Chart.defaults.plugins.tooltip.bodyColor = t.surface;
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 6;
    Chart.defaults.plugins.tooltip.boxPadding = 4;
  }

  function create(canvasId, config) {
    const canvas = typeof canvasId === 'string' ? document.getElementById(canvasId) : canvasId;
    if (!canvas) return null;
    const chart = new Chart(canvas, config);
    instances.push(chart);
    return chart;
  }

  function destroyAll() {
    instances.splice(0).forEach(c => c.destroy());
  }

  /** 특정 요소 안의 차트만 없앤다 (화면 일부만 다시 그릴 때) */
  function destroyWithin(container) {
    for (let i = instances.length - 1; i >= 0; i--) {
      if (container.contains(instances[i].canvas)) instances.splice(i, 1)[0].destroy();
    }
  }

  const axis = (t, extra = {}) => ({ grid: { color: t.grid, drawTicks: false }, border: { display: false }, ticks: { padding: 6 }, ...extra });
  const noGridAxis = (extra = {}) => ({ grid: { display: false }, border: { display: false }, ...extra });

  /** 기준선(평균·중앙값 등)을 그리는 플러그인. 가로 막대 차트의 x값 위치에 세로 점선을 긋는다 */
  const refLinePlugin = {
    id: 'refLines',
    afterDatasetsDraw(chart, _args, opts) {
      const lines = (opts && opts.lines) || [];
      const { ctx, chartArea, scales } = chart;
      lines.forEach(line => {
        const x = scales.x.getPixelForValue(line.value);
        if (x < chartArea.left || x > chartArea.right) return;
        ctx.save();
        ctx.strokeStyle = line.color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(x, chartArea.top);
        ctx.lineTo(x, chartArea.bottom);
        ctx.stroke();
        ctx.restore();
      });
    },
  };

  /**
   * 가로 막대 (순위 비교). 계열 하나.
   * @param {string[]} labels
   * @param {number[]} values
   * @param {object} [o]
   * @param {(v:number)=>string} [o.fmt]      값 표시 형식
   * @param {string[]} [o.colors]             막대별 색 (기준 미달 강조 등 의미가 있을 때만)
   * @param {{value:number,color:string}[]} [o.refLines] 기준선
   * @param {string} [o.label]                툴팁에 붙는 계열 이름
   */
  function barH(canvasId, labels, values, o = {}) {
    const t = theme();
    const fmt = o.fmt || (v => v);
    return create(canvasId, {
      type: 'bar',
      data: { labels, datasets: [{ label: o.label || '', data: values, backgroundColor: o.colors || t.series[0], borderRadius: 3, maxBarThickness: 18 }] },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: c => (o.label ? o.label + ': ' : '') + fmt(c.raw) } },
          refLines: { lines: o.refLines || [] },
        },
        scales: { x: axis(t, { ticks: { callback: v => fmt(v), padding: 6 } }), y: noGridAxis({ ticks: { color: t.ink2 } }) },
      },
      plugins: [refLinePlugin],
    });
  }

  /**
   * 세로 막대. 계열이 여러 개면 묶은 막대로 그린다.
   * @param {{label:string, data:number[], color?:string, colors?:string[]}[]} series
   */
  function bars(canvasId, labels, series, o = {}) {
    const t = theme();
    const fmt = o.fmt || (v => v);
    return create(canvasId, {
      type: 'bar',
      data: {
        labels,
        datasets: series.map((s, i) => ({
          label: s.label, data: s.data, backgroundColor: s.colors || s.color || t.series[i],
          borderRadius: 4, maxBarThickness: 44, categoryPercentage: .7, barPercentage: .82,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: series.length > 1, align: 'end' },
          tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmt(c.raw)}` } },
        },
        scales: { y: axis(t, { ticks: { callback: v => fmt(v), padding: 6 } }), x: noGridAxis() },
      },
    });
  }

  /**
   * 꺾은선 (시간 추이).
   * @param {{label:string, data:(number|null)[], color?:string, fill?:boolean, dash?:boolean}[]} series
   */
  function lines(canvasId, labels, series, o = {}) {
    const t = theme();
    const fmt = o.fmt || (v => v);
    return create(canvasId, {
      type: 'line',
      data: {
        labels,
        datasets: series.map((s, i) => {
          const color = s.color || t.series[i];
          return {
            label: s.label, data: s.data, borderColor: color, backgroundColor: s.fill ? alpha(color, .12) : color,
            fill: !!s.fill, tension: 0, borderWidth: 2, pointRadius: 4, pointHoverRadius: 6,
            pointBackgroundColor: color, pointBorderColor: t.surface, pointBorderWidth: 2,
            borderDash: s.dash ? [6, 4] : undefined, spanGaps: true,
          };
        }),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: series.length > 1, align: 'end', position: o.legendPosition || 'top' },
          tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw == null ? '-' : fmt(c.raw)}` } },
        },
        // 면을 채운 선은 0부터 그린다. 바닥이 0이 아니면 채운 면적이 크기를 과장한다
        scales: { y: axis(t, { beginAtZero: series.some(s => s.fill), ticks: { callback: v => fmt(v), padding: 6 } }), x: noGridAxis() },
      },
    });
  }

  /** 도넛 (전체 대비 비중). 조각은 6개 이하로만 쓴다 */
  function donut(canvasId, labels, values, o = {}) {
    const t = theme();
    const fmt = o.fmt || (v => v);
    const total = values.reduce((s, v) => s + v, 0);
    return create(canvasId, {
      type: 'doughnut',
      data: { labels, datasets: [{ data: values, backgroundColor: o.colors || t.series.slice(0, values.length), borderColor: t.surface, borderWidth: 2 }] },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '58%',
        plugins: {
          legend: { position: 'right' },
          tooltip: { callbacks: { label: c => `${c.label}: ${fmt(c.raw)} (${total ? Math.round((c.raw / total) * 1000) / 10 : 0}%)` } },
        },
      },
    });
  }

  /**
   * 폭포 차트 (손익 구조). 합계는 0에서 시작하는 막대, 증감은 직전 합계에서 이어지는 막대로 그린다.
   * @param {{label:string, value:number, kind:'total'|'delta'}[]} steps  delta 의 value 는 부호 있는 증감액
   */
  function waterfall(canvasId, steps, o = {}) {
    const t = theme();
    const fmt = o.fmt || (v => v);
    let running = 0;
    const ranges = steps.map(s => {
      if (s.kind === 'total') { running = s.value; return [0, s.value]; }
      const from = running;
      running += s.value;
      return [from, running];
    });
    const colors = steps.map(s => (s.kind === 'total' ? t.series[0] : s.value >= 0 ? t.series[5] : t.series[1]));
    return create(canvasId, {
      type: 'bar',
      data: { labels: steps.map(s => s.label), datasets: [{ data: ranges, backgroundColor: colors, borderRadius: 3, maxBarThickness: 64, borderSkipped: false }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: c => { const s = steps[c.dataIndex]; return (s.kind === 'delta' && s.value > 0 ? '+' : '') + fmt(s.value); } } },
        },
        scales: { y: axis(t, { ticks: { callback: v => fmt(v), padding: 6 } }), x: noGridAxis() },
      },
    });
  }

  UD.charts = { theme, alpha, applyDefaults, create, destroyAll, destroyWithin, barH, bars, lines, donut, waterfall };
})(typeof window !== 'undefined' ? window : globalThis);
