/**
 * 테스트용 합성 엑셀 생성기.
 *
 * 실제 업무 파일의 시트 구조와 파서가 주의해야 하는 특이 케이스를 재현한다.
 * 금액·거래처·센터명은 모두 가상 데이터다 (저장소가 공개 호스팅되므로 실데이터를 넣지 않는다).
 *
 * 재현하는 특이 케이스
 *  - 손익계산서: 계정명에 섹션 키워드가 들어간 항목(기타판관비, 매출원가, 기타매출원가)
 *  - 손익계산서: 합계 행(Ⅱ. 매출원가 합계 등), B/S 재무활동 항목, 하단 계정별 원장(날짜 행)
 *  - 거래통합: 하단 안내문 행(※ ...), 날짜 형식 혼재(YYYY-MM-DD / YYYY.MM.DD / YYYYMMDD / 엑셀 시리얼)
 *  - 통장내역: 한 열에 여러 통장이 세로로 쌓인 배치, 잔액 0인 양식 안내 통장
 *  - 수익 계산: '합  계' 열, 분석 제외 시트(회사수익 계산)
 */
const XLSX = require('../assets/vendor/xlsx.full.min.js');

/** 결정적 난수 (mulberry32) — 테스트 결과가 실행마다 같도록 한다 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pad = n => String(n).padStart(2, '0');

// ────────────────────────────────────────────────────────────────
// 재무관리(자금보고) 엑셀
// ────────────────────────────────────────────────────────────────
const ACCOUNT_MASTER = [
  ['Ⅰ. 매출액', ['운송매출', '업무추진비', '매출-수수료', '기타매출']],
  ['Ⅱ. 매출원가', ['기사운송료', '기사고용산재', '넘버비', '매출원가', '기타매출원가']],
  ['Ⅲ. 판매비와관리비', ['직원급여', '성과급', '복리후생비', '세금', '임차료', '소모품비', '통신비', '기타판관비']],
  ['Ⅳ. 영업외수익/비용', ['대출이자', '잡이익', '접대비']],
  ['B/S. 재무활동', ['가수금', '미수금', '예치', '거래취소']],
];
const SECTION_OF = {};
ACCOUNT_MASTER.forEach(([sec, names]) => names.forEach(n => (SECTION_OF[n] = sec)));

const BANKS = ['법인통장', '세금&보험료통장', '수익통장', '카뱅수익통장'];

/** 계정별 거래 템플릿: [계정, 방향(out|in), 건수, 최소금액, 최대금액, 거래처, 메모, 통장] */
const TX_TEMPLATES = [
  ['운송매출', 'in', 14, 60_000_000, 160_000_000, '(주)가상유통', '운송료 정산', '법인통장'],
  ['업무추진비', 'in', 3, 3_000_000, 8_000_000, '가상물류센터', '업무추진비 입금', '법인통장'],
  ['매출-수수료', 'in', 2, 500_000, 1_500_000, '가상파트너스', '수수료', '수익통장'],
  ['기사운송료', 'out', 40, 20_000_000, 51_500_000, '기사 정산', '월 운송료 지급', '법인통장'],
  ['기사고용산재', 'out', 2, 9_000_000, 13_000_000, '근로복지공단', '기사 고용·산재보험', '세금&보험료통장'],
  ['넘버비', 'in', 6, 1_500_000, 4_000_000, '넘버 사용료', '넘버비 입금', '법인통장'],
  ['넘버비', 'out', 2, 500_000, 1_500_000, '넘버 지입', '넘버비 지급', '법인통장'],
  ['매출원가', 'out', 2, 400_000, 900_000, '가상정비', '차량 정비', '법인통장'],
  ['기타매출원가', 'out', 2, 300_000, 900_000, '가상자재', '부자재', '법인통장'],
  ['직원급여', 'out', 6, 3_500_000, 6_000_000, '직원 급여', '월 급여', '법인통장'],
  ['성과급', 'out', 3, 2_000_000, 4_000_000, '성과급', '분기 성과급', '수익통장'],
  ['복리후생비', 'out', 30, 6_000, 60_000, '가상식당', '직원식대(복리후생비)', '법인통장'],
  ['세금', 'out', 3, 3_000_000, 7_000_000, '가상세무서', '부가세·원천세', '세금&보험료통장'],
  ['임차료', 'out', 4, 550_000, 1_400_000, '가상빌딩', '사무실 임차료', '법인통장'],
  ['소모품비', 'out', 5, 20_000, 120_000, '가상마켓', '소모품 구매', '법인통장'],
  ['통신비', 'out', 2, 80_000, 140_000, '가상텔레콤', '통신요금', '법인통장'],
  ['기타판관비', 'out', 9, 300_000, 9_000_000, '가상거래처', '넘버 이전 진행건', '법인통장'],
  ['대출이자', 'out', 2, 3_000_000, 4_200_000, '가상은행', '대출이자', '법인통장'],
  ['잡이익', 'in', 2, 300_000, 900_000, '가상환급', '환급금', '수익통장'],
  ['접대비', 'out', 4, 800_000, 2_400_000, '가상한정식', '거래처 접대', '법인통장'],
  ['미수금', 'out', 1, 200_000, 200_000, '가상기사', '미수금', '법인통장'],
  ['예치', 'in', 3, 3_000_000, 12_000_000, '주식회사 운수대통로지스', '보험료 예치', '세금&보험료통장'],
  ['거래취소', 'out', 1, 11_000, 11_000, '가상식당', '거래취소', '법인통장'],
  ['거래취소', 'in', 1, 11_000, 11_000, '가상식당', '거래취소', '법인통장'],
];

