/**
 * 브라우저 스모크 테스트 (선택 실행). 실제 화면을 띄워 로그인 → 업로드 → 모든 탭을 돌며
 * 오류 없이 그려지는지 확인하고 화면 캡처를 남긴다.
 *
 * 실행:  npm i -D playwright-core && npx playwright install chromium   (최초 1회)
 *        node tests/smoke.js
 *
 * Firebase 는 메모리 안의 가짜 구현으로 바꿔 끼우므로 실제 데이터에는 접근하지 않는다.
 *
 * 환경변수
 *   CHROMIUM_PATH  크롬 실행 파일 경로 (생략 시 playwright 기본값)
 *   VENDOR_DIR     cdnjs 파일(xlsx.full.min.js, chart.umd.min.js, html2canvas.min.js)을 둔 폴더.
 *                  인터넷이 막힌 환경에서 CDN 대신 사용한다
 *   SHOTS_DIR      화면 캡처를 저장할 폴더 (생략 시 저장하지 않음)
 *   VIEWPORT       화면 크기. 예: 390x844 (생략 시 1440x900)
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright-core');
const fx = require('./fixtures');

const ROOT = path.join(__dirname, '..');
const { CHROMIUM_PATH, VENDOR_DIR, SHOTS_DIR, VIEWPORT } = process.env;
const [VIEW_W, VIEW_H] = (VIEWPORT || '1440x900').split('x').map(Number);

/** 메모리 Firestore·Auth. 앱이 쓰는 메서드만 구현한다 */
const FIREBASE_FAKE = `
(function () {
  const data = {};
  const col = name => (data[name] = data[name] || new Map());
  const snapshot = docs => ({ docs: docs.map(d => ({ data: () => d })) });
  const listeners = [];
  let user = null;
  const emit = () => listeners.forEach(cb => setTimeout(() => cb(user), 0));
  window.__fake = { data, calls: { get: 0, set: 0 } };
  window.firebase = {
    initializeApp() {},
    firestore: () => ({
      collection: name => ({
        orderBy: () => ({ get: async () => { window.__fake.calls.get++; return snapshot([...col(name).values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt))); } }),
        doc: id => ({
          set: async value => { window.__fake.calls.set++; col(name).set(id, JSON.parse(JSON.stringify(value))); },
          delete: async () => { col(name).delete(id); },
        }),
      }),
    }),
    auth: () => ({
      onAuthStateChanged(cb) { listeners.push(cb); emit(); },
      async signInWithEmailAndPassword(email, pw) {
        if (pw !== 'correct') { const e = new Error('bad'); e.code = 'auth/invalid-credential'; throw e; }
        user = { email }; emit();
      },
      async signOut() { user = null; emit(); },
    }),
  };
})();`;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };

function serve() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** 업로드할 파일을 메모리에서 만든다. 한글 파일명을 그대로 전달하기 위해 디스크 경로 대신 버퍼를 쓴다 */
function buildFixtures() {
  const upload = f => ({ name: f.fileName, mimeType: XLSX_MIME, buffer: Buffer.from(fx.toBytes(f.workbook)) });
  const finance = fx.FINANCE_PERIODS.map(([y, m], i) => {
    const f = fx.makeFinanceWorkbook(y, m, { scale: 0.9 + i * 0.04 });
    return { file: upload(f), expected: f.expected };
  });
  return { finance, profit: upload(fx.makeProfitWorkbook(fx.PROFIT_PERIODS)) };
}

