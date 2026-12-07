/**
 * 센터별 수익률 엑셀 파서 ('수익 계산' 시트).
 *
 * 시트 구조: 행 = 항목(센터명·기사수·입금액·공급가액·…·순수익·기사당순수익), 열 = 센터.
 * 항목 행의 위치는 달마다 달라질 수 있어 A·B열의 라벨로 먼저 찾고,
 * 라벨을 못 찾으면 과거 양식의 행 번호 후보와 전수 탐색을 차례로 시도한다.
 *
 * DOM에 의존하지 않는다 (Node 테스트에서 그대로 불러 쓴다).
 */
(function (root) {
  'use strict';

  const XLSX = root.XLSX || (typeof require === 'function' ? require('../vendor/xlsx.full.min.js') : null);

  /** 센터가 아닌 열 (합계·넘버 관련 열) */
  const SKIP_COLUMNS = ['합  계', '합 계', '넘버지입료', '넘버사용료'];

  /** 항목 행을 찾는 라벨 키워드 */
  const ROW_KEYWORDS = {
    centers:   ['센터명', '센터', '지점명', '배송센터'],
    drivers:   ['기사수', '기사 수', '배송기사'],
    deposit:   ['입금액', '입금 액', '총입금'],
    supply:    ['공급가액', '공급가', '공급 가액'],
    netProfit: ['순수익', '순 수익', '회사순수익', '기사순수익'],
    perDriver: ['기사당순수익', '기사당 순수익', '1인당순수익', '기사당수익', '기사당 수익'],
  };

  /** 라벨 탐색이 실패했을 때 시도하는 과거 양식의 행 번호 (0부터 시작) */
  const LEGACY_ROW_MAPS = [
    { centers: 3, drivers: 4, deposit: 5, supply: 6, netProfit: 37, perDriver: 38 },
    { centers: 3, drivers: 4, deposit: 5, supply: 6, netProfit: 35, perDriver: 36 },
    { centers: 3, drivers: 4, deposit: 5, supply: 6, netProfit: 39, perDriver: 40 },
    { centers: 4, drivers: 5, deposit: 6, supply: 7, netProfit: 38, perDriver: 39 },
    { centers: 2, drivers: 3, deposit: 4, supply: 5, netProfit: 36, perDriver: 37 },
    { centers: 3, drivers: 4, deposit: 5, supply: 6, netProfit: 33, perDriver: 34 },
    { centers: 3, drivers: 4, deposit: 5, supply: 6, netProfit: 41, perDriver: 42 },
  ];

  const round2 = n => Math.round(n * 100) / 100;

  function cellNumber(raw, row, col) {
    if (!raw[row]) return 0;
    const v = raw[row][col];
    return typeof v === 'number' ? v : parseFloat(v) || 0;
  }

  /** 분석 대상 시트: 이름에 '수익 계산'이 있고 '회사수익'이 아닌 시트 */
  function listProfitSheets(workbook) {
    return workbook.SheetNames.filter(n => n.includes('수익 계산') && !n.includes('회사수익'));
  }

  /**
   * 시트 이름에서 귀속 월을 읽는다. 예: '26년 5월 수익 계산(26년 6월 지급)'
   * @returns {{year:number, month:number, quarter:number, label:string, payLabel:string}}
   */
  function parseSheetPeriod(name) {
    const mm = name.match(/(\d{2,4})년\s*(\d{1,2})월/);
    const pm = name.match(/[(\[（]\s*(\d{2,4})년\s*(\d{1,2})월\s*지급/);

    let year = new Date().getFullYear();
    let month = 1;
    if (mm) {
      year = parseInt(mm[1], 10);
      if (year < 100) year += 2000;
      month = parseInt(mm[2], 10);
    }

    let payLabel = '';
    if (pm) {
      let payYear = parseInt(pm[1], 10);
      if (payYear < 100) payYear += 2000;
      payLabel = `${payYear}년 ${parseInt(pm[2], 10)}월 지급`;
    }

    return { year, month, quarter: Math.ceil(month / 3), label: mm ? `${year}년 ${month}월` : name, payLabel };
  }

  /** A·B열 라벨로 항목 행 번호를 찾는다. 필수 항목(센터·입금액·순수익)이 없으면 null */
  function findRowsByLabel(raw) {
    const map = {};
    for (let r = 0; r < raw.length; r++) {
      if (!raw[r]) continue;
      const text = [raw[r][0], raw[r][1]].map(c => String(c ?? '').replace(/[\s\n]/g, '')).join('');
      if (!text) continue;
      for (const [key, keywords] of Object.entries(ROW_KEYWORDS)) {
        if (map[key] == null && keywords.some(kw => text.includes(kw.replace(/\s/g, '')))) map[key] = r;
      }
    }
    return map.centers != null && map.deposit != null && map.netProfit != null ? map : null;
  }

  /** 행 번호 조합으로 센터 목록을 뽑는다. 수익률 내림차순 정렬 */
  function extractWithRowMap(raw, rowMap) {
    if (!rowMap) return [];
    const names = raw[rowMap.centers] || [];
    const centers = [];
    for (let col = 1; col < names.length; col++) {
      const rawName = names[col];
      if (!rawName || SKIP_COLUMNS.some(s => String(rawName).includes(s))) continue;
      const name = String(rawName).replace(/[\n\r]/g, ' ').trim();
      if (!name) continue;

      const deposit = cellNumber(raw, rowMap.deposit, col);
      const supply = cellNumber(raw, rowMap.supply, col);
      if (deposit === 0 && supply === 0) continue;

      const net = cellNumber(raw, rowMap.netProfit, col);
      const perDriverRow = rowMap.perDriver != null ? rowMap.perDriver : rowMap.netProfit + 1;
      centers.push({
        name,
        drivers: Math.round(cellNumber(raw, rowMap.drivers, col)) || 0,
        margin: round2(supply > 0 ? (net / supply) * 100 : 0),   // 수익률(%) = 순수익 ÷ 공급가액
        perDriver: Math.round(cellNumber(raw, perDriverRow, col)),
        net: Math.round(net),
        supply: Math.round(supply),
        deposit: Math.round(deposit),
      });
    }
    centers.sort((a, b) => b.margin - a.margin);
    return centers;
  }

  /** 라벨·과거 양식 모두 실패했을 때: 글자 행을 센터명 후보로 잡고 순수익 행을 전수 탐색 */
  function bruteForce(raw) {
    const centerRows = [];
    for (let r = 0; r < Math.min(raw.length, 15); r++) {
      if (!raw[r]) continue;
      const textCells = raw[r].slice(1).filter(c => c && typeof c === 'string' && c.trim().length > 1).length;
      if (textCells >= 3) centerRows.push(r);
    }
    if (!centerRows.length) centerRows.push(3);

    for (const cr of centerRows) {
      for (let npRow = cr + 8; npRow < Math.min(raw.length, cr + 70); npRow++) {
        if (!raw[npRow]) continue;
        const numbers = raw[npRow].slice(1).filter(c => typeof c === 'number').length;
        if (numbers < 3) continue;
        for (const [depOffset, supOffset] of [[2, 3], [1, 2], [3, 4]]) {
          const rowMap = { centers: cr, drivers: cr + 1, deposit: cr + depOffset, supply: cr + supOffset, netProfit: npRow, perDriver: npRow + 1 };
          const result = extractWithRowMap(raw, rowMap);
          if (result.length > 0) return result;
        }
      }
    }
    return [];
  }

  /** 시트를 2차원 배열로 읽는다 (진단 화면에서도 사용) */
  function readRows(workbook, sheetName) {
    return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: null });
  }

  /**
   * 시트 하나에서 센터별 데이터를 추출한다.
   * @returns {Array<{name,drivers,margin,perDriver,net,supply,deposit}>} 인식 실패 시 빈 배열
   */
  function extractCenters(workbook, sheetName) {
    const raw = readRows(workbook, sheetName);
    const candidates = [findRowsByLabel(raw), ...LEGACY_ROW_MAPS].filter(Boolean);
    for (const rowMap of candidates) {
      const result = extractWithRowMap(raw, rowMap);
      if (result.length > 0) return result;
    }
    return bruteForce(raw);
  }

  /**
   * 워크북의 모든 수익 계산 시트를 월 순서로 읽는다.
   * @param {string} [fallbackSheet] 수익 계산 시트가 하나도 없을 때 대신 읽을 시트
   * @returns {{months:Array, failed:string[]}} failed = 센터를 찾지 못한 시트 이름
   */
  function extractAllMonths(workbook, fallbackSheet) {
    const profitSheets = listProfitSheets(workbook);
    const sheets = profitSheets.length ? profitSheets : [fallbackSheet].filter(Boolean);
    const months = [];
    const failed = [];
    for (const sheetName of sheets) {
      let centers = [];
      try { centers = extractCenters(workbook, sheetName); } catch (e) { centers = []; }
      if (centers.length) months.push({ sheetName, ...parseSheetPeriod(sheetName), centers });
      else failed.push(sheetName);
    }
    months.sort((a, b) => a.year * 100 + a.month - (b.year * 100 + b.month));
    return { months, failed };
  }

  const api = { listProfitSheets, parseSheetPeriod, extractCenters, extractAllMonths, readRows };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UD = root.UD || {};
  root.UD.parseProfit = api;
})(typeof window !== 'undefined' ? window : globalThis);
