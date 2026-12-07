/**
 * 화면이 그려지기 전에 가장 먼저 실행되는 코드. <head> 에서 불러온다.
 * (보안 정책상 HTML 안에 스크립트를 직접 적을 수 없어 별도 파일로 둔다)
 */
(function () {
  'use strict';

  // 다른 사이트가 이 화면을 보이지 않는 틀(iframe)에 넣고 클릭을 유도하는 공격을 막는다.
  // GitHub Pages 는 응답 헤더(X-Frame-Options)를 설정할 수 없어 스크립트로 처리한다.
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try { window.top.location = window.self.location.href; } catch (e) { /* 다른 출처의 틀: 숨긴 채로 둔다 */ }
    return;
  }

  // 저장된 테마를 미리 적용한다 (어두운 테마 사용자의 번쩍임 방지)
  try {
    if (localStorage.getItem('ud-theme') === 'dark') document.documentElement.dataset.theme = 'dark';
  } catch (e) { /* 저장소를 쓸 수 없는 환경 */ }
})();
