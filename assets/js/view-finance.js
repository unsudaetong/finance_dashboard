/**
 * 재무관리 대시보드: 주간보고(통장현황·거래내역)와 월간보고(손익·개요·추이·비율·분기·연도).
 *
 * 데이터: UD.state.finance.months = [{ year, month, week, label, weekLabel, monthKey, monthId, D }]
 *         D = parse-finance.js 의 extractFinanceData() 결과
 *
 * 탭 내용은 처음 열 때 그린다.
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});
  const U = UD.utils;
  const C = UD.charts;
  const { esc, round1, fmtInt, fmtAmount, amountSpan, pct, sum, deltaHtml, kpi, chartPanel, emptyState, $, $$ } = U;

  const pctFmt = v => `${v}%`;
  const wonFmt = v => `${fmtAmount(v)}원`;
  const months = () => UD.state.finance.months;
  const negClass = v => (v < 0 ? ' neg' : '');

  /** 한 달치 자료에서 자주 쓰는 합계·비율 */
  function metrics(D) {
    return {
      totalBal: sum(D.accounts, a => a.end),
      totalPrev: sum(D.accounts, a => a.prev),
      totalIn: sum(D.transactions, t => t.in),
      totalOut: sum(D.transactions, t => t.out),
      opRate: pct(D.opIncome, D.revTotal),
      netRate: pct(D.netIncome, D.revTotal),
      grossRate: pct(D.grossProfit, D.revTotal),
      cogsRate: pct(D.cogsTotal, D.revTotal),
      sgaRate: pct(D.sgaTotal, D.revTotal),
    };
  }

  /** 재무비율을 판정 기준(config.ratioRules)에 따라 양호·주의·위험으로 나눈다 */
  function ratioStatus(key, value) {
    const rule = UD.config.ratioRules[key];
    const level = rule.higherIsBetter
      ? (value >= rule.good ? 'good' : value >= rule.warn ? 'warn' : 'bad')
      : (value <= rule.good ? 'good' : value <= rule.warn ? 'warn' : 'bad');
    return { level, text: { good: '양호', warn: '주의', bad: '위험' }[level] };
  }
  const ratioChip = (key, value) => { const s = ratioStatus(key, value); return `<span class="status ${s.level}">${s.text}</span>`; };

  /** 통장 색: 파일에 나온 순서대로 계열색을 배정. 8개를 넘으면 회색 */
  const accountColor = (t, i) => t.series[i] || t.muted;

  /** 조회 중인 달의 바로 앞 자료. 연속한 달이면 '전월', 아니면 'N월'로 부른다 */
  function previousOf(idx) {
    const prev = idx > 0 ? months()[idx - 1] : null;
    if (!prev) return null;
    const cur = months()[idx];
    const adjacent = cur.year * 12 + cur.month - (prev.year * 12 + prev.month) === 1;
    return { ...prev, short: adjacent ? '전월' : `${prev.year !== cur.year ? prev.year + '년 ' : ''}${prev.month}월` };
  }

  /** 증감률(%). 기준값이 0이면 계산하지 않는다 */
  const changeRate = (now, before) => (before ? round1(((now - before) / Math.abs(before)) * 100) : null);

  /** 자료 점검 결과. 확인할 항목이 있으면 펼쳐 볼 수 있는 알림, 없으면 통과 배지 */
  function integrityHtml(sel) {
    const issues = UD.parseFinance.checkIntegrity(sel.D, sel);
    if (!issues.length) return { badge: '<span class="status good" title="합계·이익 계산, 통장 잔액, 계정 지정을 점검했습니다">자료 점검 통과</span>', notice: '' };
    const warns = issues.filter(i => i.level === 'warn').length;
    return {
      badge: '',
      notice: `<details class="notice ${warns ? 'warn' : 'info'}"${warns ? ' open' : ''}>
        <summary>자료 점검: 확인할 항목 ${issues.length}건</summary>
        <ul>${issues.map(i => `<li><strong>${esc(i.title)}</strong><span>${esc(i.detail)}</span></li>`).join('')}</ul>
        <p>보고서 숫자는 엑셀에 적힌 값 그대로입니다. 원본 엑셀을 확인해 고친 뒤 다시 올리세요.</p>
      </details>`,
    };
  }

  function pageHead(title, sel, metaHtml, extraBadge = '') {
    const state = UD.state.finance;
    return `
      <div class="page-head">
        <button class="btn btn-quiet no-print" data-nav="upload-finance">${U.icon('back')} 파일 선택</button>
        <h1>${title}</h1>
        <select class="select select-inline" data-month aria-label="조회할 월">
          ${state.months.map((m, i) => `<option value="${i}" ${i === state.idx ? 'selected' : ''}>${esc(m.weekLabel)}</option>`).join('')}
        </select>
        ${extraBadge}
        <span class="spacer"></span>
        <div class="page-meta">${metaHtml}</div>
        <button class="btn no-print" data-export>${U.icon('image')} PNG 저장</button>
      </div>`;
  }

  function wireHead(dash, sel, title, rerender) {
    $('[data-month]', dash).addEventListener('change', e => rerender(parseInt(e.target.value, 10)));
    $('[data-export]', dash).addEventListener('click', e => UD.app.exportPng(dash, `${title}_${sel.weekLabel}`, e.currentTarget));
  }

  /** 탭 버튼·패널 틀을 만들고 지연 렌더링을 연결한다 */
  function mountTabs(dash, tabs) {
    const done = new Set();
    const show = U.wireTabs(dash, name => {
      if (done.has(name)) return;
      done.add(name);
      tabs.find(t => t.id === name).render($(`[data-panel="${name}"]`, dash));
    });
    show(tabs[0].id);
  }
  const tabsHtml = tabs => `
    <div class="tabs" role="tablist">${tabs.map(t => `<button role="tab" data-tab="${t.id}">${t.label}</button>`).join('')}</div>
    ${tabs.map(t => `<div role="tabpanel" data-panel="${t.id}" hidden></div>`).join('')}`;

  function select(idx) {
    const state = UD.state.finance;
    state.idx = Math.min(Math.max(idx, 0), state.months.length - 1);
    return state.months[state.idx];
  }

  // ════════════════════════════════════════════════════════════
  // 주간보고
  // ════════════════════════════════════════════════════════════

  function renderWeekly(idx) {
    if (!months().length) return;
    const sel = select(idx);
    const D = sel.D;
    const dash = $('#finWeeklyDashboard');
    C.destroyAll();
    UD.app.showScreen('finWeeklyDashboard', () => renderWeekly(UD.state.finance.idx));

    const tabs = [
      { id: 'bank', label: '통장현황', render: p => renderBank(p, D) },
      { id: 'tx', label: '거래내역', render: p => renderTransactions(p, D, sel) },
    ];
    const check = integrityHtml(sel);
    dash.innerHTML = pageHead('주간보고', sel,
      `${U.dateStamp()} 기준<br>거래 ${fmtInt(D.transactions.length)}건`,
      (sel.week ? `<span class="badge badge-neutral">${sel.week}주차</span>` : '') + check.badge) + check.notice + tabsHtml(tabs);
    wireHead(dash, sel, '주간보고', renderWeekly);
    mountTabs(dash, tabs);
  }

  function renderBank(panel, D) {
    const m = metrics(D);
    const t = C.theme();
    const net = m.totalIn - m.totalOut;
    const change = m.totalBal - m.totalPrev;

    if (!D.accounts.length) {
      panel.innerHTML = emptyState('통장 잔액 정보를 찾을 수 없습니다', '통장내역 시트가 있는 엑셀 파일을 업로드해 주세요');
      return;
    }

    const share = a => pct(a.end, m.totalBal);
    const topExpenses = Object.entries(D.transactions.reduce((acc, tx) => {
      if (tx.out > 0 && tx.acct) acc[tx.acct] = (acc[tx.acct] || 0) + tx.out;
      return acc;
    }, {})).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const topTx = [...D.transactions].sort((a, b) => b.out + b.in - (a.out + a.in)).slice(0, 10);

    panel.innerHTML = `
      <div class="bank-hero">
        <div class="bank-hero-top">
          <div>
            <div class="bank-total-label">전체 통장 잔액</div>
            <div class="bank-total" title="${fmtInt(m.totalBal)}원">${fmtAmount(m.totalBal)}<span class="unit">원</span></div>
            <div class="bank-total-sub">통장 ${D.accounts.length}개 · 전기 ${fmtAmount(m.totalPrev)}원 대비 ${deltaHtml(change, '원')}</div>
          </div>
        </div>
        <div class="share-bar" role="img" aria-label="통장별 잔액 비중">
          ${D.accounts.map((a, i) => `<span style="--c:${accountColor(t, i)};flex:${Math.max(share(a), 0.5)}" title="${esc(a.name)} ${share(a)}%"></span>`).join('')}
        </div>
        <div class="share-legend">${D.accounts.map((a, i) => `<span><span class="dot" style="--c:${accountColor(t, i)}"></span>${esc(a.name)} ${share(a)}%</span>`).join('')}</div>
      </div>
      <div class="kpis">
        ${kpi('당기 총 입금', amountSpan(m.totalIn), `${fmtInt(D.transactions.filter(x => x.in > 0).length)}건`)}
        ${kpi('당기 총 출금', amountSpan(m.totalOut), `${fmtInt(D.transactions.filter(x => x.out > 0).length)}건`)}
        ${kpi('순 현금흐름', `${net > 0 ? '+' : ''}${amountSpan(net)}`, net >= 0 ? '입금이 출금보다 많음' : '출금이 입금보다 많음', net < 0 ? 'neg' : '')}
        ${kpi('거래 건수', `${fmtInt(D.transactions.length)}<span class="unit">건</span>`, `계정 ${new Set(D.transactions.map(x => x.acct).filter(Boolean)).size}개`)}
      </div>
      <div class="bank-cards">
        ${D.accounts.map((a, i) => {
          const chg = a.end - a.prev;
          return `<div class="bank-card">
            <div class="bank-card-name"><span class="dot" style="--c:${accountColor(t, i)}"></span>${esc(a.name)}</div>
            <div class="bank-card-balance${negClass(a.end)}" title="${fmtInt(a.end)}원">${fmtAmount(a.end)}<span class="unit">원</span></div>
            <div class="kpi-sub">${deltaHtml(chg, '원')} <span>비중 ${share(a)}%</span></div>
            <dl class="bank-card-flow">
              <div><dt>전기 잔액</dt><dd>${fmtAmount(a.prev)}</dd></div>
              <div><dt>입금</dt><dd>${fmtAmount(a.totalIn || 0)}</dd></div>
              <div><dt>출금</dt><dd>${fmtAmount(a.totalOut || 0)}</dd></div>
            </dl>
          </div>`;
        }).join('')}
      </div>
      <div class="grid-2">
        ${chartPanel('통장별 입출금', 'fwkFlow', 300)}
        ${chartPanel('지출이 큰 계정', 'fwkExpense', 300, '출금액 상위 10개 계정')}
      </div>
      <h2 class="section-title">통장별 잔액 상세</h2>
      <div class="table-wrap"><table id="bankTable">
        <thead><tr><th>통장</th><th class="r">현재 잔액</th><th class="r">증감</th><th class="r">비중</th><th class="r">전기 잔액</th><th class="r">당기 입금</th><th class="r">당기 출금</th></tr></thead>
        <tbody>${D.accounts.map((a, i) => `<tr>
          <td class="strong"><span class="dot" style="--c:${accountColor(t, i)}"></span>${esc(a.name)}</td>
          <td class="r strong${negClass(a.end)}" data-sort="${a.end}">${amountSpan(a.end)}</td>
          <td class="r" data-sort="${a.end - a.prev}">${deltaHtml(a.end - a.prev, '원')}</td>
          <td class="r" data-sort="${share(a)}">${share(a)}%</td>
          <td class="r muted" data-sort="${a.prev}">${amountSpan(a.prev)}</td>
          <td class="r" data-sort="${a.totalIn || 0}">${amountSpan(a.totalIn || 0)}</td>
          <td class="r" data-sort="${a.totalOut || 0}">${amountSpan(a.totalOut || 0)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>합계</td><td class="r">${amountSpan(m.totalBal)}</td><td class="r">${deltaHtml(change, '원')}</td><td class="r">100%</td>
          <td class="r">${amountSpan(m.totalPrev)}</td><td class="r">${amountSpan(m.totalIn)}</td><td class="r">${amountSpan(m.totalOut)}</td></tr></tfoot>
      </table></div>
      <h2 class="section-title">금액이 큰 거래</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>날짜</th><th>거래내용</th><th>계정</th><th>통장</th><th class="r">출금</th><th class="r">입금</th></tr></thead>
        <tbody>${topTx.map(txRow(false)).join('')}</tbody>
      </table></div>`;

    // 통장별 입출금: 거래통합의 통장 표기 기준
    const flow = D.transactions.reduce((acc, tx) => {
      if (!tx.bank) return acc;
      const f = (acc[tx.bank] = acc[tx.bank] || { in: 0, out: 0 });
      f.in += tx.in; f.out += tx.out;
      return acc;
    }, {});
    const banks = Object.keys(flow);
    if (banks.length) {
      C.bars('fwkFlow', banks, [
        { label: '입금', data: banks.map(b => flow[b].in) },
        { label: '출금', data: banks.map(b => flow[b].out) },
      ], { fmt: wonFmt });
    }
    if (topExpenses.length) C.barH('fwkExpense', topExpenses.map(x => x[0]), topExpenses.map(x => x[1]), { fmt: wonFmt, label: '출금' });
    U.wireTableSort($('#bankTable', panel));
  }

  /** 거래 한 줄. withMemo=true 면 메모 열을 포함한다 */
  const txRow = withMemo => tx => `<tr>
    <td class="num muted">${esc(tx.date)}</td>
    <td class="clip" title="${esc(tx.desc)}">${esc(tx.desc)}</td>
    ${withMemo ? `<td class="clip muted" title="${esc(tx.memo)}">${esc(tx.memo)}</td>` : ''}
    <td>${tx.acct ? `<span class="tag">${esc(tx.acct)}</span>` : ''}</td>
    <td class="muted">${esc(tx.bank)}</td>
    <td class="r">${tx.out > 0 ? amountSpan(tx.out) : '<span class="muted">-</span>'}</td>
    <td class="r">${tx.in > 0 ? amountSpan(tx.in) : '<span class="muted">-</span>'}</td></tr>`;

  /** 화면에 걸러진 거래를 엑셀로 저장한다. 값은 모두 문자열·숫자 셀로 쓰므로 '='로 시작하는 내용도 수식으로 실행되지 않는다 */
  function exportTransactions(list, label) {
    const rows = [['거래일', '거래내용', '메모', '계정', '통장', '출금', '입금']]
      .concat(list.map(t => [t.date, t.desc, t.memo, t.acct, t.bank, t.out || null, t.in || null]));
    rows.push(['합계', '', '', '', '', sum(list, t => t.out), sum(list, t => t.in)]);
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = [12, 34, 30, 16, 18, 14, 14].map(wch => ({ wch }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, '거래내역');
    XLSX.writeFile(book, `거래내역_${String(label).replace(/[\\/:*?"<>|\s]+/g, '_')}_${U.dateStamp().replace(/\./g, '')}.xlsx`);
  }

  function renderTransactions(panel, D, sel) {
    const uniq = pick => [...new Set(D.transactions.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
    const option = v => `<option value="${esc(v)}">${esc(v)}</option>`;
    const pageSize = UD.config.txPageSize;
    let shown = pageSize;

    panel.innerHTML = `
      <div class="toolbar no-print">
        <select class="select select-inline" id="fBank" aria-label="통장"><option value="">전체 통장</option>${uniq(t => t.bank).map(option).join('')}</select>
        <select class="select select-inline" id="fAcct" aria-label="계정"><option value="">전체 계정</option>${uniq(t => t.acct).map(option).join('')}</select>
        <select class="select select-inline" id="fType" aria-label="입출금 구분">
          <option value="">입출금 전체</option><option value="out">출금만</option><option value="in">입금만</option>
        </select>
        <input class="input" id="fSearch" type="search" placeholder="거래내용·메모 검색" aria-label="거래내용·메모 검색">
        <span class="spacer"></span>
        <button class="btn" id="txExport">${U.icon('download')} 엑셀로 저장</button>
      </div>
      <div class="tx-summary" id="txSummary" aria-live="polite"></div>
      <div class="table-wrap scroll"><table>
        <thead><tr><th>날짜</th><th>거래내용</th><th>메모</th><th>계정</th><th>통장</th><th class="r">출금</th><th class="r">입금</th></tr></thead>
        <tbody id="txBody"></tbody>
      </table></div>
      <div id="txMore" style="text-align:center"></div>`;

    const filtered = () => {
      const bank = $('#fBank', panel).value;
      const acct = $('#fAcct', panel).value;
      const type = $('#fType', panel).value;
      const q = $('#fSearch', panel).value.trim().toLowerCase();
      return D.transactions.filter(tx =>
        (!bank || tx.bank === bank) && (!acct || tx.acct === acct) &&
        (type !== 'out' || tx.out > 0) && (type !== 'in' || tx.in > 0) &&
        (!q || tx.desc.toLowerCase().includes(q) || tx.memo.toLowerCase().includes(q)));
    };
    const draw = () => {
      const list = filtered();
      $('#txExport', panel).disabled = !list.length;

      $('#txSummary', panel).innerHTML =
        `<span>총 <strong>${fmtInt(list.length)}건</strong></span>` +
        `<span>출금 합계 <strong>${fmtAmount(sum(list, x => x.out))}원</strong></span>` +
        `<span>입금 합계 <strong>${fmtAmount(sum(list, x => x.in))}원</strong></span>`;
      $('#txBody', panel).innerHTML = list.length
        ? list.slice(0, shown).map(txRow(true)).join('')
        : '<tr><td colspan="7" class="muted" style="text-align:center;padding:28px">조건에 맞는 거래가 없습니다</td></tr>';
      $('#txMore', panel).innerHTML = list.length > shown
        ? `<button class="btn" id="txMoreBtn">${fmtInt(shown)}건 표시 중 · ${fmtInt(Math.min(pageSize, list.length - shown))}건 더 보기 (전체 ${fmtInt(list.length)}건)</button>`
        : '';
      const more = $('#txMoreBtn', panel);
      if (more) more.addEventListener('click', () => { shown += pageSize; draw(); });
    };
    const reset = () => { shown = pageSize; draw(); };
    ['fBank', 'fAcct', 'fType'].forEach(id => $('#' + id, panel).addEventListener('change', reset));
    $('#fSearch', panel).addEventListener('input', U.debounce(reset, 150));
    $('#txExport', panel).addEventListener('click', () => {
      try { exportTransactions(filtered(), sel.weekLabel); }
      catch (e) { console.error('엑셀 저장 실패:', e); U.toast('엑셀로 저장하지 못했습니다.', 'error'); }
    });
    draw();
  }

  // ════════════════════════════════════════════════════════════
  // 월간보고
  // ════════════════════════════════════════════════════════════

  function renderMonthly(idx) {
    if (!months().length) return;
    const sel = select(idx);
    const D = sel.D;
    const m = metrics(D);
    const dash = $('#finMonthlyDashboard');
    C.destroyAll();
    UD.app.showScreen('finMonthlyDashboard', () => renderMonthly(UD.state.finance.idx));

    const prev = previousOf(UD.state.finance.idx);
    const pm = prev ? metrics(prev.D) : null;
    const vs = html => (prev ? `<span class="vs">${esc(prev.short)} 대비 ${html}</span>` : '');
    const check = integrityHtml(sel);

    const tabs = [
      { id: 'pnl', label: '손익계산서', render: p => renderPnl(p, D, m, prev) },
      { id: 'overview', label: '경영 개요', render: p => renderOverview(p, D, m) },
      { id: 'trend', label: '월별 추이', render: renderTrend },
      { id: 'ratio', label: '재무비율', render: p => renderRatio(p, D, m) },
      { id: 'quarter', label: '분기별 비교', render: renderQuarterly },
      { id: 'year', label: '연도별 비교', render: renderYearly },
    ];
    dash.innerHTML = pageHead('월간보고', sel, `${U.dateStamp()} 기준<br>${months().length}개 월 데이터`, check.badge) + `
      <div class="kpis">
        ${kpi('매출액', amountSpan(D.revTotal), prev ? vs(deltaHtml(changeRate(D.revTotal, prev.D.revTotal), '%')) : `${D.revenue.length}개 항목`)}
        ${kpi('영업이익', amountSpan(D.opIncome), `영업이익률 ${m.opRate}% ${ratioChip('opRate', m.opRate)}${vs(deltaHtml(D.opIncome - (prev ? prev.D.opIncome : 0), '원'))}`, D.opIncome < 0 ? 'neg' : '')}
        ${kpi('경상이익', amountSpan(D.netIncome), `경상이익률 ${m.netRate}% ${ratioChip('netRate', m.netRate)}${vs(deltaHtml(D.netIncome - (prev ? prev.D.netIncome : 0), '원'))}`, D.netIncome < 0 ? 'neg' : '')}
        ${kpi('통장 잔액 합계', amountSpan(m.totalBal), prev ? vs(deltaHtml(m.totalBal - pm.totalBal, '원')) : `입금 ${fmtAmount(m.totalIn)} · 출금 ${fmtAmount(m.totalOut)}`)}
      </div>` + check.notice + tabsHtml(tabs) +
      `<p class="panel-note" style="margin-top:8px">${esc(D.company || '')}${D.company ? ' · ' : ''}${esc(sel.weekLabel)}</p>`;
    wireHead(dash, sel, '월간보고', renderMonthly);
    mountTabs(dash, tabs);
  }

  // ── 손익계산서 ────────────────────────────────────────────────

  /**
   * @param {object|null} prev 직전 자료 (previousOf 결과). 있으면 '전월'·'증감' 열을 붙인다
   */
  function renderPnl(panel, D, m, prev) {
    if (!D.revTotal && !D.cogs.length && !D.sga.length) {
      panel.innerHTML = emptyState('손익계산서 데이터가 없습니다', "이름에 '손익' 또는 '계정별원장'이 들어간 시트가 필요합니다. 엑셀에서 열어 저장한 파일인지도 확인하세요.");
      return;
    }
    const share = v => (D.revTotal ? v / D.revTotal : 0);
    const bar = ratio => `<span class="cell-bar" style="width:${Math.min(Math.abs(ratio) * 100, 100)}%"></span>`;
    const pctText = ratio => (ratio ? (ratio * 100).toFixed(2) + '%' : '');

    // 전월 비교 칸. 비용(매출원가·판관비)은 줄어드는 쪽이 좋은 방향이다
    const P = prev ? prev.D : null;
    const compare = (now, before, isCost) => (!P ? '' : before == null
      ? '<td class="r muted">-</td><td class="r muted">신규</td>'
      : `<td class="r muted">${amountSpan(before)}</td><td class="r">${deltaHtml(now - before, '원', isCost)}</td>`);
    const before = (list, name) => { const hit = list.find(x => x.name === name); return hit ? hit.amount : null; };

    const group = title => `<tr class="group"><td colspan="${P ? 7 : 5}">${title}</td></tr>`;
    const item = (key, isCost) => i => {
      const ratio = i.pct || share(i.amount);
      return `<tr><td class="r muted num">${i.no}</td><td class="indent">${esc(i.name)}</td>
        <td class="r${negClass(i.amount)}">${amountSpan(i.amount)}</td><td class="r muted">${pctText(ratio)}</td><td style="width:140px">${bar(ratio)}</td>
        ${compare(i.amount, P ? before(P[key], i.name) : null, isCost)}</tr>`;
    };
    const subtotal = (label, value, key, isCost) => `<tr class="subtotal"><td></td><td>${label}</td><td class="r${negClass(value)}">${amountSpan(value)}</td><td class="r">${pctText(share(value))}</td><td>${bar(share(value))}</td>${compare(value, P ? P[key] : null, isCost)}</tr>`;
    const result = (label, value, key, final = false) => `<tr class="result${final ? ' final' : ''}"><td></td><td>${label}</td><td class="r${negClass(value)}">${amountSpan(value)}</td><td class="r${negClass(value)}">${pctText(share(value))}</td><td></td>${compare(value, P ? P[key] : null, false)}</tr>`;

    let rows = '';
    if (D.revenue.length) rows += group('Ⅰ. 매출액') + D.revenue.map(item('revenue', false)).join('') + subtotal('매출액 합계', D.revTotal, 'revTotal', false);
    if (D.cogs.length) rows += group('Ⅱ. 매출원가') + D.cogs.map(item('cogs', true)).join('') + subtotal('매출원가 합계', D.cogsTotal, 'cogsTotal', true) + result('매출총이익', D.grossProfit, 'grossProfit');
    if (D.sga.length) rows += group('Ⅲ. 판매비와관리비') + D.sga.map(item('sga', true)).join('') + subtotal('판관비 합계', D.sgaTotal, 'sgaTotal', true) + result('영업이익', D.opIncome, 'opIncome');
    if (D.nonOp.length) rows += group('Ⅳ. 영업외수익·비용') + D.nonOp.map(item('nonOp', false)).join('') + subtotal('영업외 합계', D.nonOpTotal, 'nonOpTotal', false);
    rows += result('경상이익', D.netIncome, 'netIncome', true);

    panel.innerHTML = `
      <div class="toolbar">
        <span class="toolbar-label">매출 대비</span>
        <span class="tag">총이익률 ${m.grossRate}%</span><span class="tag">원가율 ${m.cogsRate}%</span><span class="tag">판관비율 ${m.sgaRate}%</span>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th class="r" style="width:52px">No</th><th>계정과목</th><th class="r" style="width:150px">금액</th><th class="r" style="width:100px">매출 대비</th><th style="width:140px"></th>
          ${P ? `<th class="r" style="width:120px">${esc(prev.label)}</th><th class="r" style="width:120px">증감</th>` : ''}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  // ── 경영 개요 ─────────────────────────────────────────────────

  function renderOverview(panel, D, m) {
    const top5 = list => [...list].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 5);
    const cogsTop = top5(D.cogs);
    const sgaTop = top5(D.sga);
    const nonOpExpense = sum(D.nonOp.filter(i => i.amount < 0), i => Math.abs(i.amount));
    const costParts = [['매출원가', D.cogsTotal], ['판관비', D.sgaTotal], ['영업외비용', nonOpExpense]].filter(x => x[1] > 0);
    const accounts = [...D.accounts].sort((a, b) => b.end - a.end);
    const t = C.theme();

    panel.innerHTML = `
      <div class="grid-1">${chartPanel('손익 구조', 'ovWaterfall', 320, '매출액에서 경상이익까지', U.legend([
        { label: '합계', color: t.series[0] }, { label: '차감', color: t.series[1] }, { label: '가산', color: t.series[5] }]))}</div>
      <div class="grid-2">
        ${chartPanel('비용 구성', 'ovCost', 280)}
        ${chartPanel('이익률', 'ovRates', 280, '매출액 대비')}
      </div>
      <div class="grid-2">
        ${chartPanel('매출원가 상위 5개 계정', 'ovCogs', 240)}
        ${chartPanel('판관비 상위 5개 계정', 'ovSga', 240)}
      </div>
      ${accounts.length ? `<div class="grid-1">${chartPanel('통장별 잔액', 'ovBank', Math.max(200, accounts.length * 34))}</div>` : ''}`;

    C.waterfall('ovWaterfall', [
      { label: '매출액', value: D.revTotal, kind: 'total' },
      { label: '매출원가', value: -D.cogsTotal, kind: 'delta' },
      { label: '매출총이익', value: D.grossProfit, kind: 'total' },
      { label: '판관비', value: -D.sgaTotal, kind: 'delta' },
      { label: '영업이익', value: D.opIncome, kind: 'total' },
      { label: '영업외손익', value: D.netIncome - D.opIncome, kind: 'delta' },
      { label: '경상이익', value: D.netIncome, kind: 'total' },
    ], { fmt: wonFmt });
    if (costParts.length) C.donut('ovCost', costParts.map(x => x[0]), costParts.map(x => x[1]), { fmt: wonFmt });
    C.barH('ovRates', ['총이익률', '영업이익률', '경상이익률'], [m.grossRate, m.opRate, m.netRate], { fmt: pctFmt, label: '매출액 대비' });
    if (cogsTop.length) C.barH('ovCogs', cogsTop.map(i => i.name), cogsTop.map(i => i.amount), { fmt: wonFmt, label: '금액' });
    if (sgaTop.length) C.barH('ovSga', sgaTop.map(i => i.name), sgaTop.map(i => i.amount), { fmt: wonFmt, label: '금액' });
    if (accounts.length) C.barH('ovBank', accounts.map(a => a.name), accounts.map(a => a.end), { fmt: wonFmt, label: '잔액' });
  }

  // ── 월별 추이 ─────────────────────────────────────────────────

  function renderTrend(panel) {
    const all = months();
    if (all.length < 2) {
      panel.innerHTML = emptyState('2개 이상의 월 데이터가 필요합니다', `현재 ${all.length}개 월 · 다른 달 파일을 업로드하면 자동으로 비교됩니다`);
      return;
    }
    const labels = all.map(f => f.label);
    const ms = all.map(f => metrics(f.D));
    const first = all[0];
    const last = all[all.length - 1];
    const lastM = ms[ms.length - 1];
    const lastNet = lastM.totalIn - lastM.totalOut;
    const t = C.theme();

    // 통장별 선은 최근 잔액이 큰 순으로 계열색 한도까지만 그린다
    const bankNames = [...new Set(all.flatMap(f => f.D.accounts.map(a => a.name)))];
    const latestBalance = name => { const a = last.D.accounts.find(x => x.name === name); return a ? a.end : 0; };
    const lineBanks = [...bankNames].sort((a, b) => latestBalance(b) - latestBalance(a)).slice(0, UD.config.maxSeries);

    panel.innerHTML = `
      <div class="kpis">
        ${kpi('비교 기간', `${esc(first.label)} ~ ${esc(last.label)}`, `${all.length}개 월 데이터`, 'small')}
        ${kpi('최근 잔액', amountSpan(lastM.totalBal), deltaHtml(lastM.totalBal - ms[0].totalBal, '원'))}
        ${kpi('최근 매출', amountSpan(last.D.revTotal), first.D.revTotal > 0 ? deltaHtml(round1(((last.D.revTotal - first.D.revTotal) / first.D.revTotal) * 100), '%') : '')}
        ${kpi('최근 순현금흐름', `${lastNet > 0 ? '+' : ''}${amountSpan(lastNet)}`, '입금 − 출금', lastNet < 0 ? 'neg' : '')}
      </div>
      <div class="grid-2">
        ${chartPanel('전체 잔액', 'ftBal', 290)}
        ${chartPanel('월별 입금·출금', 'ftFlow', 290)}
      </div>
      ${bankNames.length > 1 ? `<div class="grid-1">${chartPanel('통장별 잔액', 'ftBanks', 300, bankNames.length > lineBanks.length ? `최근 잔액 상위 ${lineBanks.length}개 통장` : '')}</div>` : ''}
      <div class="grid-2">
        ${chartPanel('월별 매출액', 'ftRev', 290)}
        ${chartPanel('월별 영업이익', 'ftOp', 290, '적자 월은 붉은색')}
      </div>
      <div class="grid-1">${chartPanel('이익률', 'ftRates', 290, '매출액 대비')}</div>
      <h2 class="section-title">월별 종합 비교</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>기간</th>${bankNames.map(n => `<th class="r">${esc(n)}</th>`).join('')}
          <th class="r">전체 잔액</th><th class="r">입금</th><th class="r">출금</th><th class="r">매출액</th><th class="r">영업이익률</th><th class="r">잔액 변화</th></tr></thead>
        <tbody>${all.map((f, i) => `<tr>
          <td class="strong">${esc(f.label)}${f.week ? ` <span class="muted">(${f.week}주차)</span>` : ''}</td>
          ${bankNames.map(n => { const a = f.D.accounts.find(x => x.name === n); return `<td class="r">${a ? amountSpan(a.end) : '<span class="muted">-</span>'}</td>`; }).join('')}
          <td class="r strong">${amountSpan(ms[i].totalBal)}</td><td class="r">${amountSpan(ms[i].totalIn)}</td><td class="r">${amountSpan(ms[i].totalOut)}</td>
          <td class="r">${amountSpan(f.D.revTotal)}</td><td class="r${negClass(ms[i].opRate)}">${ms[i].opRate}%</td>
          <td class="r">${i > 0 ? deltaHtml(ms[i].totalBal - ms[i - 1].totalBal, '원') : '-'}</td></tr>`).join('')}</tbody>
      </table></div>`;

    C.lines('ftBal', labels, [{ label: '전체 잔액', data: ms.map(x => x.totalBal) }], { fmt: wonFmt });
    C.bars('ftFlow', labels, [{ label: '입금', data: ms.map(x => x.totalIn) }, { label: '출금', data: ms.map(x => x.totalOut) }], { fmt: wonFmt });
    if (bankNames.length > 1) {
      C.lines('ftBanks', labels, lineBanks.map((name, i) => ({
        label: name, color: t.series[i], data: all.map(f => { const a = f.D.accounts.find(x => x.name === name); return a ? a.end : null; }),
      })), { fmt: wonFmt, legendPosition: 'bottom' });
    }
    // 매출액과 영업이익은 규모가 크게 달라 한 축에 그리면 영업이익이 보이지 않는다 → 차트를 나눈다
    C.bars('ftRev', labels, [{ label: '매출액', data: all.map(f => f.D.revTotal) }], { fmt: wonFmt });
    C.bars('ftOp', labels, [{ label: '영업이익', data: all.map(f => f.D.opIncome), colors: all.map(f => (f.D.opIncome >= 0 ? t.series[0] : t.markBad)) }], { fmt: wonFmt });
    C.lines('ftRates', labels, [
      { label: '총이익률', data: ms.map(x => x.grossRate) },
      { label: '영업이익률', data: ms.map(x => x.opRate) },
      { label: '경상이익률', data: ms.map(x => x.netRate), dash: true },
    ], { fmt: pctFmt });
  }

  // ── 재무비율 ──────────────────────────────────────────────────

  function renderRatio(panel, D, m) {
    const all = months();
    const idx = UD.state.finance.idx;
    const rules = UD.config.ratioRules;
    const card = key => `<div class="ratio">
      <div class="ratio-label">${rules[key].label}</div>
      <div class="ratio-value${negClass(m[key])}">${m[key]}%</div>
      ${D.revTotal > 0 ? ratioChip(key, m[key]) : '<span class="status neutral">매출 없음</span>'}
      <div class="ratio-note">${rules[key].formula}<br>${rules[key].basis}</div></div>`;

    panel.innerHTML = `
      <div class="ratios">${['opRate', 'netRate', 'grossRate', 'cogsRate', 'sgaRate'].map(card).join('')}</div>
      ${all.length >= 2 ? `
      <div class="grid-2">
        ${chartPanel('이익률 추이', 'frProfit', 290, '매출액 대비')}
        ${chartPanel('원가율·판관비율 추이', 'frCost', 290, '매출액 대비')}
      </div>
      <h2 class="section-title">월별 재무비율</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>기간</th><th class="r">매출액</th><th class="r">총이익률</th><th class="r">영업이익률</th><th class="r">경상이익률</th><th class="r">원가율</th><th class="r">판관비율</th></tr></thead>
        <tbody>${all.map((f, i) => { const x = metrics(f.D); return `<tr class="${i === idx ? 'current' : ''}">
          <td class="strong">${esc(f.label)}${i === idx ? ' <span class="badge">조회 중</span>' : ''}</td><td class="r">${amountSpan(f.D.revTotal)}</td>
          <td class="r">${x.grossRate}%</td><td class="r${negClass(x.opRate)}">${x.opRate}%</td><td class="r${negClass(x.netRate)}">${x.netRate}%</td>
          <td class="r">${x.cogsRate}%</td><td class="r">${x.sgaRate}%</td></tr>`; }).join('')}</tbody>
      </table></div>` : `<p class="panel-note">다른 달 파일을 업로드하면 비율 추이가 함께 표시됩니다.</p>`}`;

    if (all.length >= 2) {
      const labels = all.map(f => f.label);
      const ms = all.map(f => metrics(f.D));
      C.lines('frProfit', labels, [
        { label: '총이익률', data: ms.map(x => x.grossRate) },
        { label: '영업이익률', data: ms.map(x => x.opRate) },
        { label: '경상이익률', data: ms.map(x => x.netRate), dash: true },
      ], { fmt: pctFmt });
      C.lines('frCost', labels, [
        { label: '원가율', data: ms.map(x => x.cogsRate) },
        { label: '판관비율', data: ms.map(x => x.sgaRate) },
      ], { fmt: pctFmt });
    }
  }

  // ── 분기별·연도별 비교 ────────────────────────────────────────

  /** 여러 달을 묶어 합계·평균을 낸다 */
  function mergePeriods(list) {
    const totalRev = sum(list, f => f.D.revTotal);
    const totalOp = sum(list, f => f.D.opIncome);
    const totalNet = sum(list, f => f.D.netIncome);
    return {
      monthCount: list.length, totalRev, totalOp, totalNet,
      avgRev: totalRev / list.length,
      avgOp: totalOp / list.length,
      avgBal: sum(list, f => sum(f.D.accounts, a => a.end)) / list.length,
      opRate: pct(totalOp, totalRev),
      netRate: pct(totalNet, totalRev),
    };
  }

  function groupMonths(keyOf, labelOf) {
    const groups = new Map();
    months().forEach(f => {
      const key = keyOf(f);
      if (!groups.has(key)) groups.set(key, { label: labelOf(f), list: [] });
      groups.get(key).list.push(f);
    });
    return [...groups.values()].map(g => ({ label: g.label, ...mergePeriods(g.list) }));
  }

  function renderQuarterly(panel) {
    const all = months();
    if (all.length < 3) { panel.innerHTML = emptyState('분기별 비교에는 3개 이상의 월 데이터가 필요합니다', `현재 ${all.length}개 월 데이터`); return; }
    const quarters = groupMonths(f => f.year * 10 + Math.ceil(f.month / 3), f => `${f.year}년 ${Math.ceil(f.month / 3)}분기`);
    if (quarters.length < 2) { panel.innerHTML = emptyState('2개 이상의 분기 데이터가 필요합니다', `현재 ${quarters[0].label}만 있습니다`); return; }

    const labels = quarters.map(q => q.label);
    const last = quarters[quarters.length - 1];
    const prev = quarters[quarters.length - 2];
    panel.innerHTML = `
      <div class="kpis">
        ${kpi('분석 기간', `${esc(labels[0])} ~ ${esc(last.label)}`, `${quarters.length}개 분기`, 'small')}
        ${kpi('최근 분기 월평균 매출', amountSpan(last.avgRev), deltaHtml(round1(((last.avgRev - prev.avgRev) / Math.abs(prev.avgRev || 1)) * 100), '%'))}
        ${kpi('최근 분기 월평균 영업이익', amountSpan(last.avgOp), deltaHtml(last.avgOp - prev.avgOp, '원'), last.avgOp < 0 ? 'neg' : '')}
        ${kpi('최근 분기 평균 잔액', amountSpan(last.avgBal), deltaHtml(round1(((last.avgBal - prev.avgBal) / Math.abs(prev.avgBal || 1)) * 100), '%'))}
      </div>
      <div class="grid-2">
        ${chartPanel('분기별 월평균 매출액', 'fqRev', 320, '분기마다 집계된 월 수가 달라 월평균으로 비교')}
        ${chartPanel('분기별 영업이익률', 'fqRate', 320)}
      </div>
      <h2 class="section-title">분기별 요약</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>분기</th><th class="r">월 수</th><th class="r">월평균 매출</th><th class="r">총 매출</th><th class="r">월평균 영업이익</th><th class="r">영업이익률</th><th class="r">평균 잔액</th><th class="r">전분기 대비</th></tr></thead>
        <tbody>${quarters.map((q, i) => `<tr>
          <td class="strong">${esc(q.label)}</td><td class="r">${q.monthCount}</td><td class="r">${amountSpan(q.avgRev)}</td><td class="r">${amountSpan(q.totalRev)}</td>
          <td class="r${negClass(q.avgOp)}">${amountSpan(q.avgOp)}</td><td class="r${negClass(q.opRate)}">${q.opRate}%</td><td class="r">${amountSpan(q.avgBal)}</td>
          <td class="r">${i > 0 ? deltaHtml(round1(q.opRate - quarters[i - 1].opRate), '%p') : '-'}</td></tr>`).join('')}</tbody>
      </table></div>`;
    C.bars('fqRev', labels, [{ label: '월평균 매출액', data: quarters.map(q => q.avgRev) }], { fmt: wonFmt });
    C.lines('fqRate', labels, [{ label: '영업이익률', data: quarters.map(q => q.opRate), fill: true }], { fmt: pctFmt });
  }

  function renderYearly(panel) {
    const years = groupMonths(f => f.year, f => `${f.year}년`);
    const labels = years.map(y => y.label);
    const last = years[years.length - 1];
    const prev = years.length >= 2 ? years[years.length - 2] : null;

    panel.innerHTML = `
      <div class="kpis">${prev ? `
        ${kpi('비교 기간', `${esc(labels[0])} ~ ${esc(last.label)}`, `${years.length}개 연도`, 'small')}
        ${kpi('최근 연도 월평균 매출', amountSpan(last.avgRev), prev.avgRev > 0 ? deltaHtml(round1(((last.avgRev - prev.avgRev) / prev.avgRev) * 100), '%') : '')}
        ${kpi('최근 연도 영업이익률', `${last.opRate}%`, deltaHtml(round1(last.opRate - prev.opRate), '%p'), last.opRate < 0 ? 'neg' : '')}
        ${kpi('최근 연도 평균 잔액', amountSpan(last.avgBal), deltaHtml(round1(((last.avgBal - prev.avgBal) / Math.abs(prev.avgBal || 1)) * 100), '%'))}` : `
        ${kpi('분석 연도', esc(last.label), `${last.monthCount}개 월 데이터`, 'small')}
        ${kpi('총 매출', amountSpan(last.totalRev), '집계된 월 합계')}
        ${kpi('영업이익률', `${last.opRate}%`, '집계된 월 기준', last.opRate < 0 ? 'neg' : '')}
        ${kpi('평균 잔액', amountSpan(last.avgBal), '월말 잔액 평균')}`}
      </div>
      <div class="grid-2">
        ${chartPanel('연도별 월평균 매출액', 'fyRev', 320, '연도마다 집계된 월 수가 달라 월평균으로 비교')}
        ${chartPanel('연도별 이익률', 'fyRate', 320, '매출액 대비')}
      </div>
      <h2 class="section-title">연도별 요약</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>연도</th><th class="r">월 수</th><th class="r">총 매출</th><th class="r">월평균 매출</th><th class="r">총 영업이익</th><th class="r">영업이익률</th><th class="r">경상이익률</th><th class="r">평균 잔액</th></tr></thead>
        <tbody>${years.map(y => `<tr>
          <td class="strong">${esc(y.label)}</td><td class="r">${y.monthCount}</td><td class="r">${amountSpan(y.totalRev)}</td><td class="r">${amountSpan(y.avgRev)}</td>
          <td class="r${negClass(y.totalOp)}">${amountSpan(y.totalOp)}</td><td class="r${negClass(y.opRate)}">${y.opRate}%</td><td class="r${negClass(y.netRate)}">${y.netRate}%</td>
          <td class="r">${amountSpan(y.avgBal)}</td></tr>`).join('')}</tbody>
      </table></div>`;
    C.bars('fyRev', labels, [{ label: '월평균 매출액', data: years.map(y => y.avgRev) }], { fmt: wonFmt });
    C.bars('fyRate', labels, [{ label: '영업이익률', data: years.map(y => y.opRate) }, { label: '경상이익률', data: years.map(y => y.netRate) }], { fmt: pctFmt });
  }

  UD.views = UD.views || {};
  UD.views.finance = { renderWeekly, renderMonthly, metrics, ratioStatus };
})(typeof window !== 'undefined' ? window : globalThis);
