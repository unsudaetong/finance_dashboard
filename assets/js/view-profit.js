/**
 * 센터별 수익률 대시보드.
 *
 * 데이터: UD.state.profit.months = [{ sheetName, year, month, quarter, label, payLabel, centers[] }]
 *         centers[] = { name, drivers, margin(%), perDriver, net, supply, deposit }
 *
 * 탭: 단일 월 분석 / 월별 비교 / 분기별 비교 / 연도별 비교 / 센터 추적
 * 탭 내용은 처음 열 때 그린다.
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});
  const U = UD.utils;
  const C = UD.charts;
  const { esc, round1, round2, fmtInt, fmtAmount, amountSpan, sum, average, median, stddev, deltaHtml, kpi, chartPanel, legend, emptyState, $, $$ } = U;

  const pctFmt = v => `${v}%`;
  const wonFmt = v => `${fmtAmount(v)}원`;
  const months = () => UD.state.profit.months;

  // ── 집계 ──────────────────────────────────────────────────────

  /** 한 달치 센터 목록의 요약 통계 */
  function summarize(centers) {
    const margins = centers.map(c => c.margin);
    const perDrivers = centers.map(c => c.perDriver);
    const medMargin = round1(median(margins));
    const medPerDriver = Math.round(median(perDrivers));
    return {
      totalDeposit: sum(centers, c => c.deposit),
      totalNet: sum(centers, c => c.net),
      totalDrivers: sum(centers, c => c.drivers),
      avgMargin: round1(average(margins)),
      medMargin,
      sdMargin: round1(stddev(margins)),
      avgPerDriver: Math.round(average(perDrivers)),
      medPerDriver,
      needImprove: centers.filter(c => needsImprovement(c, medMargin, medPerDriver)).length,
    };
  }

  /** 개선 필요: 수익률 또는 기사당 순수익이 중앙값에 못 미치는 센터 */
  const needsImprovement = (c, medMargin, medPerDriver) => c.margin < medMargin || c.perDriver < medPerDriver;

  /**
   * 여러 달을 센터별로 합친다 (분기·연도 집계).
   * 금액은 합계, 기사수·기사당 순수익은 월평균, 수익률은 합산 순수익 ÷ 합산 공급가액.
   */
  function mergeMonths(list) {
    const byName = {};
    list.flatMap(m => m.centers).forEach(c => {
      const a = (byName[c.name] = byName[c.name] || { name: c.name, drivers: 0, deposit: 0, supply: 0, net: 0, perDriver: 0, count: 0 });
      a.drivers += c.drivers; a.deposit += c.deposit; a.supply += c.supply; a.net += c.net; a.perDriver += c.perDriver; a.count++;
    });
    const centers = Object.values(byName).map(a => ({
      name: a.name, deposit: a.deposit, supply: a.supply, net: a.net,
      drivers: Math.round(a.drivers / a.count),
      perDriver: Math.round(a.perDriver / a.count),
      margin: a.supply > 0 ? round2((a.net / a.supply) * 100) : 0,
    }));
    return {
      centers,
      avgMargin: round1(average(centers.map(c => c.margin))),
      totalNet: sum(centers, c => c.net),
      totalDeposit: sum(centers, c => c.deposit),
      avgPerDriver: Math.round(average(centers.map(c => c.perDriver))),
    };
  }

  function groupBy(list, keyOf) {
    const groups = new Map();
    list.forEach(item => {
      const key = keyOf(item);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    return groups;
  }

  // ── 화면 틀 ───────────────────────────────────────────────────

  function render(selectedIdx) {
    const state = UD.state.profit;
    state.idx = Math.min(Math.max(selectedIdx, 0), state.months.length - 1);
    const sel = state.months[state.idx];
    const dash = $('#profitDashboard');
    C.destroyAll();
    UD.app.showScreen('profitDashboard', () => render(state.idx));

    const totalDrivers = sum(sel.centers, c => c.drivers);
    dash.innerHTML = `
      <div class="page-head">
        <button class="btn btn-quiet no-print" data-nav="upload-profit">${U.icon('back')} 다른 파일</button>
        <h1>센터별 수익률</h1>
        <span class="badge">${esc(sel.label)}</span>
        ${sel.payLabel ? `<span class="badge badge-neutral">${esc(sel.payLabel)}</span>` : ''}
        <span class="spacer"></span>
        <div class="page-meta">${U.dateStamp()} 기준<br>센터 ${sel.centers.length}곳 · 기사 ${fmtInt(totalDrivers)}명</div>
        <button class="btn no-print" data-export>${U.icon('image')} PNG 저장</button>
      </div>
      <div class="tabs" role="tablist">
        <button role="tab" data-tab="single">단일 월 분석</button>
        <button role="tab" data-tab="monthly">월별 비교</button>
        <button role="tab" data-tab="quarterly">분기별 비교</button>
        <button role="tab" data-tab="yearly">연도별 비교</button>
        <button role="tab" data-tab="tracking">센터 추적</button>
      </div>
      ${['single', 'monthly', 'quarterly', 'yearly', 'tracking'].map(p => `<div role="tabpanel" data-panel="${p}" hidden></div>`).join('')}
    `;
    $('[data-export]', dash).addEventListener('click', e => UD.app.exportPng(dash, `센터별수익률_${sel.label}`, e.currentTarget));

    const renderers = { single: renderSingle, monthly: renderMonthly, quarterly: renderQuarterly, yearly: renderYearly, tracking: renderTracking };
    const done = new Set();
    const show = U.wireTabs(dash, name => {
      if (done.has(name)) return;
      done.add(name);
      renderers[name]($(`[data-panel="${name}"]`, dash));
    });
    show('single');
  }

  // ── 단일 월 분석 ──────────────────────────────────────────────

  function renderSingle(panel) {
    const state = UD.state.profit;
    const sel = state.months[state.idx];
    const centers = sel.centers;
    const prev = state.idx > 0 ? state.months[state.idx - 1].centers : null;
    const s = summarize(centers);
    const p = prev ? summarize(prev) : null;
    const t = C.theme();

    const byMargin = [...centers].sort((a, b) => b.margin - a.margin);
    const byPerDriver = [...centers].sort((a, b) => b.perDriver - a.perDriver);
    const byNet = [...centers].sort((a, b) => b.net - a.net);
    const best = byMargin[0];
    const worst = byMargin.slice(-2).reverse();
    const barHeight = Math.max(320, centers.length * 26);
    const refLegend = legend([
      { label: '중앙값 이상', color: t.series[0] }, { label: '중앙값 미달', color: t.markWarn },
      { label: '평균', color: t.ink3, line: true }, { label: '중앙값', color: t.ink, line: true },
    ]);

    panel.innerHTML = `
      <div class="toolbar no-print">
        <select class="select select-inline" id="profitMonthSel" aria-label="분석할 월">
          ${state.months.map((m, i) => `<option value="${i}" ${i === state.idx ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
        </select>
        <input class="input" id="centerSearch" type="search" placeholder="센터 검색" aria-label="센터 검색">
      </div>
      <div class="kpis">
        ${kpi('총 센터 입금액', amountSpan(s.totalDeposit), `${esc(sel.label)} ${p && p.totalDeposit > 0 ? deltaHtml(round1(((s.totalDeposit - p.totalDeposit) / p.totalDeposit) * 100), '%') : ''}`)}
        ${kpi('총 회사 순수익', amountSpan(s.totalNet), `평균 수익률 ${s.avgMargin}% ${p && p.totalNet > 0 ? deltaHtml(round1(((s.totalNet - p.totalNet) / p.totalNet) * 100), '%') : ''}`)}
        ${kpi('기사당 평균 순수익', `${fmtInt(s.avgPerDriver)}<span class="unit">원</span>`, `중앙값 ${fmtInt(s.medPerDriver)}원 ${p ? deltaHtml(s.avgPerDriver - p.avgPerDriver, '원') : ''}`)}
        ${kpi('개선 필요 센터', `${s.needImprove}<span class="unit">/ ${centers.length}곳</span>`, `중앙값 미달 ${p ? deltaHtml(s.needImprove - p.needImprove, '곳', true) : ''}`)}
      </div>
      <div class="stats">
        <div class="stat"><div class="stat-tag">최고 수익률</div><div class="stat-value">${best.margin.toFixed(1)}%</div><div class="stat-note">${esc(best.name)}</div></div>
        <div class="stat"><div class="stat-tag">평균 ± 표준편차</div><div class="stat-value">${s.avgMargin}% ± ${s.sdMargin}</div><div class="stat-note">변동계수 ${s.avgMargin > 0 ? round1((s.sdMargin / s.avgMargin) * 100) : 0}%</div></div>
        <div class="stat"><div class="stat-tag">중앙값</div><div class="stat-value">${s.medMargin}%</div><div class="stat-note">개선 기준선</div></div>
        <div class="stat"><div class="stat-tag">최저 수익률</div><div class="stat-value">${byMargin[byMargin.length - 1].margin.toFixed(1)}%</div><div class="stat-note">${worst.map(c => esc(c.name)).join(' / ')}</div></div>
      </div>
      <div class="grid-2">
        ${chartPanel('센터별 수익률', 'cMargin', barHeight, '순수익 ÷ 공급가액', refLegend)}
        ${chartPanel('기사 1인당 순수익', 'cPerDriver', barHeight, '센터 순수익 ÷ 기사수', refLegend)}
      </div>
      <div class="grid-2">
        ${chartPanel('센터별 총 순수익', 'cNet', barHeight)}
        ${chartPanel('순수익 비중', 'cShare', 320, '상위 5개 센터와 나머지')}
      </div>
      <h2 class="section-title">센터별 등급 평가</h2>
      <div class="table-wrap"><table id="gradeTable">
        <thead><tr>
          <th class="r">순위</th><th>센터명</th><th class="r">기사수</th><th class="r">수익률</th><th>등급</th>
          <th class="r">기사당 순수익</th><th>등급</th><th class="r">총 순수익</th><th class="r">점수</th><th>종합</th><th>판정</th>
          ${prev ? '<th class="r">전월 대비</th>' : ''}
        </tr></thead>
        <tbody>${gradeRows(byMargin, s, prev)}</tbody>
      </table></div>
      <h2 class="section-title">개선 대상 센터</h2>
      <div class="table-wrap"><table>
        <thead><tr>
          <th class="r">#</th><th>센터명</th><th class="r">수익률</th><th class="r">중앙값 대비</th>
          <th class="r">기사당 순수익</th><th class="r">중앙값 대비</th><th class="r">총 순수익</th><th class="r">중앙값 도달 시 추가수익</th>
        </tr></thead>
        <tbody>${improveRows(centers, s)}</tbody>
      </table></div>
    `;

    const colorBy = (list, pick, med) => list.map(c => (pick(c) >= med ? t.series[0] : t.markWarn));
    C.barH('cMargin', byMargin.map(c => c.name), byMargin.map(c => c.margin), {
      fmt: pctFmt, label: '수익률', colors: colorBy(byMargin, c => c.margin, s.medMargin),
      refLines: [{ value: s.avgMargin, color: t.ink3 }, { value: s.medMargin, color: t.ink }],
    });
    C.barH('cPerDriver', byPerDriver.map(c => c.name), byPerDriver.map(c => c.perDriver), {
      fmt: wonFmt, label: '기사당 순수익', colors: colorBy(byPerDriver, c => c.perDriver, s.medPerDriver),
      refLines: [{ value: s.avgPerDriver, color: t.ink3 }, { value: s.medPerDriver, color: t.ink }],
    });
    C.barH('cNet', byNet.map(c => c.name), byNet.map(c => c.net), { fmt: wonFmt, label: '총 순수익' });

    // 비중은 조각이 많으면 읽기 어려워 상위 5개 + 기타로 묶는다
    const top = byNet.filter(c => c.net > 0).slice(0, 5);
    const restNet = sum(byNet.filter(c => c.net > 0).slice(5), c => c.net);
    C.donut('cShare', [...top.map(c => c.name), ...(restNet > 0 ? ['기타'] : [])], [...top.map(c => c.net), ...(restNet > 0 ? [restNet] : [])], {
      fmt: wonFmt, colors: [...t.series.slice(0, top.length), ...(restNet > 0 ? [t.muted] : [])],
    });

    U.wireTableSort($('#gradeTable', panel));
    $('#profitMonthSel', panel).addEventListener('change', e => render(parseInt(e.target.value, 10)));
    $('#centerSearch', panel).addEventListener('input', U.debounce(e => {
      const q = e.target.value.trim().toLowerCase();
      $$('#gradeTable tbody tr', panel).forEach(tr => { tr.hidden = !tr.dataset.name.toLowerCase().includes(q); });
    }, 100));
  }

  /** 등급: 평균·중앙값 모두 이상 A / 중앙값 이상 B / 평균의 절반 이상 C / 그 미만 D */
  function grade(value, avg, med) {
    if (value >= avg && value >= med) return 'A';
    if (value >= med) return 'B';
    if (value >= avg * 0.5) return 'C';
    return 'D';
  }
  const GRADE = { A: ['good', '우수'], B: ['neutral', '양호'], C: ['warn', '보통'], D: ['bad', '개선'] };
  const GRADE_SCORE = { A: 4, B: 3, C: 2, D: 1 };
  const gradeChip = (g, withLabel = true) => `<span class="status ${GRADE[g][0]}">${g}${withLabel ? ' ' + GRADE[g][1] : ''}</span>`;

  function gradeRows(sorted, s, prev) {
    return sorted.map((c, i) => {
      const mg = grade(c.margin, s.avgMargin, s.medMargin);
      const pg = grade(c.perDriver, s.avgPerDriver, s.medPerDriver);
      const avg = (GRADE_SCORE[mg] + GRADE_SCORE[pg]) / 2;
      const overall = avg >= 3.5 ? 'A' : avg >= 2.5 ? 'B' : avg >= 1.5 ? 'C' : 'D';
      const weak = needsImprovement(c, s.medMargin, s.medPerDriver);
      let deltaCell = '';
      if (prev) {
        const before = prev.find(x => x.name === c.name);
        deltaCell = before
          ? `<td class="r" data-sort="${round1(c.margin - before.margin)}">${deltaHtml(round1(c.margin - before.margin), '%p')}</td>`
          : '<td class="r muted" data-sort="0">신규</td>';
      }
      return `<tr data-name="${esc(c.name)}">
        <td class="r muted">${i + 1}</td><td class="strong">${esc(c.name)}</td><td class="r">${c.drivers}</td>
        <td class="r" data-sort="${c.margin}">${c.margin.toFixed(1)}%</td><td data-sort="${GRADE_SCORE[mg]}">${gradeChip(mg)}</td>
        <td class="r" data-sort="${c.perDriver}">${fmtInt(c.perDriver)}원</td><td data-sort="${GRADE_SCORE[pg]}">${gradeChip(pg)}</td>
        <td class="r${c.net < 0 ? ' neg' : ''}" data-sort="${c.net}">${amountSpan(c.net)}</td>
        <td class="r strong">${Math.round((avg / 4) * 100)}</td><td data-sort="${GRADE_SCORE[overall]}">${gradeChip(overall, false)}</td>
        <td data-sort="${weak ? 0 : 1}"><span class="status ${weak ? 'warn' : 'good'}">${weak ? '개선 필요' : '양호'}</span></td>${deltaCell}
      </tr>`;
    }).join('');
  }

  function improveRows(centers, s) {
    const list = centers.filter(c => needsImprovement(c, s.medMargin, s.medPerDriver)).sort((a, b) => a.margin - b.margin);
    if (!list.length) return '<tr><td colspan="8" class="muted" style="text-align:center;padding:24px">개선 대상 센터가 없습니다</td></tr>';
    return list.map((c, i) => {
      const gapMargin = c.margin - s.medMargin;
      const gapPerDriver = c.perDriver - s.medPerDriver;
      const upside = c.margin < s.medMargin ? Math.round((c.supply * (s.medMargin - c.margin)) / 100) : 0;
      const signed = (v, text) => `<span class="${v < 0 ? 'neg' : ''}">${v >= 0 ? '+' : ''}${text}</span>`;
      return `<tr>
        <td class="r muted">${i + 1}</td><td class="strong">${esc(c.name)}</td>
        <td class="r">${c.margin.toFixed(1)}%</td><td class="r">${signed(gapMargin, gapMargin.toFixed(1) + '%p')}</td>
        <td class="r">${fmtInt(c.perDriver)}원</td><td class="r">${signed(gapPerDriver, fmtInt(gapPerDriver) + '원')}</td>
        <td class="r${c.net < 0 ? ' neg' : ''}">${amountSpan(c.net)}</td><td class="r strong">${upside > 0 ? '+' + amountSpan(upside) : '-'}</td>
      </tr>`;
    }).join('');
  }

  // ── 월별 비교 ─────────────────────────────────────────────────

  function renderMonthly(panel) {
    const all = months();
    if (all.length < 2) { panel.innerHTML = emptyState('2개 이상의 월 데이터가 필요합니다', `현재 ${all.length}개 월 데이터`); return; }

    // 선 색은 센터에 고정한다: 전체 기간 순수익 상위 센터에 계열색을 순서대로 배정
    const ranked = mergeMonths(all).centers.sort((a, b) => b.net - a.net).slice(0, UD.config.maxSeries).map(c => c.name);
    const defaultFrom = Math.max(0, all.length - 3);

    panel.innerHTML = `
      <div class="toolbar no-print"><span class="toolbar-label">비교할 월</span>
        <div class="chips">${all.map((m, i) => `<button class="chip" data-idx="${i}" aria-pressed="${i >= defaultFrom}">${esc(m.label)}</button>`).join('')}</div>
      </div>
      <div id="mcBody"></div>`;

    const body = $('#mcBody', panel);
    const draw = () => {
      const picked = $$('.chip[aria-pressed="true"]', panel).map(c => all[parseInt(c.dataset.idx, 10)]);
      C.destroyWithin(body);
      if (!picked.length) { body.innerHTML = emptyState('비교할 월을 하나 이상 선택하세요'); return; }

      const labels = picked.map(m => m.label);
      const stats = picked.map(m => summarize(m.centers));
      const first = stats[0];
      const last = stats[stats.length - 1];
      const names = [...new Set(picked.flatMap(m => m.centers.map(c => c.name)))];
      const t = C.theme();

      body.innerHTML = `
        <div class="kpis">
          ${kpi('비교 기간', `${esc(labels[0])} ~ ${esc(labels[labels.length - 1])}`, `${picked.length}개 월`, 'small')}
          ${kpi('평균 수익률', `${last.avgMargin}%`, deltaHtml(round1(last.avgMargin - first.avgMargin), '%p'))}
          ${kpi('총 순수익', amountSpan(last.totalNet), first.totalNet > 0 ? deltaHtml(round1(((last.totalNet - first.totalNet) / first.totalNet) * 100), '%') : '')}
          ${kpi('센터 수', `${picked[picked.length - 1].centers.length}<span class="unit">곳</span>`, deltaHtml(picked[picked.length - 1].centers.length - picked[0].centers.length, '곳'))}
        </div>
        <div class="grid-2">
          ${chartPanel('월별 평균 수익률', 'mcMargin', 320)}
          ${chartPanel('월별 총 순수익', 'mcNet', 320)}
        </div>
        <div class="grid-1">${chartPanel('센터별 수익률 변화', 'mcCenters', 380, `전체 기간 순수익 상위 ${ranked.length}개 센터`)}</div>
        <h2 class="section-title">월별 비교표</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>센터명</th>${labels.map(l => `<th class="r">${esc(l)} 수익률</th><th class="r">기사당</th>`).join('')}<th class="r">변동</th></tr></thead>
          <tbody>${names.map(name => {
            const cells = picked.map(m => m.centers.find(c => c.name === name));
            const found = cells.filter(Boolean);
            const change = found.length >= 2 ? round1(found[found.length - 1].margin - found[0].margin) : null;
            return `<tr><td class="strong">${esc(name)}</td>${cells.map(c => (c
              ? `<td class="r">${c.margin.toFixed(1)}%</td><td class="r muted">${fmtInt(c.perDriver)}원</td>`
              : '<td class="r muted">-</td><td class="r muted">-</td>')).join('')}<td class="r">${change !== null ? deltaHtml(change, '%p') : '-'}</td></tr>`;
          }).join('')}</tbody>
        </table></div>`;

      C.lines('mcMargin', labels, [{ label: '평균 수익률', data: stats.map(x => x.avgMargin), fill: true }], { fmt: pctFmt });
      C.bars('mcNet', labels, [{ label: '총 순수익', data: stats.map(x => x.totalNet) }], { fmt: wonFmt });
      C.lines('mcCenters', labels, ranked.map((name, i) => ({
        label: name, color: t.series[i], data: picked.map(m => { const c = m.centers.find(x => x.name === name); return c ? c.margin : null; }),
      })), { fmt: pctFmt, legendPosition: 'bottom' });
    };

    $$('.chip', panel).forEach(chip => chip.addEventListener('click', () => {
      chip.setAttribute('aria-pressed', chip.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      draw();
    }));
    draw();
  }

  // ── 분기별 비교 ───────────────────────────────────────────────

  function renderQuarterly(panel) {
    const all = months();
    if (all.length < 3) { panel.innerHTML = emptyState('분기별 비교에는 3개 이상의 월 데이터가 필요합니다', `현재 ${all.length}개 월 데이터`); return; }
    const quarters = [...groupBy(all, m => `${m.year}년 ${m.quarter}분기`)].map(([label, list]) => ({ label, monthCount: list.length, ...mergeMonths(list) }));
    if (quarters.length < 2) { panel.innerHTML = emptyState('2개 이상의 분기 데이터가 필요합니다', `현재 ${quarters[0].label}만 있습니다`); return; }

    const labels = quarters.map(q => q.label);
    const last = quarters[quarters.length - 1];
    const prev = quarters[quarters.length - 2];
    panel.innerHTML = `
      <div class="kpis">
        ${kpi('분석 분기', `${esc(labels[0])} ~ ${esc(last.label)}`, `${quarters.length}개 분기`, 'small')}
        ${kpi('최근 분기 평균 수익률', `${last.avgMargin}%`, deltaHtml(round1(last.avgMargin - prev.avgMargin), '%p'))}
        ${kpi('최근 분기 총 순수익', amountSpan(last.totalNet), deltaHtml(round1(((last.totalNet - prev.totalNet) / Math.abs(prev.totalNet || 1)) * 100), '%'))}
        ${kpi('최근 분기 기사당 평균', `${fmtInt(last.avgPerDriver)}<span class="unit">원</span>`, deltaHtml(last.avgPerDriver - prev.avgPerDriver, '원'))}
      </div>
      <div class="grid-2">
        ${chartPanel('분기별 평균 수익률', 'qcMargin', 320)}
        ${chartPanel('분기별 총 순수익', 'qcNet', 320)}
      </div>
      <h2 class="section-title">분기별 요약</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>분기</th><th class="r">월 수</th><th class="r">센터 수</th><th class="r">평균 수익률</th><th class="r">총 순수익</th><th class="r">기사당 평균</th><th class="r">전분기 대비</th></tr></thead>
        <tbody>${quarters.map((q, i) => `<tr>
          <td class="strong">${esc(q.label)}</td><td class="r">${q.monthCount}</td><td class="r">${q.centers.length}</td><td class="r">${q.avgMargin}%</td>
          <td class="r">${amountSpan(q.totalNet)}</td><td class="r">${fmtInt(q.avgPerDriver)}원</td>
          <td class="r">${i > 0 ? deltaHtml(round1(q.avgMargin - quarters[i - 1].avgMargin), '%p') : '-'}</td></tr>`).join('')}</tbody>
      </table></div>`;
    C.lines('qcMargin', labels, [{ label: '평균 수익률', data: quarters.map(q => q.avgMargin), fill: true }], { fmt: pctFmt });
    C.bars('qcNet', labels, [{ label: '총 순수익', data: quarters.map(q => q.totalNet) }], { fmt: wonFmt });
  }

  // ── 연도별 비교 ───────────────────────────────────────────────

  function renderYearly(panel) {
    const years = [...groupBy(months(), m => m.year)].map(([year, list]) => ({ year, monthCount: list.length, ...mergeMonths(list) }));
    const labels = years.map(y => `${y.year}년`);
    const last = years[years.length - 1];
    const prev = years.length >= 2 ? years[years.length - 2] : null;

    panel.innerHTML = `
      <div class="kpis">${prev ? `
        ${kpi('비교 기간', `${years[0].year}년 ~ ${last.year}년`, `${years.length}개 연도`, 'small')}
        ${kpi('최근 연도 평균 수익률', `${last.avgMargin}%`, deltaHtml(round1(last.avgMargin - prev.avgMargin), '%p'))}
        ${kpi('최근 연도 총 순수익', amountSpan(last.totalNet), prev.totalNet ? deltaHtml(round1(((last.totalNet - prev.totalNet) / Math.abs(prev.totalNet)) * 100), '%') : '')}
        ${kpi('최근 연도 기사당 평균', `${fmtInt(last.avgPerDriver)}<span class="unit">원</span>`, deltaHtml(last.avgPerDriver - prev.avgPerDriver, '원'))}` : `
        ${kpi('분석 연도', `${last.year}년`, `${last.monthCount}개 월 데이터`, 'small')}
        ${kpi('평균 수익률', `${last.avgMargin}%`, `센터 ${last.centers.length}곳`)}
        ${kpi('총 순수익', amountSpan(last.totalNet), '연간 합계')}
        ${kpi('기사당 평균', `${fmtInt(last.avgPerDriver)}<span class="unit">원</span>`, '월평균')}`}
      </div>
      ${prev ? '' : `<p class="panel-note" style="margin:-8px 0 16px">데이터가 한 해뿐이라 연도 간 비교는 다음 해 자료가 쌓이면 표시됩니다. 연도별 월 수가 다르면 합계는 직접 비교하기 어렵습니다.</p>`}
      <div class="grid-2">
        ${chartPanel('연도별 평균 수익률', 'ycMargin', 320)}
        ${chartPanel('연도별 총 순수익', 'ycNet', 320, '집계된 월 수가 다르면 합계가 달라집니다')}
      </div>
      <h2 class="section-title">연도별 요약</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>연도</th><th class="r">월 수</th><th class="r">센터 수</th><th class="r">평균 수익률</th><th class="r">총 입금액</th><th class="r">총 순수익</th><th class="r">기사당 평균</th></tr></thead>
        <tbody>${years.map(y => `<tr>
          <td class="strong">${y.year}년</td><td class="r">${y.monthCount}</td><td class="r">${y.centers.length}</td><td class="r">${y.avgMargin}%</td>
          <td class="r">${amountSpan(y.totalDeposit)}</td><td class="r">${amountSpan(y.totalNet)}</td><td class="r">${fmtInt(y.avgPerDriver)}원</td></tr>`).join('')}</tbody>
      </table></div>`;
    C.bars('ycMargin', labels, [{ label: '평균 수익률', data: years.map(y => y.avgMargin) }], { fmt: pctFmt });
    C.bars('ycNet', labels, [{ label: '총 순수익', data: years.map(y => y.totalNet) }], { fmt: wonFmt });
  }

  // ── 센터 추적 ─────────────────────────────────────────────────

  function renderTracking(panel) {
    const all = months();
    if (all.length < 2) { panel.innerHTML = emptyState('2개 이상의 월 데이터가 필요합니다', `현재 ${all.length}개 월 데이터`); return; }
    const names = [...new Set(all.flatMap(m => m.centers.map(c => c.name)))].sort((a, b) => a.localeCompare(b, 'ko'));
    panel.innerHTML = `
      <div class="toolbar no-print"><span class="toolbar-label">센터</span>
        <select class="select select-inline" id="trackCenter" aria-label="추적할 센터">${names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select>
      </div>
      <div id="trackBody"></div>`;
    const body = $('#trackBody', panel);
    const select = $('#trackCenter', panel);

    const draw = () => {
      const name = select.value;
      C.destroyWithin(body);
      const history = all.map(m => ({ label: m.label, c: m.centers.find(x => x.name === name) })).filter(h => h.c);
      if (!history.length) { body.innerHTML = emptyState('해당 센터 데이터를 찾을 수 없습니다'); return; }
      const labels = history.map(h => h.label);
      const first = history[0].c;
      const last = history[history.length - 1].c;
      const t = C.theme();

      body.innerHTML = `
        <div class="kpis">
          ${kpi('최근 수익률', `${last.margin.toFixed(1)}%`, `${esc(labels[labels.length - 1])} ${deltaHtml(round1(last.margin - first.margin), '%p')}`)}
          ${kpi('최근 기사당 순수익', `${fmtInt(last.perDriver)}<span class="unit">원</span>`, deltaHtml(last.perDriver - first.perDriver, '원'))}
          ${kpi('최근 총 순수익', amountSpan(last.net), `기사 ${last.drivers}명`, last.net < 0 ? 'neg' : '')}
          ${kpi('추적 기간', `${history.length}<span class="unit">개월</span>`, `${esc(labels[0])} ~ ${esc(labels[labels.length - 1])}`)}
        </div>
        <div class="grid-2">
          ${chartPanel('수익률 추이', 'tkMargin', 300)}
          ${chartPanel('기사당 순수익 추이', 'tkPerDriver', 300)}
        </div>
        <div class="grid-1">${chartPanel('총 순수익 추이', 'tkNet', 300)}</div>
        <h2 class="section-title">${esc(name)} 월별 이력</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>기간</th><th class="r">기사수</th><th class="r">수익률</th><th class="r">전월 대비</th><th class="r">기사당 순수익</th><th class="r">전월 대비</th><th class="r">총 순수익</th></tr></thead>
          <tbody>${history.map((h, i) => {
            const before = i > 0 ? history[i - 1].c : null;
            return `<tr><td class="strong">${esc(h.label)}</td><td class="r">${h.c.drivers}</td><td class="r">${h.c.margin.toFixed(1)}%</td>
              <td class="r">${before ? deltaHtml(round1(h.c.margin - before.margin), '%p') : '-'}</td>
              <td class="r">${fmtInt(h.c.perDriver)}원</td><td class="r">${before ? deltaHtml(h.c.perDriver - before.perDriver, '원') : '-'}</td>
              <td class="r${h.c.net < 0 ? ' neg' : ''}">${amountSpan(h.c.net)}</td></tr>`;
          }).join('')}</tbody>
        </table></div>`;

      C.lines('tkMargin', labels, [{ label: '수익률', data: history.map(h => h.c.margin), fill: true }], { fmt: pctFmt });
      C.lines('tkPerDriver', labels, [{ label: '기사당 순수익', data: history.map(h => h.c.perDriver), fill: true }], { fmt: wonFmt });
      // 적자 월은 상태색으로 구분한다 (0 아래로 내려가는 막대와 함께 표시되므로 색만으로 구분하지 않는다)
      C.bars('tkNet', labels, [{ label: '총 순수익', data: history.map(h => h.c.net), colors: history.map(h => (h.c.net >= 0 ? t.series[0] : t.markBad)) }], { fmt: wonFmt });
    };
    select.addEventListener('change', draw);
    draw();
  }

  // ── 엑셀 구조 진단 창 ─────────────────────────────────────────

  /** 센터 데이터를 찾지 못했을 때 시트의 앞부분을 그대로 보여준다 (양식이 달라진 원인 파악용) */
  function showDiagnostic(rows, sheetName) {
    closeDiagnostic();
    const total = rows.length;
    const indexes = [...Array(Math.min(20, total)).keys(), ...Array.from({ length: Math.min(15, Math.max(0, total - 30)) }, (_, i) => 30 + i)];
    const bodyRows = indexes.map(r => {
      const row = rows[r] || [];
      const cells = Array.from({ length: 10 }, (_, c) => {
        const v = row[c];
        if (v === null || v === undefined) return '<td class="muted">-</td>';
        const text = String(v).replace(/\n/g, '↵').slice(0, 20);
        return `<td class="${typeof v === 'number' ? 'is-num' : ''}" title="${esc(text)}">${esc(text)}</td>`;
      }).join('');
      return `<tr><td class="is-row">[${r}]</td>${cells}</tr>`;
    }).join('');

    const back = document.createElement('div');
    back.className = 'modal-back';
    back.id = 'diagModal';
    back.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="diagTitle">
        <div class="modal-head">
          <div><h2 id="diagTitle">엑셀 구조 진단</h2><p class="panel-note">시트: ${esc(sheetName)} · 총 ${total}행</p></div>
          <button class="btn btn-sm" data-close>닫기</button>
        </div>
        <p class="modal-guide">이 시트에서 센터 데이터를 찾지 못했습니다. A·B열에 <strong>센터명, 입금액, 공급가액, 순수익, 기사당순수익</strong> 라벨이 있는지 확인하세요. 아래는 시트 앞부분이며 [숫자]는 0부터 세는 행 번호입니다.</p>
        <div class="table-wrap"><table class="diag-table">
          <thead><tr><th>행</th>${Array.from({ length: 10 }, (_, i) => `<th>열${i}</th>`).join('')}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table></div>
      </div>`;
    back.addEventListener('click', e => { if (e.target === back || e.target.closest('[data-close]')) closeDiagnostic(); });
    document.body.appendChild(back);
    $('[data-close]', back).focus();
  }

  function closeDiagnostic() {
    const old = document.getElementById('diagModal');
    if (old) old.remove();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDiagnostic(); });

  UD.views = UD.views || {};
  UD.views.profit = { render, showDiagnostic, summarize, mergeMonths };
})(typeof window !== 'undefined' ? window : globalThis);
