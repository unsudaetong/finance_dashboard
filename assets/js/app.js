/**
 * 앱 본체: 로그인, 화면 전환, 테마, 파일 업로드·보관 목록, PNG 저장.
 *
 * 화면 구성 (index.html 의 .screen)
 *   hub → profitUpload → profitDashboard
 *       → financeUpload → finWeeklyDashboard / finMonthlyDashboard
 *
 * 스크립트 로드 순서: config → utils → store → parse-* → charts → view-* → app
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});
  const U = UD.utils;
  const { esc, $, $$, toast } = U;

  UD.state = {
    profit: { workbook: null, months: [], idx: 0 },
    finance: { months: [], idx: 0 },
    /** 지금 보고 있는 대시보드를 다시 그리는 함수 (테마 전환 시 사용). 대시보드가 아니면 null */
    rerender: null,
  };

  let auth = null;

  // ════════════════════════════════════════════════════════════
  // 테마
  // ════════════════════════════════════════════════════════════

  const THEME_KEY = 'ud-theme';

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const btn = $('#themeToggle');
    if (btn) {
      const dark = theme === 'dark';
      btn.innerHTML = U.icon(dark ? 'sun' : 'moon');
      btn.setAttribute('aria-label', dark ? '밝은 화면으로 전환' : '어두운 화면으로 전환');
      btn.title = dark ? '밝은 화면' : '어두운 화면';
    }
    if (root.Chart) UD.charts.applyDefaults();
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* 저장 불가 환경에서는 이번 접속에만 적용 */ }
    applyTheme(next);
    if (UD.state.rerender) UD.state.rerender();   // 차트 색은 그릴 때 정해지므로 다시 그린다
  }

  function initialTheme() {
    try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'; } catch (e) { return 'light'; }
  }

  // ════════════════════════════════════════════════════════════
  // 로그인
  // ════════════════════════════════════════════════════════════

  const LOGIN_ERRORS = {
    'auth/user-not-found': '등록되지 않은 이메일입니다.',
    'auth/wrong-password': '비밀번호가 올바르지 않습니다.',
    'auth/invalid-email': '올바른 이메일 형식을 입력하세요.',
    'auth/too-many-requests': '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.',
    'auth/invalid-credential': '이메일 또는 비밀번호가 올바르지 않습니다.',
    'auth/network-request-failed': '네트워크에 연결할 수 없습니다. 연결 상태를 확인하세요.',
  };

  async function handleLogin(e) {
    e.preventDefault();
    const btn = $('#loginBtn');
    const errorEl = $('#loginError');
    btn.disabled = true;
    btn.textContent = '로그인 중…';
    errorEl.textContent = '';
    try {
      await auth.signInWithEmailAndPassword($('#loginId').value.trim(), $('#loginPw').value);
      // 화면 전환은 onAuthStateChanged 가 처리한다
    } catch (err) {
      errorEl.textContent = LOGIN_ERRORS[err.code] || '로그인하지 못했습니다. 잠시 후 다시 시도하세요.';
      $('#loginPw').value = '';
      $('#loginPw').focus();
    } finally {
      btn.disabled = false;
      btn.textContent = '로그인';
    }
  }

  function onAuthChanged(user) {
    $('#loginScreen').hidden = !!user;
    $('#appShell').hidden = !user;
    if (user) {
      $('#userEmail').textContent = user.email || '';
      goHub();
    } else {
      // 로그아웃하면 화면에 남은 데이터를 지운다
      UD.charts.destroyAll();
      UD.state.profit = { workbook: null, months: [], idx: 0 };
      UD.state.finance = { months: [], idx: 0 };
      UD.state.rerender = null;
      UD.store.invalidate('profit');
      UD.store.invalidate('finance');
      parsedFinance.clear();
      $$('.dashboard').forEach(d => { d.innerHTML = ''; });
      $('#loginForm').reset();
      $('#loginError').textContent = '';
    }
  }

  // ════════════════════════════════════════════════════════════
  // 화면 전환
  // ════════════════════════════════════════════════════════════

  /**
   * @param {string} id 보여줄 .screen 의 id
   * @param {Function|null} [rerender] 대시보드라면 다시 그리는 함수
   */
  function showScreen(id, rerender = null) {
    $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
    UD.state.rerender = rerender;
    root.scrollTo(0, 0);
  }

  function goHub() {
    UD.charts.destroyAll();
    showScreen('hubScreen');
  }

  function showUpload(type) {
    UD.charts.destroyAll();
    showScreen(type === 'profit' ? 'profitUpload' : 'financeUpload');
    UD.store.invalidate(type);   // 다른 사람이 올린 파일이 보이도록 화면에 들어올 때마다 새로 읽는다
    refreshSaved(type);
  }

  const NAV = {
    hub: goHub,
    'upload-profit': () => showUpload('profit'),
    'upload-finance': () => showUpload('finance'),
    logout: () => auth.signOut(),
    theme: toggleTheme,
  };

  // ════════════════════════════════════════════════════════════
  // 보관 파일 목록
  // ════════════════════════════════════════════════════════════

  async function refreshSaved(type) {
    const listEl = $(`#${type}SavedList`);
    let files;
    try {
      files = await UD.store.list(type);
    } catch (e) {
      console.error('보관 파일 조회 실패:', e);
      listEl.innerHTML = '<div class="saved-empty">보관 파일을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.</div>';
      return;
    }
    listEl.innerHTML = files.length
      ? files.map(f => `
        <div class="saved-item">
          ${U.icon('file', 'si-icon')}
          <div class="si-info">
            <div class="si-name" title="${esc(f.fileName)}">${esc(f.fileName)}</div>
            <div class="si-meta">${esc(U.dateTimeStamp(f.savedAt))} 저장 · ${Math.round((f.sizeBytes || 0) / 1024).toLocaleString('ko-KR')}KB</div>
          </div>
          <div class="si-actions" data-type="${type}" data-id="${esc(f.id)}">
            <button class="btn btn-sm btn-primary" data-action="load">불러오기</button>
            <button class="btn btn-sm" data-action="download">${U.icon('download')} 다운로드</button>
            <button class="btn btn-sm btn-danger" data-action="delete" aria-label="${esc(f.fileName)} 삭제">${U.icon('trash')}</button>
          </div>
        </div>`).join('')
      : '<div class="saved-empty">저장된 파일이 없습니다</div>';
    if (type === 'finance') refreshFinanceMonths(files);
  }

  async function onSavedAction(type, id, action, button) {
    const file = await UD.store.get(type, id);
    if (!file) { toast('파일을 찾을 수 없습니다. 목록을 새로 고칩니다.', 'error'); UD.store.invalidate(type); return refreshSaved(type); }

    if (action === 'delete') {
      if (!confirm(`'${file.fileName}' 파일을 삭제할까요?\n삭제하면 되돌릴 수 없습니다.`)) return;
      try {
        await UD.store.remove(type, id);
        toast('파일을 삭제했습니다.', 'success');
      } catch (e) {
        console.error('삭제 실패:', e);
        toast('삭제하지 못했습니다. 잠시 후 다시 시도하세요.', 'error');
      }
      return refreshSaved(type);
    }

    const bytes = UD.store.fileBytes(file);
    if (!bytes) return toast('이전 방식으로 저장된 파일이라 내용을 읽을 수 없습니다. 다시 업로드해 주세요.', 'error');

    if (action === 'download') {
      const name = /\.xlsx?$/i.test(file.fileName || '') ? file.fileName : `${file.fileName || id}.xlsx`;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      return;
    }

    // action === 'load'
    if (type === 'profit') {
      try {
        openProfitWorkbook(XLSX.read(bytes, { type: 'array' }), file.fileName, '보관된 파일을 불러왔습니다');
      } catch (e) {
        console.error('파일 열기 실패:', e);
        toast('파일을 열지 못했습니다.', 'error');
      }
    } else {
      const select = $('#financeMonthDropdown');
      if ([...select.options].some(o => o.value === id)) select.value = id;
      setDropzoneText('finance', file.fileName, '아래에서 주간보고 또는 월간보고를 여세요');
      button.blur();
      $('#finMonthlyBtn').focus();
    }
  }

  // ════════════════════════════════════════════════════════════
  // 업로드 공통
  // ════════════════════════════════════════════════════════════

  function setDropzoneText(type, main, hint) {
    const dz = $(`#${type}Dropzone`);
    $('.dz-main', dz).textContent = main;
    $('.dz-hint', dz).textContent = hint;
  }

  function setBusy(type, busy) { $(`#${type}Spinner`).hidden = !busy; }

  function showError(type, message) {
    const el = $(`#${type}Error`);
    el.textContent = message;
    el.hidden = !message;
  }

  /** 드롭존에 클릭·드래그·키보드 업로드를 연결한다 */
  function wireDropzone(type, onFile) {
    const dz = $(`#${type}Dropzone`);
    const input = $(`#${type}FileInput`);
    const pick = file => {
      if (!file) return;
      if (!/\.xlsx?$/i.test(file.name)) return showError(type, '엑셀 파일(.xlsx, .xls)만 올릴 수 있습니다.');
      showError(type, '');
      onFile(file);
    };
    dz.addEventListener('click', () => input.click());
    dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); pick(e.dataTransfer.files[0]); });
    input.addEventListener('change', () => { pick(input.files[0]); input.value = ''; });   // 같은 파일을 다시 고를 수 있게 비운다
  }

  // ════════════════════════════════════════════════════════════
  // 센터별 수익률 업로드
  // ════════════════════════════════════════════════════════════

  function openProfitWorkbook(workbook, fileName, hint) {
    UD.state.profit.workbook = workbook;
    const sheets = UD.parseProfit.listProfitSheets(workbook);
    const list = sheets.length ? sheets : workbook.SheetNames;
    const select = $('#profitSheetDropdown');
    select.innerHTML = list.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    if (list.length) select.value = list[list.length - 1];
    $('#profitControls').hidden = false;
    setDropzoneText('profit', fileName, `${hint} · 시트 ${workbook.SheetNames.length}개 중 수익 계산 ${sheets.length}개`);
  }

  async function handleProfitFile(file) {
    setBusy('profit', true);
    try {
      const buffer = await file.arrayBuffer();
      let workbook;
      try { workbook = XLSX.read(buffer, { type: 'array' }); }
      catch (e) { return showError('profit', '파일을 읽을 수 없습니다. 엑셀 파일이 손상되지 않았는지 확인하세요.'); }
      openProfitWorkbook(workbook, file.name, '파일을 읽었습니다');
      try {
        await UD.store.save('profit', 'profit_' + UD.store.safeId(file.name), file.name, buffer);
        toast('파일을 저장했습니다.', 'success');
        refreshSaved('profit');
      } catch (e) {
        console.error('저장 실패:', e);
        showError('profit', `클라우드에 저장하지 못했습니다. 대시보드는 지금 바로 볼 수 있습니다. (${e.message})`);
      }
    } finally {
      setBusy('profit', false);
    }
  }

  function generateProfitDashboard() {
    const state = UD.state.profit;
    const selected = $('#profitSheetDropdown').value;
    showError('profit', '');
    const { months, failed } = UD.parseProfit.extractAllMonths(state.workbook, selected);
    if (!months.length) {
      showError('profit', '센터 데이터를 찾지 못했습니다. 열린 진단 창에서 시트 구조를 확인하세요.');
      UD.views.profit.showDiagnostic(UD.parseProfit.readRows(state.workbook, selected), selected);
      return;
    }
    if (failed.length) toast(`읽지 못한 시트 ${failed.length}개는 제외했습니다: ${failed.join(', ')}`, 'info', 6000);
    state.months = months;
    const idx = months.findIndex(m => m.sheetName === selected);
    UD.views.profit.render(idx >= 0 ? idx : months.length - 1);
  }

  // ════════════════════════════════════════════════════════════
  // 재무관리 업로드
  // ════════════════════════════════════════════════════════════

  /** 파일 파싱 결과 캐시. 키 = 문서 ID + 저장 시각 (같은 파일을 보고서 열 때마다 다시 읽지 않는다) */
  const parsedFinance = new Map();

  /** 보관 목록으로 '분석할 월' 선택 상자를 채운다 */
  function refreshFinanceMonths(files) {
    const select = $('#financeMonthDropdown');
    const keep = select.value;
    const entries = files.map(f => {
      const m = f.id.match(/finance_(\d{4})-(\d{2})/);
      return { id: f.id, label: m ? `${m[1]}년 ${parseInt(m[2], 10)}월` : f.fileName, sortKey: m ? m[1] + m[2] : '999999' };
    }).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    select.innerHTML = entries.map(e => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join('');
    if (entries.length) select.value = entries.some(e => e.id === keep) ? keep : entries[entries.length - 1].id;
    $('#financeControls').hidden = !entries.length;
  }

  async function handleFinanceFile(file) {
    setBusy('finance', true);
    try {
      const buffer = await file.arrayBuffer();
      let data;
      try { data = UD.parseFinance.extractFinanceData(XLSX.read(buffer, { type: 'array' })); }
      catch (e) { return showError('finance', '파일을 읽을 수 없습니다. 엑셀 파일이 손상되지 않았는지 확인하세요.'); }

      // 내용이 비어 있으면 저장하지 않는다. 같은 달의 정상 파일을 빈 파일로 덮어쓰는 사고를 막는다.
      if (!data.revTotal && !data.transactions.length && !data.accounts.length) {
        return showError('finance', '재무 데이터를 찾지 못했습니다. 손익계산서·거래통합·통장내역 시트가 있는지, 엑셀에서 열어 저장한 파일인지 확인하세요.');
      }

      const period = UD.parseFinance.resolvePeriod(file.name, data.period, data.transactions);
      const replaced = !!(await UD.store.get('finance', period.monthId));
      await UD.store.save('finance', period.monthId, file.name, buffer);
      await refreshSaved('finance');
      $('#financeMonthDropdown').value = period.monthId;
      setDropzoneText('finance', file.name, `${period.weekLabel} 자료로 저장했습니다`);
      toast(replaced ? `${period.label} 자료를 새 파일로 바꿨습니다.` : `${period.label} 자료를 저장했습니다.`, 'success');
    } catch (e) {
      console.error('업로드 실패:', e);
      showError('finance', e.message || '업로드하지 못했습니다. 잠시 후 다시 시도하세요.');
    } finally {
      setBusy('finance', false);
    }
  }

  /** 보관된 모든 달의 자료를 읽어 월 순서로 정리한다 */
  async function loadFinanceMonths() {
    const files = await UD.store.list('finance');   // 최근 저장 순
    const months = [];
    for (const file of files) {
      const key = `${file.id}|${file.savedAt}`;
      if (!parsedFinance.has(key)) {
        try {
          const bytes = UD.store.fileBytes(file);
          if (!bytes) continue;
          const D = UD.parseFinance.extractFinanceData(XLSX.read(bytes, { type: 'array' }));
          parsedFinance.set(key, { ...UD.parseFinance.resolvePeriod(file.fileName, D.period, D.transactions), D, fileId: file.id });
        } catch (e) {
          console.warn('재무 파일 읽기 실패:', file.fileName, e);
          continue;
        }
      }
      const parsed = parsedFinance.get(key);
      if (!months.some(m => m.monthKey === parsed.monthKey)) months.push(parsed);   // 같은 달이 둘이면 최근 저장본
    }
    months.sort((a, b) => a.monthKey - b.monthKey);
    return months;
  }

  async function openFinanceReport(kind) {
    setBusy('finance', true);
    showError('finance', '');
    try {
      const months = await loadFinanceMonths();
      if (!months.length) return showError('finance', '읽을 수 있는 재무 자료가 없습니다. 파일을 업로드해 주세요.');
      UD.state.finance.months = months;
      const selectedId = $('#financeMonthDropdown').value;
      let idx = months.findIndex(m => m.fileId === selectedId);
      if (idx < 0) idx = months.length - 1;
      if (kind === 'weekly') UD.views.finance.renderWeekly(idx);
      else UD.views.finance.renderMonthly(idx);
    } catch (e) {
      console.error('보고서 열기 실패:', e);
      showError('finance', '자료를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도하세요.');
    } finally {
      setBusy('finance', false);
    }
  }

  // ════════════════════════════════════════════════════════════
  // PNG 저장
  // ════════════════════════════════════════════════════════════

  const HTML2CANVAS = {
    src: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
    integrity: 'sha384-ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H',
  };
  let html2canvasLoading = null;

  /** 화면 캡처 라이브러리는 처음 저장할 때만 내려받는다 */
  function loadHtml2canvas() {
    if (root.html2canvas) return Promise.resolve();
    if (!html2canvasLoading) {
      html2canvasLoading = new Promise((resolve, reject) => {
        const s = Object.assign(document.createElement('script'), { src: HTML2CANVAS.src, integrity: HTML2CANVAS.integrity, crossOrigin: 'anonymous' });
        s.onload = resolve;
        s.onerror = () => { html2canvasLoading = null; reject(new Error('캡처 도구를 내려받지 못했습니다')); };
        document.head.appendChild(s);
      });
    }
    return html2canvasLoading;
  }

  async function exportPng(element, name, button) {
    const original = button ? button.innerHTML : '';
    if (button) { button.disabled = true; button.textContent = '저장 중…'; }
    try {
      await loadHtml2canvas();
      const canvas = await root.html2canvas(element, {
        backgroundColor: getComputedStyle(document.body).backgroundColor,
        scale: 2, logging: false, useCORS: true,
        ignoreElements: el => el.classList && el.classList.contains('no-print'),
      });
      const link = Object.assign(document.createElement('a'), {
        download: `${String(name).replace(/[\\/:*?"<>|\s]+/g, '_')}_${U.dateStamp().replace(/\./g, '')}.png`,
        href: canvas.toDataURL('image/png'),
      });
      link.click();
    } catch (e) {
      console.error('PNG 저장 실패:', e);
      toast('이미지로 저장하지 못했습니다. 잠시 후 다시 시도하세요.', 'error');
    } finally {
      if (button) { button.disabled = false; button.innerHTML = original; }
    }
  }

  // ════════════════════════════════════════════════════════════
  // 시작
  // ════════════════════════════════════════════════════════════

  function init() {
    applyTheme(initialTheme());

    firebase.initializeApp(UD.config.firebase);
    auth = firebase.auth();
    UD.store.init(firebase.firestore());
    auth.onAuthStateChanged(onAuthChanged);

    $('#loginForm').addEventListener('submit', handleLogin);

    // 화면 이동·공통 동작: data-nav 속성을 가진 요소
    document.addEventListener('click', e => {
      const nav = e.target.closest('[data-nav]');
      if (nav && NAV[nav.dataset.nav]) { NAV[nav.dataset.nav](); return; }
      const action = e.target.closest('.si-actions [data-action]');
      if (action) {
        const box = action.closest('.si-actions');
        onSavedAction(box.dataset.type, box.dataset.id, action.dataset.action, action);
      }
    });

    wireDropzone('profit', handleProfitFile);
    wireDropzone('finance', handleFinanceFile);
    $('#profitGenerateBtn').addEventListener('click', () => {
      try { generateProfitDashboard(); }
      catch (e) { console.error(e); showError('profit', '대시보드를 만들지 못했습니다. 파일 형식을 확인하세요.'); }
    });
    $('#finWeeklyBtn').addEventListener('click', () => openFinanceReport('weekly'));
    $('#finMonthlyBtn').addEventListener('click', () => openFinanceReport('monthly'));
  }

  UD.app = { showScreen, exportPng, goHub, showUpload };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
