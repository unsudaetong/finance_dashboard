/**
 * 재무관리(자금보고) 엑셀 파서.
 *
 * 읽는 시트
 *  - 손익계산서  : 이름에 '손익' 또는 '계정별원장' 포함 (없으면 첫 시트)
 *  - 거래통합    : 이름에 '거래통합' 포함
 *  - 통장내역    : 이름에 '통장내역'·'통장별'·'잔액현황'·'예금현황' 포함, 또는 '통장'(단 '거래' 제외)
 *
 * 값은 엑셀에 저장된 계산 결과를 읽는다. 수식만 있고 계산값이 없는 파일
 * (엑셀에서 열어 저장하지 않은 파일)은 금액이 비어 보인다.
 *
 * DOM에 의존하지 않는다 (Node 테스트에서 그대로 불러 쓴다).
 */
(function (root) {
  'use strict';

  const XLSX = root.XLSX || (typeof require === 'function' ? require('../vendor/xlsx.full.min.js') : null);

  const readRows = sheet => XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null });

  // ──────────────────────────────────────────────────────────────
  // 손익계산서
  // ──────────────────────────────────────────────────────────────

  /** 계정별 원장의 거래 행(번호 + 날짜 + 금액)을 손익 항목과 구분하기 위한 날짜 패턴 */
  const DATE_LIKE = [/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/, /^\d{8}\s*\d{0,2}:/];

  function parsePnl(raw, out) {
    // 회사명·기간은 상단 6행 안에서 찾는다
    for (let r = 0; r < Math.min(6, raw.length); r++) {
      const text = (raw[r] || []).map(c => String(c || '')).join(' ');
      if (!out.company && (text.includes('주식회사') || text.includes('(주)'))) {
        out.company = text.split('│')[0].replace(/손익계산서|경영분석/g, '').trim();
      }
      if (!out.period) {
        const m = text.match(/(\d{4})년\s*(\d{1,2})월/);
        if (m) out.period = `${m[1]}년 ${parseInt(m[2], 10)}월`;
      }
    }

    const SECTION_LIST = { rev: out.revenue, cogs: out.cogs, sga: out.sga, nonOp: out.nonOp };
    let section = '';

    for (let r = 0; r < raw.length; r++) {
      const row = raw[r] || [];
      const c0 = String(row[0] || '').trim();
      const c1 = String(row[1] || '').trim();
      const amount = row[2];
      const ratio = row[3];
      const text = c0 + c1;
      const no = parseInt(c0, 10);

      // (1) 항목 행: 번호 + 계정명 + 숫자 금액.
      //     섹션 판정보다 먼저 본다. '기타판관비'처럼 계정명에 섹션 키워드가 들어간
      //     항목이 섹션 머리글로 오인되어 빠지는 것을 막기 위해서다.
      if (!isNaN(no) && c1 && typeof amount === 'number') {
        if (DATE_LIKE.some(re => re.test(c1))) continue;   // 계정별 원장의 거래 행
        if (!section) continue;                              // 손익 구간 밖 (B/S 등)
        const pct = typeof ratio === 'number' ? ratio : parseFloat(String(ratio || '0').replace('%', '')) / 100 || 0;
        SECTION_LIST[section].push({ no, name: c1, amount, pct });
        continue;
      }

      // (2) B/S 재무활동 이후의 항목은 손익에 넣지 않는다
      if (/B\/S|재무활동/.test(text)) { section = ''; continue; }

      // (3) 합계·이익 행. 섹션 판정보다 먼저 본다 ('Ⅱ. 매출원가 합계'가 섹션 전환으로 오인되지 않도록).
      if (/합계|◈/.test(text)) {
        const value = typeof amount === 'number' ? amount : 0;
        if (/매출액.*합계|Ⅰ.*합계/.test(text) || text === '매출액합계') out.revTotal = value;
        if (/매출원가.*합계|Ⅱ.*합계/.test(text)) out.cogsTotal = value;
        if (/매출총이익/.test(text)) out.grossProfit = value;
        if (/판.*합계|Ⅲ.*합계/.test(text)) out.sgaTotal = value;
        if (/영업이익/.test(text) && !/률/.test(text)) out.opIncome = value;
        if (/경상이익|당기순이익/.test(text) && !/률/.test(text)) out.netIncome = value;
        if (/영업외.*합계|Ⅳ.*합계/.test(text)) out.nonOpTotal = value;
        continue;
      }

      // (4) 섹션 머리글
      if (/Ⅰ|매출액/.test(text) && !/원가/.test(text)) { section = 'rev'; continue; }
      if (/Ⅱ|매출원가/.test(text)) { section = 'cogs'; continue; }
      if (/Ⅲ|판매비|판관비/.test(text)) { section = 'sga'; continue; }
      if (/Ⅳ|영업외/.test(text)) { section = 'nonOp'; continue; }
    }

    // 합계 행이 없는 양식은 항목 합으로 보충한다
    const sum = list => list.reduce((s, i) => s + i.amount, 0);
    if (!out.revTotal) out.revTotal = sum(out.revenue);
    if (!out.cogsTotal) out.cogsTotal = sum(out.cogs);
    if (!out.grossProfit) out.grossProfit = out.revTotal - out.cogsTotal;
    if (!out.sgaTotal) out.sgaTotal = sum(out.sga);
    if (!out.opIncome) out.opIncome = out.grossProfit - out.sgaTotal;
    if (!out.nonOpTotal) out.nonOpTotal = sum(out.nonOp);
    if (!out.netIncome) out.netIncome = out.opIncome + out.nonOpTotal;
  }

  // ──────────────────────────────────────────────────────────────
  // 거래통합
  // ──────────────────────────────────────────────────────────────

  /** 거래일시 셀을 'YYYY-MM-DD'로 통일한다. 날짜로 읽을 수 없으면 원문 앞 10자를 돌려준다. */
  function parseTxDate(value) {
    if (value == null) return '';
    // 엑셀 날짜 시리얼 (25569 = 1970-01-01)
    if (typeof value === 'number' && value > 25569 && value < 80000) {
      const d = new Date(Math.round((value - 25569) * 86400 * 1000));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }
    const s = String(value).trim();
    let m = s.match(/^(\d{4})(\d{2})(\d{2})/);                       // YYYYMMDD
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);             // YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return s.slice(0, 10);
  }

  function parseTransactions(raw) {
    const transactions = [];
    let headerRow = 0;
    for (let r = 0; r < Math.min(5, raw.length); r++) {
      if (raw[r] && String(raw[r][0] || '').includes('거래일시')) { headerRow = r; break; }
    }
    for (let r = headerRow + 1; r < raw.length; r++) {
      const row = raw[r] || [];
      if (!row[0]) continue;
      const date = parseTxDate(row[0]);
      if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;   // 하단 안내문 등 거래가 아닌 행
      transactions.push({
        date,
        out: typeof row[1] === 'number' ? row[1] : 0,
        in: typeof row[2] === 'number' ? row[2] : 0,
        desc: String(row[3] || ''),
        memo: String(row[4] || ''),
        acct: String(row[5] || ''),
        bank: String(row[6] || ''),
      });
    }
    return transactions;
  }

  // ──────────────────────────────────────────────────────────────
  // 통장내역 (통장별 전월이월·당월말잔액)
  // ──────────────────────────────────────────────────────────────

  const PREV_MARKERS = ['전월이월', '전기이월', '기초잔액', '이월잔액'];
  const END_MARKERS = ['당월말잔액', '기말잔액', '월말잔액', '현재잔액', '기말잔고'];
  const NOT_A_NAME = /당월말잔액|기말잔액|합계|거래일시|출금|입금|잔액|메모|계정/;

  /** 표식 셀 오른쪽 5칸 안에서 첫 숫자를 찾는다 */
  function numberToTheRight(row, col) {
    for (let c = col + 1; c < Math.min(col + 6, (row || []).length); c++) {
      const v = row[c];
      const n = typeof v === 'number' ? v : parseFloat(String(v || '').replace(/,/g, ''));
      if (!isNaN(n)) return n;
    }
    return 0;
  }

  /** '전월이월' 셀 위 3행 안에서 통장 이름을 찾는다. 예: '법인통장 (기업은행 …)' → '법인통장' */
  function accountNameAbove(raw, row, col) {
    for (let r = row - 1; r >= Math.max(0, row - 3); r--) {
      const above = (raw[r] || [])[col];
      if (above == null) continue;
      const text = String(above).trim();
      if (!text || NOT_A_NAME.test(text.replace(/\s+/g, ''))) continue;
      const name = (text.includes('(') ? text.split('(')[0] : text).trim().replace(/^[▶■▷▸►●○◎※★☆→·\-\d.\s]+/, '').trim();
      if (name) return name;
    }
    return '';
  }

  /** 거래의 통장 표기를 통장내역의 통장 이름에 맞춘다. 정확히 같은 이름 → 포함 관계(긴 이름 우선) 순 */
  function matchAccountName(names, bank) {
    if (!bank) return null;
    if (names.includes(bank)) return bank;
    const compact = s => s.replace(/\s/g, '');
    const b = compact(bank);
    const containing = names
      .filter(n => { const c = compact(n); return b.includes(c) || c.includes(b); })
      .sort((x, y) => y.length - x.length);
    if (containing.length) return containing[0];
    return bank.length >= 2 ? names.find(n => compact(n).includes(b.slice(0, 2))) || null : null;
  }

  function parseAccounts(raw, transactions) {
    const prevCells = [];
    const endCells = [];
    for (let r = 0; r < raw.length; r++) {
      const row = raw[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (row[c] == null) continue;
        const text = String(row[c]).replace(/\s+/g, '');
        if (!text) continue;
        if (PREV_MARKERS.some(k => text.includes(k))) {
          const name = accountNameAbove(raw, r, c);
          if (name) prevCells.push({ row: r, col: c, value: numberToTheRight(row, c), name });
        }
        if (END_MARKERS.some(k => text.includes(k))) endCells.push({ row: r, col: c, value: numberToTheRight(row, c) });
      }
    }

    // 같은 열 안에서 '전월이월' 다음에 나오는 '당월말잔액'을 그 통장의 말잔으로 짝짓는다
    const accounts = {};
    const columns = [...new Set(prevCells.map(p => p.col))].sort((a, b) => a - b);
    for (const col of columns) {
      const prevs = prevCells.filter(p => p.col === col).sort((a, b) => a.row - b.row);
      const ends = endCells.filter(e => e.col === col).sort((a, b) => a.row - b.row);
      prevs.forEach((p, i) => {
        const next = prevs[i + 1];
        const end = ends.find(e => e.row > p.row && (!next || e.row < next.row));
        if (!accounts[p.name]) accounts[p.name] = { name: p.name, prev: 0, end: 0, totalOut: 0, totalIn: 0 };
        accounts[p.name].prev = p.value;
        if (end) accounts[p.name].end = end.value;
      });
    }

    const names = Object.keys(accounts);
    transactions.forEach(tx => {
      const name = matchAccountName(names, tx.bank);
      if (name) { accounts[name].totalOut += tx.out; accounts[name].totalIn += tx.in; }
    });
    Object.values(accounts).forEach(a => {
      if (a.end === 0 && (a.prev > 0 || a.totalIn > 0)) a.end = a.prev + a.totalIn - a.totalOut;
    });
    // 잔액·거래가 전혀 없는 항목(양식 안내 행 등)은 제외한다
    return Object.values(accounts).filter(a => a.prev || a.end || a.totalIn || a.totalOut);
  }

  /** 통장내역 시트가 없을 때: 거래통합의 통장 표기만으로 입출금 합계를 만든다 (잔액은 알 수 없음) */
  function accountsFromTransactions(transactions) {
    const map = {};
    transactions.forEach(tx => {
      if (!tx.bank) return;
      if (!map[tx.bank]) map[tx.bank] = { name: tx.bank, prev: 0, end: 0, totalOut: 0, totalIn: 0 };
      map[tx.bank].totalOut += tx.out;
      map[tx.bank].totalIn += tx.in;
    });
    return Object.values(map);
  }

  // ──────────────────────────────────────────────────────────────
  // 공개 함수
  // ──────────────────────────────────────────────────────────────

  /**
   * 워크북에서 재무 데이터를 추출한다.
   * @returns {{company, period, revenue[], cogs[], sga[], nonOp[], revTotal, cogsTotal, grossProfit,
   *            sgaTotal, opIncome, nonOpTotal, netIncome, transactions[], accounts[]}}
   */
  function extractFinanceData(workbook) {
    const out = {
      company: '', period: '',
      revenue: [], cogs: [], sga: [], nonOp: [],
      revTotal: 0, cogsTotal: 0, grossProfit: 0, sgaTotal: 0, opIncome: 0, nonOpTotal: 0, netIncome: 0,
      transactions: [], accounts: [],
    };
    const names = workbook.SheetNames;

    const pnlName = names.find(n => n.includes('손익') || n.includes('계정별원장')) || names[0];
    if (pnlName) parsePnl(readRows(workbook.Sheets[pnlName]), out);

    const txName = names.find(n => n.includes('거래통합'));
    if (txName) out.transactions = parseTransactions(readRows(workbook.Sheets[txName]));

    const bankName = names.find(n =>
      n.includes('통장내역') || n.includes('통장별') || n.includes('잔액현황') || n.includes('예금현황') ||
      (n.includes('통장') && !n.includes('거래')));
    if (bankName) out.accounts = parseAccounts(readRows(workbook.Sheets[bankName]), out.transactions);
    if (!out.accounts.length && out.transactions.length) out.accounts = accountsFromTransactions(out.transactions);

    return out;
  }

  /** 거래일이 가장 많이 속한 연·월. 거래가 없으면 null */
  function dominantMonth(transactions) {
    const count = {};
    (transactions || []).forEach(t => {
      const key = (t.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(key)) count[key] = (count[key] || 0) + 1;
    });
    const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
    return top ? { year: parseInt(top[0].slice(0, 4), 10), month: parseInt(top[0].slice(5), 10) } : null;
  }

  /**
   * 파일이 어느 달 자료인지 판정한다.
   * 우선순위: 파일명의 'N년 N월' → 손익계산서 상단 기간 → 거래일이 가장 많은 달 → 오늘.
   * @returns {{year, month, week, label, weekLabel, monthKey, monthId, startDate, endDate}}
   */
  function resolvePeriod(fileName, sheetPeriod, transactions) {
    const source = `${fileName || ''} ${sheetPeriod || ''}`;
    const monthMatch = source.match(/(\d{2,4})년\s*(\d{1,2})월/);
    const weekMatch = source.match(/[_\s](\d{1,2})주(?:차)?|(\d{1,2})\s*주차/);

    let year, month;
    if (monthMatch) {
      year = parseInt(monthMatch[1], 10);
      if (year < 100) year += 2000;
      month = parseInt(monthMatch[2], 10);
    } else {
      const byTx = dominantMonth(transactions);
      const today = new Date();
      year = byTx ? byTx.year : today.getFullYear();
      month = byTx ? byTx.month : today.getMonth() + 1;
    }
    const week = weekMatch ? parseInt(weekMatch[1] || weekMatch[2], 10) : 0;

    const dates = (transactions || []).map(t => t.date).filter(d => d && d.length >= 8).sort();
    const label = `${year}년 ${month}월`;
    return {
      year, month, week, label,
      weekLabel: week ? `${label} ${week}주차` : label,
      monthKey: year * 100 + month,
      monthId: `finance_${year}-${String(month).padStart(2, '0')}`,
      startDate: dates[0] || null,
      endDate: dates[dates.length - 1] || null,
    };
  }

  // ──────────────────────────────────────────────────────────────
  // 자료 점검
  // ──────────────────────────────────────────────────────────────

  /**
   * 엑셀 자료가 앞뒤가 맞는지 점검한다. 보고서 숫자를 바꾸지는 않고, 사람이 확인할 항목만 알려 준다.
   *  - 손익계산서: 합계 행 = 항목 합, 매출총이익·영업이익·경상이익 계산 관계
   *  - 통장: 전월이월 + 입금 − 출금 = 당월말잔액
   *  - 거래: 계정·통장이 비어 있는 거래, 조회 월이 아닌 달의 거래
   * @param {object} D extractFinanceData() 결과
   * @param {{year:number, month:number}} [period] resolvePeriod() 결과. 주면 다른 달 거래도 점검한다
   * @returns {{level:'warn'|'info', title:string, detail:string}[]} 문제가 없으면 빈 배열
   */
  function checkIntegrity(D, period) {
    const issues = [];
    const TOLERANCE = 1;   // 원 단위 반올림 차이는 문제로 보지 않는다
    const won = n => Math.round(n).toLocaleString('ko-KR') + '원';
    const differs = (a, b) => Math.abs(a - b) > TOLERANCE;
    const sumOf = list => list.reduce((s, i) => s + i.amount, 0);
    const add = (level, title, detail) => issues.push({ level, title, detail });

    [['매출액', D.revenue, D.revTotal], ['매출원가', D.cogs, D.cogsTotal],
     ['판관비', D.sga, D.sgaTotal], ['영업외손익', D.nonOp, D.nonOpTotal]].forEach(([label, list, total]) => {
      const items = sumOf(list);
      if (list.length && differs(items, total)) {
        add('warn', `${label} 합계가 항목을 더한 값과 다릅니다`,
          `합계 행 ${won(total)} · 항목 합 ${won(items)} · 차이 ${won(total - items)}. 엑셀 합계 수식의 범위에 빠진 행이 없는지 확인하세요.`);
      }
    });

    [['매출총이익', D.grossProfit, D.revTotal - D.cogsTotal, '매출액 − 매출원가'],
     ['영업이익', D.opIncome, D.grossProfit - D.sgaTotal, '매출총이익 − 판관비'],
     ['경상이익', D.netIncome, D.opIncome + D.nonOpTotal, '영업이익 + 영업외손익']].forEach(([label, stated, computed, formula]) => {
      if (differs(stated, computed)) {
        add('warn', `${label}이 계산값과 다릅니다`, `엑셀 ${won(stated)} · ${formula} = ${won(computed)} · 차이 ${won(stated - computed)}`);
      }
    });

    D.accounts.forEach(a => {
      const computed = a.prev + a.totalIn - a.totalOut;
      if (differs(computed, a.end)) {
        add('warn', `${a.name}: 잔액이 거래내역과 맞지 않습니다`,
          `전월이월 ${won(a.prev)} + 입금 ${won(a.totalIn)} − 출금 ${won(a.totalOut)} = ${won(computed)} · 당월말잔액 ${won(a.end)} · 차이 ${won(a.end - computed)}`);
      }
    });

    const moving = D.transactions.filter(t => t.in || t.out);
    const noAcct = moving.filter(t => !t.acct);
    if (noAcct.length) {
      add('warn', `계정이 지정되지 않은 거래 ${noAcct.length}건`,
        `합계 ${won(noAcct.reduce((s, t) => s + t.in + t.out, 0))}. 손익계산서에 반영되지 않았을 수 있습니다.`);
    }
    const names = D.accounts.map(a => a.name);
    const noBank = names.length ? moving.filter(t => !matchAccountName(names, t.bank)) : [];
    if (noBank.length) {
      add('warn', `통장을 알 수 없는 거래 ${noBank.length}건`, '거래통합의 통장 표기가 통장내역의 통장 이름과 맞지 않습니다.');
    }
    if (period && period.year && period.month) {
      const prefix = `${period.year}-${String(period.month).padStart(2, '0')}`;
      const others = D.transactions.filter(t => /^\d{4}-\d{2}/.test(t.date) && !t.date.startsWith(prefix));
      if (others.length) {
        add('info', `${period.year}년 ${period.month}월이 아닌 날짜의 거래 ${others.length}건`,
          `${[...new Set(others.map(t => t.date.slice(0, 7)))].sort().join(', ')} 거래가 섞여 있습니다. 파일명의 연월이 맞는지 확인하세요.`);
      }
    }
    return issues;
  }

  const api = { extractFinanceData, resolvePeriod, parseTxDate, matchAccountName, checkIntegrity };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UD = root.UD || {};
  root.UD.parseFinance = api;
})(typeof window !== 'undefined' ? window : globalThis);
