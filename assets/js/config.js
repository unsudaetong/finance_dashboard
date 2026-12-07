/**
 * 설정값 모음. 운영 중 조정이 필요한 값은 이 파일만 고치면 된다.
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});

  UD.config = {
    /**
     * Firebase 웹 설정. apiKey 는 비밀값이 아니다 (웹앱은 누구에게나 보인다).
     * 접근 통제는 Firestore 보안 규칙(firestore.rules)과 Firebase 콘솔 설정이 담당한다 → README '보안' 참고.
     */
    firebase: {
      apiKey: 'AIzaSyDukcWzGy6arw4I1VffY4QygLVzOEz-NHg',
      authDomain: 'finance-dashboard-a090d.firebaseapp.com',
      projectId: 'finance-dashboard-a090d',
      storageBucket: 'finance-dashboard-a090d.firebasestorage.app',
      messagingSenderId: '27140461247',
      appId: '1:27140461247:web:39a7a8e82affb717576c0a',
    },

    /** Firestore 컬렉션 이름 (모듈별 업로드 파일 보관) */
    collections: { profit: 'profitFiles', finance: 'financeFiles' },

    /**
     * 업로드 가능한 최대 파일 크기.
     * 파일을 base64로 Firestore 문서에 넣는데, 문서 한도가 1MiB라 원본 기준 약 760KB가 상한이다.
     */
    maxUploadBytes: 760 * 1024,

    /** 이보다 큰 파일은 읽지도 않는다 (브라우저가 멈추는 것을 막는다) */
    maxParseBytes: 20 * 1024 * 1024,

    /** 재무 파일을 한 번에 올릴 수 있는 개수 */
    maxBatchFiles: 12,

    /** 로그인 유지 */
    session: {
      /** false: 탭(브라우저)을 닫으면 로그아웃된다. true: 닫았다 열어도 로그인 유지 (개인 PC 전용일 때만) */
      remember: false,
      /** 이 시간(분) 동안 조작이 없으면 자동 로그아웃. 0 이면 끈다 */
      idleMinutes: 30,
    },

    /** 거래내역 표에 한 번에 그리는 최대 행 수 */
    txPageSize: 500,

    /** 여러 계열을 한 차트에 그릴 때의 상한 (범례 색 8개 한도) */
    maxSeries: 8,

    /**
     * 재무비율 판정 기준. 엑셀 '경영분석' 시트의 판단기준을 따른다.
     * higherIsBetter=true 이면 good 이상 양호 / warn 이상 주의 / 그 미만 위험.
     * false 이면 good 이하 양호 / warn 이하 주의 / 초과 위험.
     */
    ratioRules: {
      opRate:    { label: '영업이익률', formula: '영업이익 ÷ 매출액',   higherIsBetter: true,  good: 2,  warn: 0,  basis: '2% 이상 양호' },
      netRate:   { label: '경상이익률', formula: '경상이익 ÷ 매출액',   higherIsBetter: true,  good: 2,  warn: 0,  basis: '2% 이상 양호' },
      grossRate: { label: '총이익률',   formula: '매출총이익 ÷ 매출액', higherIsBetter: true,  good: 5,  warn: 3,  basis: '5% 이상 양호' },
      cogsRate:  { label: '원가율',     formula: '매출원가 ÷ 매출액',   higherIsBetter: false, good: 95, warn: 97, basis: '물류업 95% 이하 양호' },
      sgaRate:   { label: '판관비율',   formula: '판관비 ÷ 매출액',     higherIsBetter: false, good: 3,  warn: 5,  basis: '3% 이하 양호' },
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