async function main() {
  const files = buildFixtures();
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  // 로케일이 없는 리눅스 환경에서는 한글 파일명이 깨지므로 UTF-8 로케일을 지정한다
  const env = { ...process.env, LANG: process.env.LANG || 'C.UTF-8', LC_ALL: process.env.LC_ALL || 'C.UTF-8' };
  const browser = await chromium.launch({ executablePath: CHROMIUM_PATH || undefined, args: ['--no-sandbox'], env });
  const page = await browser.newPage({ viewport: { width: VIEW_W, height: VIEW_H } });

  const problems = [];
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.route('**://www.gstatic.com/**', r =>
    r.fulfill({ contentType: 'text/javascript', body: r.request().url().includes('firebase-app') ? FIREBASE_FAKE : '' }));
  if (VENDOR_DIR) {
    await page.route('**://cdnjs.cloudflare.com/**', r => {
      const local = path.join(VENDOR_DIR, path.basename(r.request().url()));
      return fs.existsSync(local)
        ? r.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(local) })
        : r.abort();
    });
    await page.route('**://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  }

  let step = 0;
  const shot = async name => {
    if (!SHOTS_DIR) return;
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await page.waitForTimeout(450);   // 화면 전환 애니메이션이 끝난 뒤 찍는다
    await page.screenshot({ path: path.join(SHOTS_DIR, `${String(++step).padStart(2, '0')}_${name}.png`) });
  };
  const check = async (label, fn) => {
    try { await fn(); console.log('  ✓', label); }
    catch (e) { problems.push(`${label}: ${e.message.split('\n')[0]}`); console.log('  ✗', label, '→', e.message.split('\n')[0]); }
  };
  const expectText = async (selector, text) => {
    const body = await page.locator(selector).first().innerText();
    if (!body.includes(text)) throw new Error(`'${text}' 없음 (${selector}): ${body.slice(0, 80)}`);
  };
  const openTabs = async (screen, namePrefix) => {
    const tabs = page.locator(`#${screen} [role="tab"]`);
    for (let i = 0; i < await tabs.count(); i++) {
      const label = (await tabs.nth(i).innerText()).trim();
      await tabs.nth(i).click();
      await page.waitForTimeout(500);
      const panel = page.locator(`#${screen} [role="tabpanel"]:not([hidden])`);
      if ((await panel.innerText()).trim().length < 10) throw new Error(`'${label}' 탭이 비어 있음`);
      await shot(`${namePrefix}_${label.replace(/\s+/g, '')}`);
    }
  };

  await page.goto(base, { waitUntil: 'load' });
  await page.waitForSelector('#loginForm');

  console.log('[로그인]');
  await shot('login');
  await check('틀린 비밀번호는 안내 문구를 보여준다', async () => {
    await page.fill('#loginId', 'tester@example.com'); await page.fill('#loginPw', 'wrong'); await page.click('#loginBtn');
    await page.waitForFunction(() => document.querySelector('#loginError').textContent.length > 0);
    await expectText('#loginError', '올바르지 않습니다');
  });
  await check('로그인하면 처음 화면이 보인다', async () => {
    await page.fill('#loginPw', 'correct'); await page.click('#loginBtn');
    await page.waitForSelector('#hubScreen.active');
    await expectText('#userEmail', 'tester@example.com');
  });
  await shot('hub');

  console.log('[재무관리]');
  await page.click('[data-nav="upload-finance"]');
  await check('여섯 달 파일을 올리면 달별로 보관된다', async () => {
    for (const f of files.finance) {
      await page.setInputFiles('#financeFileInput', f.file);
      await page.waitForFunction(n => document.querySelectorAll('#financeSavedList .saved-item').length === n, files.finance.indexOf(f) + 1);
    }
    const options = await page.locator('#financeMonthDropdown option').allInnerTexts();
    if (options.join() !== fx.FINANCE_PERIODS.map(([y, m]) => `${y}년 ${m}월`).join()) throw new Error('월 목록: ' + options.join());
  });
  await check('같은 달을 다시 올리면 덮어쓴다', async () => {
    await page.setInputFiles('#financeFileInput', files.finance[5].file);
    await page.waitForFunction(() => /바꿨습니다/.test(document.querySelector('#toastHost').textContent));
    if (await page.locator('#financeSavedList .saved-item').count() !== 6) throw new Error('보관 파일 수가 늘어남');
  });
  await check('엑셀이 아닌 파일은 거부한다', async () => {
    await page.setInputFiles('#financeFileInput', { name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await expectText('#financeError', '엑셀 파일');
  });
  await shot('finance_upload');

  await check('월간보고: 지표와 모든 탭', async () => {
    const before = await page.evaluate(() => window.__fake.calls.get);
    await page.click('#finMonthlyBtn');
    await page.waitForSelector('#finMonthlyDashboard.active .kpis');
    const e = files.finance[5].expected.pnl;
    const shown = await page.locator('#finMonthlyDashboard .kpi-value span').first().getAttribute('title');
    if (shown !== Math.round(e.rev).toLocaleString('ko-KR') + '원') throw new Error(`매출액 ${shown}`);
    await expectText('#finMonthlyDashboard [data-panel="pnl"]', '기타판관비');
    const reads = (await page.evaluate(() => window.__fake.calls.get)) - before;
    if (reads !== 0) throw new Error(`보고서를 열 때 서버를 ${reads}회 다시 읽음 (캐시 미사용)`);
    await openTabs('finMonthlyDashboard', 'monthly');
  });
  await check('월간보고: 조회 월을 바꾸면 내용이 바뀐다', async () => {
    await page.selectOption('#finMonthlyDashboard [data-month]', '0');
    await page.waitForFunction(() => document.querySelector('#finMonthlyDashboard .page-meta') && document.querySelector('#finMonthlyDashboard [data-month]').selectedOptions[0].textContent.includes('2025년 11월'));
    const e = files.finance[0].expected.pnl;
    const shown = await page.locator('#finMonthlyDashboard .kpi-value span').first().getAttribute('title');
    if (shown !== Math.round(e.rev).toLocaleString('ko-KR') + '원') throw new Error(`바꾼 달의 매출액이 아님: ${shown}`);
  });
  await page.click('#finMonthlyDashboard [data-nav="upload-finance"]');
  await check('주간보고: 통장현황과 거래내역 필터', async () => {
    await page.click('#finWeeklyBtn');
    await page.waitForSelector('#finWeeklyDashboard.active .bank-hero');
    if (await page.locator('#finWeeklyDashboard .bank-card').count() !== 4) throw new Error('통장 카드 수');
    await openTabs('finWeeklyDashboard', 'weekly');
    await page.selectOption('#fAcct', '기타판관비');
    await expectText('#txSummary', '총 9건');
    await page.fill('#fSearch', '존재하지않는거래');
    await page.waitForFunction(() => document.querySelector('#txBody').textContent.includes('조건에 맞는 거래가 없습니다'));
  });

  console.log('[센터별 수익률]');
  await page.click('[data-nav="hub"]');
  await page.click('[data-nav="upload-profit"]');
  await check('파일을 올리면 수익 계산 시트를 찾는다', async () => {
    await page.setInputFiles('#profitFileInput', files.profit);
    await page.waitForSelector('#profitControls:not([hidden])');
    if (await page.locator('#profitSheetDropdown option').count() !== fx.PROFIT_PERIODS.length) throw new Error('시트 수');
  });
  await shot('profit_upload');
  await check('대시보드: 모든 탭', async () => {
    await page.click('#profitGenerateBtn');
    await page.waitForSelector('#profitDashboard.active .kpis');
    await openTabs('profitDashboard', 'profit');
  });
  await check('센터 검색과 표 정렬', async () => {
    await page.click('#profitDashboard [data-tab="single"]');
    await page.fill('#centerSearch', '가람');
    await page.waitForFunction(() => document.querySelectorAll('#gradeTable tbody tr:not([hidden])').length === 1);
    await page.fill('#centerSearch', '');
    await page.click('#gradeTable thead th:nth-child(8)');   // 총 순수익 오름차순
    const values = await page.locator('#gradeTable tbody td:nth-child(8)').evaluateAll(tds => tds.map(td => Number(td.dataset.sort)));
    if (values.some((v, i) => i > 0 && values[i - 1] > v)) throw new Error('금액 정렬이 원 단위 기준이 아님');
  });
  await check('센터 추적: 센터를 바꾸면 다시 그린다', async () => {
    await page.click('#profitDashboard [data-tab="tracking"]');
    await page.selectOption('#trackCenter', '하늘센터');
    await expectText('#trackBody', '하늘센터 월별 이력');
  });

  console.log('[공통]');
  await check('PNG 저장: 이미지 파일을 내려받는다', async () => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#profitDashboard [data-export]')]);
    if (!/^센터별수익률_.+\.png$/.test(download.suggestedFilename())) throw new Error('파일명: ' + download.suggestedFilename());
  });
  await check('어두운 테마로 바꾸면 현재 화면을 다시 그린다', async () => {
    await page.click('#themeToggle');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.waitForSelector('#profitDashboard.active .kpis');
    await page.waitForTimeout(500);
    await shot('profit_dark');
    await page.click('#themeToggle');
  });
  await check('엑셀에서 온 문자열은 HTML로 실행되지 않는다', async () => {
    const evil = '<img src=x onerror="window.__xss=1">';
    await page.evaluate(name => {
      const m = UD.state.profit.months;
      m[m.length - 1].centers[0].name = name;
      UD.views.profit.render(m.length - 1);
    }, evil);
    await page.waitForTimeout(400);
    if (await page.evaluate(() => window.__xss)) throw new Error('스크립트가 실행됨');
    await expectText('#gradeTable', '<img src=x');
  });
  await check('로그아웃하면 로그인 화면으로 돌아가고 데이터가 지워진다', async () => {
    await page.click('[data-nav="logout"]');
    await page.waitForSelector('#loginScreen:not([hidden])');
    if ((await page.locator('#profitDashboard').innerHTML()).trim() !== '') throw new Error('대시보드 내용이 남아 있음');
  });

  await browser.close();
  server.close();

  const unique = [...new Set(problems)];
  console.log(unique.length ? `\n실패 ${unique.length}건\n` + unique.map(p => '  - ' + p).join('\n') : '\n모든 화면 정상');
  process.exit(unique.length ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