/** 날짜 형식을 섞어 파서의 날짜 처리 경로를 모두 지나게 한다 */
function fmtDate(y, m, d, hh, mm, style) {
  if (style === 1) return `${y}.${pad(m)}.${pad(d)} ${pad(hh)}:${pad(mm)}:07`;
  if (style === 2) return `${y}${pad(m)}${pad(d)} ${pad(hh)}:${pad(mm)}`;
  if (style === 3) return Math.round((Date.UTC(y, m - 1, d) / 86400000 + 25569) * 1e5) / 1e5; // 엑셀 시리얼
  return `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}:22`;
}

function buildTransactions(year, month, rand, scale) {
  const days = new Date(year, month, 0).getDate();
  const txs = [];
  let n = 0;
  for (const [acct, dir, count, lo, hi, desc, memo, bank] of TX_TEMPLATES) {
    for (let i = 0; i < count; i++) {
      const amount = Math.round((lo + rand() * (hi - lo)) * scale / 10) * 10;
      const d = 1 + Math.floor(rand() * days);
      const style = n % 11 === 3 ? 1 : n % 37 === 5 ? 2 : n === 20 ? 3 : 0;
      txs.push({
        day: d,
        date: fmtDate(year, month, d, 9 + (n % 9), (n * 7) % 60, style),
        out: dir === 'out' ? amount : 0,
        in: dir === 'in' ? amount : 0,
        desc: `${desc} ${i + 1}`, memo, acct, bank,
      });
      n++;
    }
  }
  txs.sort((a, b) => a.day - b.day);
  return txs;
}

function buildPnl(txs) {
  const sum = {};
  ACCOUNT_MASTER.forEach(([, names]) => names.forEach(nm => (sum[nm] = { out: 0, in: 0 })));
  txs.forEach(t => { sum[t.acct].out += t.out; sum[t.acct].in += t.in; });
  const amt = {};
  ACCOUNT_MASTER.forEach(([sec, names]) => names.forEach(nm => {
    const s = sum[nm];
    if (sec.startsWith('Ⅰ') || sec.startsWith('Ⅳ')) amt[nm] = s.in - s.out;      // 수익 기준
    else if (sec.startsWith('B/S')) amt[nm] = Math.abs(s.out - s.in);
    else amt[nm] = s.out - s.in;                                                   // 비용 기준
  }));
  const tot = sec => ACCOUNT_MASTER.find(x => x[0] === sec)[1].reduce((s, nm) => s + amt[nm], 0);
  const rev = tot('Ⅰ. 매출액'), cogs = tot('Ⅱ. 매출원가'), sga = tot('Ⅲ. 판매비와관리비'), nonOp = tot('Ⅳ. 영업외수익/비용');
  return { amt, rev, cogs, gross: rev - cogs, sga, op: rev - cogs - sga, nonOp, net: rev - cogs - sga + nonOp };
}

