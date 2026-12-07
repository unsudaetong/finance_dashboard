/**
 * 파서 회귀 테스트. 실행: npm test  (Node 18 이상, 의존성은 xlsx 하나)
 *
 * 합성 엑셀(tests/fixtures.js)을 브라우저 업로드와 같은 경로로 읽혀서
 * 손익·거래·통장·센터 데이터가 기대값과 일치하는지 확인한다.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const XLSX = require('../assets/vendor/xlsx.full.min.js');
const fx = require('./fixtures');
const finance = require('../assets/js/parse-finance.js');
const profit = require('../assets/js/parse-profit.js');

const read = workbook => XLSX.read(fx.toBytes(workbook), { type: 'array' });

test('재무: 손익계산서 항목·합계·이익', () => {
  for (const [y, m] of fx.FINANCE_PERIODS) {
    const f = fx.makeFinanceWorkbook(y, m);
    const D = finance.extractFinanceData(read(f.workbook));
    const e = f.expected.pnl;
    assert.equal(D.company, '주식회사 운수대통로지스');
    assert.equal(D.period, `${y}년 ${m}월`);
    assert.deepEqual([D.revenue.length, D.cogs.length, D.sga.length, D.nonOp.length], [4, 5, 8, 3]);
    assert.deepEqual([D.revTotal, D.cogsTotal, D.grossProfit, D.sgaTotal, D.opIncome, D.nonOpTotal, D.netIncome],
      [e.rev, e.cogs, e.gross, e.sga, e.op, e.nonOp, e.net]);
  }
});

test('재무: 계정명에 섹션 키워드가 들어간 항목도 누락되지 않는다', () => {
  const f = fx.makeFinanceWorkbook(2026, 7);
  const D = finance.extractFinanceData(read(f.workbook));
  assert.equal(D.sga.find(i => i.name === '기타판관비').amount, f.expected.pnl.amt['기타판관비']);
  assert.equal(D.cogs.find(i => i.name === '매출원가').amount, f.expected.pnl.amt['매출원가']);
  assert.equal(D.cogs.find(i => i.name === '기타매출원가').amount, f.expected.pnl.amt['기타매출원가']);
});

test('재무: B/S 항목과 계정별 원장의 거래 행은 손익 항목이 아니다', () => {
  const D = finance.extractFinanceData(read(fx.makeFinanceWorkbook(2026, 7).workbook));
  const names = [...D.revenue, ...D.cogs, ...D.sga, ...D.nonOp].map(i => i.name);
  for (const bs of ['가수금', '미수금', '예치', '거래취소']) assert.ok(!names.includes(bs), bs);
  assert.ok(names.every(n => !/^\d{4}[-./]/.test(n)), '날짜 모양의 항목명이 없어야 한다');
});

test('재무: 거래내역 — 안내문 행 제외, 날짜 형식 통일', () => {
  const f = fx.makeFinanceWorkbook(2026, 7);
  const D = finance.extractFinanceData(read(f.workbook));
  assert.equal(D.transactions.length, f.expected.txCount);
  assert.ok(D.transactions.every(t => /^2026-07-\d{2}$/.test(t.date)));
  assert.equal(D.transactions.reduce((s, t) => s + t.in, 0), f.expected.totalIn);
  assert.equal(D.transactions.reduce((s, t) => s + t.out, 0), f.expected.totalOut);
});

test('재무: 날짜 셀 형식별 변환', () => {
  assert.equal(finance.parseTxDate('2026-07-01 11:50:22'), '2026-07-01');
  assert.equal(finance.parseTxDate('2026.07.16 16:07:23'), '2026-07-16');
  assert.equal(finance.parseTxDate('2026/7/3'), '2026-07-03');
  assert.equal(finance.parseTxDate('20260709 12:18'), '2026-07-09');
  assert.equal(finance.parseTxDate(46204), '2026-07-01');
  assert.equal(finance.parseTxDate(null), '');
});

test('재무: 통장 잔액 — 세로로 쌓인 통장, 양식 안내 통장 제외', () => {
  const f = fx.makeFinanceWorkbook(2026, 7);
  const D = finance.extractFinanceData(read(f.workbook));
  assert.deepEqual(D.accounts.map(a => a.name), fx.BANKS);
  for (const a of D.accounts) {
    assert.equal(a.prev, f.expected.prevBal[a.name], `${a.name} 전월이월`);
    assert.equal(a.end, f.expected.endBal[a.name], `${a.name} 당월말잔액`);
    assert.equal(a.prev + a.totalIn - a.totalOut, a.end, `${a.name} 잔액 검산`);
  }
});

test('재무: 통장 이름 매칭은 정확히 같은 이름을 우선한다', () => {
  const names = ['법인통장', '수익통장', '카뱅수익통장'];
  assert.equal(finance.matchAccountName(names, '카뱅수익통장'), '카뱅수익통장');
  assert.equal(finance.matchAccountName(names, '수익통장'), '수익통장');
  assert.equal(finance.matchAccountName(names, '카뱅 수익통장'), '카뱅수익통장');
  assert.equal(finance.matchAccountName(names, ''), null);
});

test('재무: 귀속 월 판정 — 파일명 → 시트 기간 → 거래일 순', () => {
  const tx = [{ date: '2026-07-03' }, { date: '2026-07-21' }, { date: '2026-06-30' }];
  assert.equal(finance.resolvePeriod('26년7월_재무관리.xlsx', '2026년 4월', tx).monthId, 'finance_2026-07');
  assert.equal(finance.resolvePeriod('자금보고.xlsx', '2026년 4월', tx).monthId, 'finance_2026-04');
  assert.equal(finance.resolvePeriod('자금보고.xlsx', '', tx).monthId, 'finance_2026-07');
  const p = finance.resolvePeriod('26년 7월_2주차.xlsx', '', tx);
  assert.deepEqual([p.week, p.weekLabel, p.startDate, p.endDate], [2, '2026년 7월 2주차', '2026-06-30', '2026-07-21']);
});

test('수익률: 시트 선별·기간·센터 데이터', () => {
  const p = fx.makeProfitWorkbook(fx.PROFIT_PERIODS);
  const wb = read(p.workbook);
  assert.equal(profit.listProfitSheets(wb).length, fx.PROFIT_PERIODS.length);   // 요약·회사수익 계산 제외
  const { months, failed } = profit.extractAllMonths(wb);
  assert.deepEqual(failed, []);
  assert.deepEqual(months.map(m => [m.year, m.month]), fx.PROFIT_PERIODS);
  months.forEach((m, i) => {
    const e = p.expected[i];
    assert.equal(m.centers.length, e.centers.length);
    for (const c of e.centers) {
      const got = m.centers.find(x => x.name === c.name);
      assert.ok(got, c.name);
      assert.deepEqual([got.drivers, got.deposit, got.supply, got.net, got.perDriver], [c.drivers, c.deposit, c.supply, c.net, c.perDriver]);
      assert.equal(got.margin, Math.round((c.net / c.supply) * 10000) / 100);
    }
    assert.ok(m.centers.every((c, k) => k === 0 || m.centers[k - 1].margin >= c.margin), '수익률 내림차순');
    assert.ok(!m.centers.some(c => c.name.includes('합')), '합계 열 제외');
  });
});

test('수익률: 시트 이름의 기간·지급월', () => {
  assert.deepEqual(profit.parseSheetPeriod('25년 12월 수익 계산(26년 1월 지급)'),
    { year: 2025, month: 12, quarter: 4, label: '2025년 12월', payLabel: '2026년 1월 지급' });
});

test('재무: 자료 점검 — 정상 자료는 지적 사항이 없다', () => {
  for (const [y, m] of fx.FINANCE_PERIODS) {
    const f = fx.makeFinanceWorkbook(y, m);
    const D = finance.extractFinanceData(read(f.workbook));
    assert.deepEqual(finance.checkIntegrity(D, finance.resolvePeriod(f.fileName, D.period, D.transactions)), []);
  }
});

test('재무: 자료 점검 — 합계·잔액·계정 누락을 찾아낸다', () => {
  const f = fx.makeFinanceWorkbook(2026, 7);
  const parse = () => finance.extractFinanceData(read(f.workbook));
  const period = { year: 2026, month: 7 };
  const titles = D => finance.checkIntegrity(D, period).map(i => i.title);

  // 합계 수식 범위에서 마지막 항목(기타매출원가)이 빠진 엑셀
  let D = parse();
  D.cogsTotal -= D.cogs.find(i => i.name === '기타매출원가').amount;
  assert.deepEqual(titles(D), ['매출원가 합계가 항목을 더한 값과 다릅니다', '매출총이익이 계산값과 다릅니다']);
  assert.match(finance.checkIntegrity(D, period)[0].detail, /차이 -[\d,]+원/);

  // 통장 잔액이 거래내역과 맞지 않음
  D = parse();
  D.accounts[0].end += 50000;
  assert.deepEqual(titles(D), [`${D.accounts[0].name}: 잔액이 거래내역과 맞지 않습니다`]);

  // 계정·통장이 비어 있는 거래, 다른 달 거래
  D = parse();
  D.transactions[0].acct = '';
  D.transactions[1].bank = '모르는통장';
  D.transactions[2].date = '2026-06-30';
  assert.deepEqual(titles(D), ['계정이 지정되지 않은 거래 1건', '통장을 알 수 없는 거래 1건', '2026년 7월이 아닌 날짜의 거래 1건']);
  assert.deepEqual(finance.checkIntegrity(D, period).map(i => i.level), ['warn', 'warn', 'info']);

  // 1원 이하 차이(반올림)는 지적하지 않는다
  D = parse();
  D.sgaTotal += 0.6;
  assert.deepEqual(titles(D), []);
});
