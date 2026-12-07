/**
 * 공통 유틸: 문자열 이스케이프, 숫자 포맷, 통계, DOM·알림 헬퍼.
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});

  // ── 문자열 ────────────────────────────────────────────────────

  const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  /**
   * HTML에 넣을 값을 이스케이프한다.
   * 엑셀에서 읽은 값(계정명·거래내용·센터명·파일명 등)은 반드시 이 함수를 거쳐 화면에 넣는다.
   */
  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ESCAPE_MAP[ch]);
  }

  /** 사용자에게 그대로 보여줘도 되는 오류. 화면 코드가 e.userFacing 을 보고 문구를 고른다 */
  function userError(message) {
    const e = new Error(message);
    e.userFacing = true;
    return e;
  }

  // ── 숫자 ──────────────────────────────────────────────────────

  const round1 = n => Math.round(n * 10) / 10;
  const round2 = n => Math.round(n * 100) / 100;

  /** 천 단위 구분 정수. 1234567.8 → '1,234,568' */
  const fmtInt = n => Math.round(n).toLocaleString('ko-KR');

  /** 금액 축약. 1억 이상 '16.5억', 1만 이상 '6,470만', 그 미만은 원 단위 */
  function fmtAmount(n) {
    if (Math.abs(n) >= 100000000) return (n / 100000000).toFixed(1) + '억';
    if (Math.abs(n) >= 10000) return Math.round(n / 10000).toLocaleString('ko-KR') + '만';
    return fmtInt(n);
  }

  /** 축약 금액에 원 단위 전체 값을 툴팁으로 붙인다 */
  const amountSpan = n => `<span title="${fmtInt(n)}원">${fmtAmount(n)}</span>`;

  const pct = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : 0);

  const sum = (list, pick) => list.reduce((s, x) => s + (pick ? pick(x) : x), 0);
  const average = list => (list.length ? sum(list) / list.length : 0);

  function median(list) {
    if (!list.length) return 0;
    const s = [...list].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function stddev(list) {
    if (list.length < 2) return 0;
    const avg = average(list);
    return Math.sqrt(sum(list, v => (v - avg) ** 2) / list.length);
  }

  /**
   * 증감 표시. 방향을 색과 화살표·부호로 함께 나타낸다.
   * @param {number|null} value 증감값
   * @param {'%'|'%p'|'원'|'개'|string} unit 단위. '%'·'%p'는 소수 1자리, '원'은 축약 금액
   * @param {boolean} [lowerIsBetter] 줄어드는 쪽이 좋은 지표(개선 필요 센터 수 등)
   */
  function deltaHtml(value, unit = '', lowerIsBetter = false) {
    if (value === null || value === undefined || isNaN(value)) return '<span class="delta flat">-</span>';
    const good = lowerIsBetter ? value < 0 : value > 0;
    const bad = lowerIsBetter ? value > 0 : value < 0;
    const cls = good ? 'up' : bad ? 'down' : 'flat';
    const arrow = value > 0 ? '▲' : value < 0 ? '▼' : '–';
    const sign = value > 0 ? '+' : '';
    const text = unit === '%' || unit === '%p' ? round1(value) : unit === '원' ? fmtAmount(value) : fmtInt(value);
    const title = unit === '원' ? ` title="${sign}${fmtInt(value)}원"` : '';
    return `<span class="delta ${cls}"${title}>${arrow} ${sign}${text}${esc(unit)}</span>`;
  }

  // ── 날짜 ──────────────────────────────────────────────────────

  const pad2 = n => String(n).padStart(2, '0');

  /** 2026.08.11 */
  function dateStamp(d = new Date()) {
    return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
  }

  /** 2026.08.11 09:30 */
  function dateTimeStamp(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return `${dateStamp(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // ── DOM ───────────────────────────────────────────────────────

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  function debounce(fn, wait = 150) {
    let timer;
    return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), wait); };
  }

  /** 아이콘 (index.html의 SVG 스프라이트 참조) */
  const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  /** 화면 하단 알림. type: 'info' | 'success' | 'error' */
  function toast(message, type = 'info', ms = 3800) {
    const host = $('#toastHost');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = message;
    host.appendChild(el);
    while (host.children.length > 3) host.firstElementChild.remove();   // 한꺼번에 많이 떠서 화면을 가리지 않게 한다
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 250);
    }, ms);
  }

  /** 데이터가 없거나 부족할 때 보여주는 안내 상자 */
  function emptyState(title, hint = '') {
    return `<div class="empty"><p class="empty-title">${esc(title)}</p>${hint ? `<p class="empty-hint">${esc(hint)}</p>` : ''}</div>`;
  }

  /**
   * 탭 전환을 연결한다. 버튼의 data-tab 값과 같은 data-panel 을 가진 패널을 보여준다.
   * @param {Element} scope 탭 버튼과 패널을 모두 포함하는 요소
   * @param {(tab:string)=>void} [onShow] 탭이 보일 때마다 호출 (지연 렌더링에 사용)
   */
  function wireTabs(scope, onShow) {
    const buttons = $$('[role="tab"]', scope);
    const show = name => {
      buttons.forEach(b => {
        const on = b.dataset.tab === name;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
      $$('[role="tabpanel"]', scope).forEach(p => { p.hidden = p.dataset.panel !== name; });
      if (onShow) onShow(name);
    };
    buttons.forEach((btn, i) => {
      btn.addEventListener('click', () => show(btn.dataset.tab));
      btn.addEventListener('keydown', e => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
        next.focus();
        show(next.dataset.tab);
      });
    });
    return show;
  }

  /**
   * 표 머리글 클릭 정렬. 셀의 data-sort 값(없으면 표시 글자)으로 비교한다.
   * 금액처럼 '1.5억'·'6,470만' 단위가 섞인 열은 data-sort 에 원 단위 숫자를 넣어야 정확하다.
   */
  function wireTableSort(table) {
    if (!table) return;
    const headers = $$('thead th', table);
    let sortedCol = -1;
    let dir = 1;
    headers.forEach((th, col) => {
      th.classList.add('sortable');
      th.tabIndex = 0;
      const run = () => {
        dir = sortedCol === col ? -dir : 1;
        sortedCol = col;
        headers.forEach(h => { h.classList.remove('sorted-asc', 'sorted-desc'); h.removeAttribute('aria-sort'); });
        th.classList.add(dir === 1 ? 'sorted-asc' : 'sorted-desc');
        th.setAttribute('aria-sort', dir === 1 ? 'ascending' : 'descending');
        const tbody = $('tbody', table);
        const key = tr => {
          const cell = tr.children[col];
          if (!cell) return '';
          const raw = cell.dataset.sort ?? cell.textContent.trim();
          const n = Number(raw);
          return raw !== '' && !isNaN(n) ? n : raw;
        };
        const rows = $$('tr', tbody).sort((a, b) => {
          const x = key(a);
          const y = key(b);
          if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
          return String(x).localeCompare(String(y), 'ko') * dir;
        });
        rows.forEach(r => tbody.appendChild(r));
      };
      th.addEventListener('click', run);
      th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(); } });
    });
  }

  // ── 화면 부품 ─────────────────────────────────────────────────
  // 인자로 받는 label·title 등은 코드에 적힌 고정 문구다. 엑셀에서 온 값을 넣을 때는 호출하는 쪽에서 esc() 한다.

  /** 지표 타일. valueHtml·subHtml 은 이미 만들어진 HTML */
  function kpi(label, valueHtml, subHtml = '', valueClass = '') {
    return `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value ${valueClass}">${valueHtml}</div><div class="kpi-sub">${subHtml}</div></div>`;
  }

  /** 차트 카드. height 는 차트 영역 높이(px) */
  function chartPanel(title, canvasId, height = 300, note = '', extraHtml = '') {
    return `<div class="panel"><h3 class="panel-title">${title}</h3>${note ? `<p class="panel-note">${note}</p>` : ''}${extraHtml}` +
      `<div class="chart-box" style="height:${height}px"><canvas id="${canvasId}" role="img" aria-label="${title}"></canvas></div></div>`;
  }

  /** 차트 아래에 두는 간단 범례. items: [{label, color, line?}] */
  function legend(items) {
    return `<div class="legend-inline">${items.map(i => `<span class="key"><span class="swatch${i.line ? ' line' : ''}" style="--c:${i.color}"></span>${i.label}</span>`).join('')}</div>`;
  }

  UD.utils = {
    esc, userError, round1, round2, fmtInt, fmtAmount, amountSpan, pct, sum, average, median, stddev, deltaHtml,
    dateStamp, dateTimeStamp, $, $$, debounce, icon, toast, emptyState, wireTabs, wireTableSort,
    kpi, chartPanel, legend,
  };
})(typeof window !== 'undefined' ? window : globalThis);