function sheetBankLedger(txs, prevBal) {
  // 통장내역: A~G 블록(법인통장) / I~O 블록(나머지 통장이 세로로 쌓임)
  const rows = [];
  const put = (r, c, v) => { while (rows.length <= r) rows.push([]); rows[r][c] = v; };
  const writeBlock = (r0, c0, bank, title) => {
    const list = txs.filter(t => t.bank === bank);
    let bal = prevBal[bank];
    put(r0, c0, title);
    put(r0 + 1, c0, '▶ 전월이월'); put(r0 + 1, c0 + 3, bal); put(r0 + 1, c0 + 4, '← 수기입력');
    ['거래일시', '출금', '입금', '거래후 잔액', '거래내용', '메모', '계정'].forEach((h, i) => put(r0 + 2, c0 + i, h));
    let r = r0 + 3;
    for (const t of list) {
      bal += t.in - t.out;
      [t.date, t.out, t.in, bal, t.desc, t.memo, t.acct].forEach((v, i) => put(r, c0 + i, v));
      r++;
    }
    put(r, c0, '당월말잔액'); put(r, c0 + 3, bal);
    return { nextRow: r + 2, end: bal };
  };
  const ends = {};
  ends['법인통장'] = writeBlock(0, 0, '법인통장', '법인통장 (가상은행 000-000000-00-001 / 주식회사 운수대통로지스)').end;
  let r = 0;
  for (const bank of BANKS.slice(1)) {
    const res = writeBlock(r, 8, bank, `${bank} (가상은행 000-000000-00-00${BANKS.indexOf(bank) + 1} / 주식회사 운수대통로지스)`);
    ends[bank] = res.end; r = res.nextRow;
  }
  // 양식 안내 블록 (잔액·거래 없음 → 자금 현황에서 제외되어야 함)
  put(r, 8, '아래는 추가 통장 템플릿입니다.'); put(r + 1, 8, '▶ 전월이월'); put(r + 1, 11, 0);
  put(r + 4, 8, '② 통장명'); put(r + 5, 8, '▶ 전월이월'); put(r + 5, 11, 0);
  return { rows, ends };
}

function sheetTxUnion(txs) {
  const rows = [['거래일시', '출금', '입금', '거래내용', '메모', '계정', '통장', '순번', '조회키']];
  const seq = {};
  txs.forEach(t => {
    seq[t.acct] = (seq[t.acct] || 0) + 1;
    rows.push([t.date, t.out, t.in, t.desc, t.memo, t.acct, t.bank, seq[t.acct], `${t.acct}_${seq[t.acct]}`]);
  });
  for (let i = 0; i < 6; i++) rows.push(['', '', '', '', '', '', '', '', '']);   // 수식 결과가 빈 문자열인 행
  rows.push(['※ 이 시트는 통장내역에서 자동 집계됩니다. 직접 수정하지 마세요.']);
  rows.push(['※ H열(순번)과 I열(조회키)은 계정별 원장 조회용입니다.']);
  return rows;
}

