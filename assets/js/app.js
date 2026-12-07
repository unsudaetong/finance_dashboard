/**
 * 앱 본체: 로그인·자동 로그아웃, 화면 전환(주소 연동), 테마, 파일 업로드·보관 목록, PNG 저장.
 *
 * 화면 구성 (index.html 의 .screen)            주소(#)
 *   hubScreen                                  #hub
 *   profitUpload  → profitDashboard            #profit → #profit/dashboard
 *   financeUpload → finWeeklyDashboard         #finance → #finance/weekly
 *                 → finMonthlyDashboard                 → #finance/monthly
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

  /** 지금 로그인한 사람 (저장 기록에 남긴다) */
  const uploader = () => {
    const user = auth && auth.currentUser;
    return user ? { uploadedBy: user.email || '', uploadedUid: user.uid || '' } : {};
  };

  /** 오류를 사용자에게 보여줄 문장으로 바꾼다. 서버가 준 영문 메시지는 그대로 노출하지 않는다 */
  function describeError(e, fallback) {
    const code = e && e.code;
    if (code === 'permission-denied') return '이 계정에는 자료를 보거나 저장할 권한이 없습니다. 관리자에게 사용 권한 등록을 요청하세요.';
    if (code === 'unavailable' || code === 'deadline-exceeded') return '서버에 연결할 수 없습니다. 네트워크 상태를 확인한 뒤 다시 시도하세요.';
    if (code === 'resource-exhausted') return '오늘 사용할 수 있는 저장소 한도를 넘었습니다. 내일 다시 시도하거나 관리자에게 알려 주세요.';
    if (code === 'unauthenticated') return '로그인이 만료되었습니다. 다시 로그인해 주세요.';
    return (e && e.userFacing && e.message) || fallback;
  }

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

  // 이메일이 틀렸는지 비밀번호가 틀렸는지 구분해 알려주지 않는다 (등록된 이메일을 알아내는 데 악용되지 않도록)
  const BAD_LOGIN = '이메일 또는 비밀번호가 올바르지 않습니다.';
  const LOGIN_ERRORS = {
    'auth/user-not-found': BAD_LOGIN,
    'auth/wrong-password': BAD_LOGIN,
    'auth/invalid-email': BAD_LOGIN,
    'auth/invalid-credential': BAD_LOGIN,
    'auth/user-disabled': BAD_LOGIN,
    'auth/too-many-requests': '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.',
    'auth/network-request-failed': '네트워크에 연결할 수 없습니다. 연결 상태를 확인하세요.',
  };

  /** 로그아웃된 까닭. 로그인 화면에 한 번 보여주고 지운다 */
  let logoutNotice = '';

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
      startIdleWatch();
      route();   // 주소에 적힌 화면으로 (없으면 처음 화면)
    } else {
      stopIdleWatch();
      // 로그아웃하면 화면에 남은 데이터를 지운다
      UD.charts.destroyAll();
      $$('.screen').forEach(s => s.classList.remove('active'));
      UD.state.profit = { workbook: null, months: [], idx: 0 };
      UD.state.finance = { months: [], idx: 0 };
      UD.state.rerender = null;
      UD.store.invalidate('profit');
      UD.store.invalidate('finance');
      parsedFinance.clear();
      $$('.dashboard').forEach(d => { d.innerHTML = ''; });
      $('#loginForm').reset();
      $('#loginError').textContent = logoutNotice;
      logoutNotice = '';
    }
  }

  // ════════════════════════════════════════════════════════════
  // 자동 로그아웃 (config.session.idleMinutes 동안 조작이 없을 때)
  // ════════════════════════════════════════════════════════════

  let lastActivity = Date.now();
  let idleTimer = null;
  let idleWarned = false;

  function checkIdle() {
    const limit = UD.config.session.idleMinutes * 60000;
    if (!limit || !auth.currentUser) return;
    const idle = Date.now() - lastActivity;
    if (idle >= limit) {
      logoutNotice = `${UD.config.session.idleMinutes}분 동안 사용하지 않아 자동으로 로그아웃했습니다.`;
      auth.signOut();
    } else if (idle >= limit - 60000 && !idleWarned) {
      idleWarned = true;
      toast('곧 자동으로 로그아웃됩니다. 계속 쓰려면 화면을 한 번 눌러 주세요.', 'info', 10000);
    }
  }

  function startIdleWatch() {
    stopIdleWatch();
    lastActivity = Date.now();
    idleWarned = false;
    if (UD.config.session.idleMinutes > 0) idleTimer = setInterval(checkIdle, 15000);
  }

  function stopIdleWatch() {
    clearInterval(idleTimer);
    idleTimer = null;
  }

  function wireIdleWatch() {
    const touch = () => { lastActivity = Date.now(); idleWarned = false; };
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(type => document.addEventListener(type, touch, { passive: true, capture: true }));
    // 노트북을 덮었다 열거나 다른 탭에 있다 돌아오면 타이머가 밀려 있으므로 바로 확인한다
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });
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
    syncAddress(id);
  }

  // ── 주소(#) 연동: 브라우저 뒤로 가기와 새로고침이 화면 이동으로 동작하게 한다 ──

  const ROUTES = {
    hubScreen: 'hub',
    profitUpload: 'profit',
    profitDashboard: 'profit/dashboard',
    financeUpload: 'finance',
    finWeeklyDashboard: 'finance/weekly',
    finMonthlyDashboard: 'finance/monthly',
  };
  /** 주소를 따라 이동하는 중이면 true. 이때는 방문 기록을 새로 쌓지 않고 현재 항목을 고친다 */
  let routing = false;

  const activeScreen = () => { const s = $('.screen.active'); return s ? s.id : null; };

  function syncAddress(screenId) {
    const hash = '#' + ROUTES[screenId];
    if (root.location.hash === hash) return;
    if (routing) root.history.replaceState(null, '', hash);
    else root.location.hash = hash;
  }

  /** 주소에 적힌 화면을 연다. 그 화면에 필요한 자료가 없으면 한 단계 앞 화면으로 보낸다 */
  function route() {
    if (!auth || !auth.currentUser) return;
    const path = root.location.hash.replace(/^#\/?/, '');
    const target = Object.keys(ROUTES).find(id => ROUTES[id] === path) || 'hubScreen';
    if (target === activeScreen()) return;
    routing = true;
    try {
      if (target === 'profitUpload') showUpload('profit');
      else if (target === 'financeUpload') showUpload('finance');
      else if (target === 'profitDashboard') {
        if (UD.state.profit.months.length) UD.views.profit.render(UD.state.profit.idx);
        else showUpload('profit');   // 새로고침하면 올린 파일이 메모리에 없다
      } else if (target === 'finWeeklyDashboard' || target === 'finMonthlyDashboard') {
        const kind = target === 'finWeeklyDashboard' ? 'weekly' : 'monthly';
        if (UD.state.finance.months.length) UD.views.finance[kind === 'weekly' ? 'renderWeekly' : 'renderMonthly'](UD.state.finance.idx);
        else { showUpload('finance'); openFinanceReport(kind); }
      } else goHub();
    } finally {
      routing = false;
    }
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
      listEl.innerHTML = `<div class="saved-empty">${esc(describeError(e, '보관 파일을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.'))}</div>`;
      return;
    }
    listEl.innerHTML = files.length
      ? files.map(f => `
        <div class="saved-item">
          ${U.icon('file', 'si-icon')}
          <div class="si-info">
            <div class="si-name" title="${esc(f.fileName)}">${esc(f.fileName)}</div>
            <div class="si-meta">${esc(U.dateTimeStamp(f.savedAt))} 저장 · ${Math.round((f.sizeBytes || 0) / 1024).toLocaleString('ko-KR')}KB${f.uploadedBy ? ` · ${esc(f.uploadedBy)}` : ''}</div>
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
        toast(describeError(e, '삭제하지 못했습니다. 잠시 후 다시 시도하세요.'), 'error');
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
        openProfitWorkbook(readWorkbook(bytes), file.fileName, '보관된 파일을 불러왔습니다');
      } catch (e) {
        console.error('파일 열기 실패:', e);
        toast(describeError(e, '파일을 열지 못했습니다.'), 'error');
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

  const kb = n => Math.round(n / 1024).toLocaleString('ko-KR');

  /**
   * 파일을 읽기 전에 겉모습을 검사한다. 문제가 있으면 안내 문장, 없으면 빈 문자열.
   * 확장자만 믿지 않고 파일 첫머리(형식 표식)도 본다.
   */
  async function validateFile(file, type) {
    if (!/\.xlsx?$/i.test(file.name)) return '엑셀 파일(.xlsx, .xls)만 올릴 수 있습니다.';
    if (!file.size) return '내용이 없는 파일입니다.';
    if (file.size > UD.config.maxParseBytes) return `파일이 너무 큽니다 (${kb(file.size)}KB). ${kb(UD.config.maxParseBytes)}KB 이하만 읽을 수 있습니다.`;
    // 재무 파일은 저장이 되어야 보고서를 볼 수 있으므로 저장 한도도 미리 확인한다
    if (type === 'finance' && UD.store.sizeError(file.size)) return UD.store.sizeError(file.size);
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const startsWith = bytes => bytes.every((b, i) => head[i] === b);
    const isXlsx = startsWith([0x50, 0x4b, 0x03, 0x04]);   // zip (xlsx)
    const isXls = startsWith([0xd0, 0xcf, 0x11, 0xe0]);    // OLE (xls, 암호 걸린 xlsx)
    return isXlsx || isXls ? '' : '엑셀 형식이 아닙니다. 확장자만 바꾼 파일은 읽을 수 없습니다.';
  }

  /** 엑셀을 읽는다. 읽지 못하면 사용자에게 보여줄 오류를 던진다 */
  function readWorkbook(bytes) {
    try {
      return XLSX.read(bytes, { type: 'array' });
    } catch (e) {
      console.error('엑셀 읽기 실패:', e);
      throw U.userError(/password|encrypt/i.test(String(e && e.message))
        ? '암호가 걸린 파일은 읽을 수 없습니다. 엑셀에서 암호를 해제한 뒤 다시 올려 주세요.'
        : '파일을 읽을 수 없습니다. 엑셀 파일이 손상되지 않았는지 확인하세요.');
    }
  }

  /**
   * 드롭존에 클릭·드래그·키보드 업로드를 연결한다.
   * @param {(files:File[], rejected:string[])=>void} onFiles 검사를 통과한 파일과, 거부된 파일의 안내 문장
   * @param {boolean} [multiple] 여러 파일을 한 번에 받는다
   */
  function wireDropzone(type, onFiles, multiple = false) {
    const dz = $(`#${type}Dropzone`);
    const input = $(`#${type}FileInput`);
    const pick = async fileList => {
      const files = Array.from(fileList || []).slice(0, multiple ? UD.config.maxBatchFiles : 1);
      if (!files.length) return;
      showError(type, '');
      const accepted = [];
      const rejected = [];
      for (const file of files) {
        const reason = await validateFile(file, type);
        if (reason) rejected.push(files.length > 1 ? `${file.name}: ${reason}` : reason);
        else accepted.push(file);
      }
      if (accepted.length) onFiles(accepted, rejected);
      else showError(type, rejected.join('\n'));
    };
    dz.addEventListener('click', () => input.click());
    dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); pick(e.dataTransfer.files); });
    input.addEventListener('change', () => { pick(Array.from(input.files)); input.value = ''; });   // 같은 파일을 다시 고를 수 있게 비운다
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

  async function handleProfitFiles([file]) {
    setBusy('profit', true);
    try {
      const buffer = await file.arrayBuffer();
      let workbook;
      try { workbook = readWorkbook(buffer); }
      catch (e) { return showError('profit', e.message); }
      openProfitWorkbook(workbook, file.name, '파일을 읽었습니다');
      try {
        await UD.store.save('profit', 'profit_' + UD.store.safeId(file.name), file.name, buffer, uploader());
        toast('파일을 저장했습니다.', 'success');
        refreshSaved('profit');
      } catch (e) {
        console.error('저장 실패:', e);
        showError('profit', `클라우드에 저장하지 못했습니다. 대시보드는 지금 바로 볼 수 있습니다. (${describeError(e, '잠시 후 다시 시도하세요.')})`);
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

  /**
   * 재무 파일 하나를 읽어 달별로 저장한다.
   * @returns {{period:object, replaced:boolean}} 판정한 달과, 같은 달 자료를 바꿨는지
   * @throws 읽거나 저장하지 못하면 오류
   */
  async function saveFinanceFile(file) {
    const buffer = await file.arrayBuffer();
    const data = UD.parseFinance.extractFinanceData(readWorkbook(buffer));

    // 내용이 비어 있으면 저장하지 않는다. 같은 달의 정상 파일을 빈 파일로 덮어쓰는 사고를 막는다.
    if (!data.revTotal && !data.transactions.length && !data.accounts.length) {
      throw U.userError('재무 데이터를 찾지 못했습니다. 손익계산서·거래통합·통장내역 시트가 있는지, 엑셀에서 열어 저장한 파일인지 확인하세요.');
    }
    const period = UD.parseFinance.resolvePeriod(file.name, data.period, data.transactions);
    const replaced = !!(await UD.store.get('finance', period.monthId));
    await UD.store.save('finance', period.monthId, file.name, buffer, uploader());
    return { period, replaced };
  }

  /** 재무 파일 여러 개를 차례로 저장하고 결과를 한 번에 알린다 */
  async function handleFinanceFiles(files, rejected = []) {
    setBusy('finance', true);
    const saved = [];
    const failed = [...rejected];
    try {
      for (const file of files) {
        try {
          saved.push({ file, ...(await saveFinanceFile(file)) });
        } catch (e) {
          console.error('업로드 실패:', file.name, e);
          const reason = describeError(e, '업로드하지 못했습니다. 잠시 후 다시 시도하세요.');
          failed.push(files.length + rejected.length > 1 ? `${file.name}: ${reason}` : reason);
        }
      }
      if (saved.length) {
        await refreshSaved('finance');
        const last = saved[saved.length - 1];
        $('#financeMonthDropdown').value = last.period.monthId;
        if (saved.length === 1) {
          setDropzoneText('finance', last.file.name, `${last.period.weekLabel} 자료로 저장했습니다`);
          toast(last.replaced ? `${last.period.label} 자료를 새 파일로 바꿨습니다.` : `${last.period.label} 자료를 저장했습니다.`, 'success');
        } else {
          const labels = [...new Set(saved.map(x => x.period.label))].join(', ');
          setDropzoneText('finance', `파일 ${saved.length}개를 저장했습니다`, labels);
          toast(`파일 ${saved.length}개를 저장했습니다: ${labels}`, 'success', 6000);
        }
      }
      showError('finance', failed.join('\n'));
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
          const D = UD.parseFinance.extractFinanceData(readWorkbook(bytes));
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
      showError('finance', describeError(e, '자료를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도하세요.'));
    } finally {
      setBusy('finance', false);
    }
  }

  // ════════════════════════════════════════════════════════════
  // PNG 저장
  // ════════════════════════════════════════════════════════════

  const HTML2CANVAS_SRC = 'assets/vendor/html2canvas.min.js';
  let html2canvasLoading = null;

  /** 화면 캡처 라이브러리는 처음 저장할 때만 내려받는다 */
  function loadHtml2canvas() {
    if (root.html2canvas) return Promise.resolve();
    if (!html2canvasLoading) {
      html2canvasLoading = new Promise((resolve, reject) => {
        const s = Object.assign(document.createElement('script'), { src: HTML2CANVAS_SRC });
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
    if (root.top !== root.self) return;   // 다른 사이트의 틀(iframe) 안에서는 동작하지 않는다 (theme-init.js 참고)
    applyTheme(initialTheme());

    firebase.initializeApp(UD.config.firebase);
    auth = firebase.auth();
    // 로그인 유지 범위: 기본은 '이 탭을 닫을 때까지'. 공용 PC에 로그인이 남지 않게 한다
    const persistence = firebase.auth.Auth && firebase.auth.Auth.Persistence;
    if (persistence) {
      auth.setPersistence(UD.config.session.remember ? persistence.LOCAL : persistence.SESSION)
        .catch(e => console.warn('로그인 유지 설정 실패:', e));
    }
    UD.store.init(firebase.firestore());
    auth.onAuthStateChanged(onAuthChanged);
    wireIdleWatch();
    root.addEventListener('hashchange', route);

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

    wireDropzone('profit', handleProfitFiles);
    wireDropzone('finance', handleFinanceFiles, true);
    $('#profitGenerateBtn').addEventListener('click', () => {
      try { generateProfitDashboard(); }
      catch (e) { console.error(e); showError('profit', '대시보드를 만들지 못했습니다. 파일 형식을 확인하세요.'); }
    });
    $('#finWeeklyBtn').addEventListener('click', () => openFinanceReport('weekly'));
    $('#finMonthlyBtn').addEventListener('click', () => openFinanceReport('monthly'));
  }

  UD.app = { showScreen, exportPng, goHub, showUpload, checkIdle };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