function sheetPnl(txs, pnl, year, month) {
  const rows = [
    ['손익계산서'],
    [`주식회사 운수대통로지스 │ ${year}년 ${month}월`],
    ['※ B열=계정마스터 참조, C열=SUMIFS(B열) → 마스터 변경 시 자동 반영'],
    [],
    ['No', '계정과목', '금액', '매출대비'],
  ];
  const pctOf = v => (pnl.rev ? v / pnl.rev : 0);
  let no = 1;
  const section = (sec, totalLabel, total, after) => {
    rows.push([null, sec]);
    ACCOUNT_MASTER.find(x => x[0] === sec)[1].forEach(nm => rows.push([no++, nm, pnl.amt[nm], pctOf(pnl.amt[nm])]));
    if (totalLabel) rows.push([null, totalLabel, total, pctOf(total)]);
    (after || []).forEach(([label, v]) => rows.push([null, label, v, pctOf(v)]));
  };
  section('Ⅰ. 매출액', 'Ⅰ. 매출액 합계', pnl.rev);
  section('Ⅱ. 매출원가', 'Ⅱ. 매출원가 합계', pnl.cogs, [['◈ 매출총이익', pnl.gross]]);
  section('Ⅲ. 판매비와관리비', 'Ⅲ. 판매비와관리비 합계', pnl.sga, [['◈ 영업이익', pnl.op]]);
  section('Ⅳ. 영업외수익/비용', 'Ⅳ. 영업외수익/비용 합계', pnl.nonOp, [['◈ 경상이익', pnl.net]]);
  rows.push([]);
  rows.push([null, 'B/S. 재무활동']);
  ACCOUNT_MASTER.find(x => x[0] === 'B/S. 재무활동')[1].forEach(nm => rows.push([no++, nm, pnl.amt[nm]]));
  rows.push([], [], []);

  // 계정별 원장: 번호 + 날짜 + 금액 행 → 손익 항목으로 오인되면 안 된다
  rows.push(['계정별 원장'], []);
  ACCOUNT_MASTER.forEach(([sec, names]) => names.forEach(nm => {
    const list = txs.filter(t => t.acct === nm);
    rows.push([`▶ ${nm}`, null, null, sec, list.length]);
    rows.push(['No', '거래일시', '금액', '거래내용', '메모', '통장']);
    const income = sec.startsWith('Ⅰ') || sec.startsWith('Ⅳ');
    list.slice(0, 20).forEach((t, i) => rows.push([i + 1, t.date, income ? t.in - t.out : t.out - t.in, t.desc, t.memo, t.bank]));
    for (let i = list.length; i < 4; i++) rows.push(['', '', '', '', '', '']);
    rows.push([null, `${nm} 소계`, Math.abs(pnl.amt[nm])]);
    rows.push([]);
  }));
  return rows;
}

/**
 * 재무관리 엑셀 1개월분 생성
 * @returns {{ fileName:string, workbook:object, expected:object }}
 */
function makeFinanceWorkbook(year, month, opts = {}) {
  const rand = rng(year * 100 + month);
  const scale = opts.scale || 1;
  const txs = buildTransactions(year, month, rand, scale);
  const pnl = buildPnl(txs);
  const prevBal = { '법인통장': 280_000_000, '세금&보험료통장': 15_000_000, '수익통장': 360_000_000, '카뱅수익통장': 22_000_000 };
  const bank = sheetBankLedger(txs, prevBal);

  const wb = XLSX.utils.book_new();
  const master = [['계정과목 마스터'], ['※ 계정 추가 시 빈칸에 입력'], [], ['No', '손익구분', '계정과목']];
  let no = 1;
  ACCOUNT_MASTER.forEach(([sec, names]) => names.forEach(nm => master.push([no++, sec, nm])));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(master), '계정마스터');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bank.rows), '통장내역');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheetTxUnion(txs)), '거래통합');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheetPnl(txs, pnl, year, month)), '계정별원장_손익계산서');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['경영분석 Dashboard']]), '경영분석');

  return {
    fileName: `${String(year).slice(2)}년${month}월_재무관리.xlsx`,
    workbook: wb,
    expected: {
      year, month, txCount: txs.length, pnl, prevBal, endBal: bank.ends,
      totalIn: txs.reduce((s, t) => s + t.in, 0), totalOut: txs.reduce((s, t) => s + t.out, 0),
      sectionCounts: { revenue: 4, cogs: 5, sga: 8, nonOp: 3 },
    },
  };
}

// ────────────────────────────────────────────────────────────────
// 센터별 수익률(운송료 지출·수익 계산) 엑셀
// ────────────────────────────────────────────────────────────────
const CENTERS = ['가람센터', '나래센터', '다온센터', '라온센터', '마루센터', '바른센터', '새솔센터', '아름센터',
  '자람센터', '초록센터', '큰솔센터', '푸른센터', '하늘센터', '한빛센터'];

function makeProfitSheet(year, month, rand) {
  // 일부 센터는 특정 월에만 존재 (신규·종료 센터 추적 검증용)
  const active = CENTERS.filter((_, i) => !(i === 12 && month < 3 && year === 2026) && !(i === 13 && year === 2025));
  const cols = active.map((name, i) => {
    const drivers = 4 + Math.floor(rand() * 22);
    const deposit = Math.round(drivers * (5_200_000 + rand() * 1_400_000));
    const supply = Math.round(deposit / 1.1);
    const marginPct = 1.2 + rand() * 5.5 + (i % 5 === 0 ? -1.4 : 0);
    const net = Math.round(supply * marginPct / 100);
    return { name, drivers, deposit, supply, net, perDriver: Math.round(net / drivers) };
  });
  const row = (label, pick) => [label, ...cols.map(pick), cols.reduce((s, c) => s + (typeof pick(c) === 'number' ? pick(c) : 0), 0)];
  const rows = [
    [`${String(year).slice(2)}년 ${month}월 운송료 지출·수익 계산`],
    [],
    ['(단위: 원)'],
    ['센터명', ...cols.map(c => c.name), '합  계'],
    row('기사수', c => c.drivers),
    row('입금액', c => c.deposit),
    row('공급가액', c => c.supply),
    row('기사운송료', c => Math.round(c.supply * 0.9)),
    row('지입료', c => Math.round(c.supply * 0.01)),
    row('보험료', c => Math.round(c.supply * 0.012)),
    row('기타비용', c => Math.round(c.supply * 0.008)),
    row('순수익', c => c.net),
    ['기사당순수익', ...cols.map(c => c.perDriver), ''],
  ];
  return { rows, cols };
}

/**
 * 센터별 수익률 엑셀 생성 (여러 달 시트 포함)
 * @param {Array<[number, number]>} periods [[연, 월], ...]
 */
function makeProfitWorkbook(periods) {
  const wb = XLSX.utils.book_new();
  const expected = [];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['요약']]), '요약');
  for (const [y, m] of periods) {
    const { rows, cols } = makeProfitSheet(y, m, rng(y * 100 + m + 7));
    const pay = m === 12 ? [y + 1, 1] : [y, m + 1];
    const name = `${String(y).slice(2)}년 ${m}월 수익 계산(${String(pay[0]).slice(2)}년 ${pay[1]}월 지급)`;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
    expected.push({ sheetName: name, year: y, month: m, centers: cols });
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['회사수익 계산 (분석 제외 대상)']]), '회사수익 계산');
  return { fileName: '지출_수익_계산_운송료.xlsx', workbook: wb, expected };
}

/** 워크북 → 브라우저 업로드와 같은 형태(Uint8Array) */
function toBytes(workbook) {
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }));
}

const FINANCE_PERIODS = [[2025, 11], [2025, 12], [2026, 3], [2026, 5], [2026, 6], [2026, 7]];
const PROFIT_PERIODS = [[2025, 10], [2025, 11], [2025, 12], [2026, 1], [2026, 2], [2026, 3], [2026, 4], [2026, 5]];

module.exports = { makeFinanceWorkbook, makeProfitWorkbook, toBytes, FINANCE_PERIODS, PROFIT_PERIODS, ACCOUNT_MASTER, BANKS, CENTERS };
