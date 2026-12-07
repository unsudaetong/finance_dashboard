/**
 * 업로드 파일 보관 (Firebase Firestore).
 *
 * 문서 구조: { id, fileName, fileData(base64), sizeBytes, savedAt(ISO), uploadedBy(이메일), uploadedUid }
 *  (uploadedBy·uploadedUid 는 v2.1부터 기록. 이전 문서에는 없다. 구조를 바꾸면 firestore.rules 의 검증도 함께 고친다)
 *  - 재무관리 : 문서 ID = finance_YYYY-MM  → 같은 달을 다시 올리면 덮어쓴다
 *  - 수익률   : 문서 ID = profit_<파일명>  → 같은 이름의 파일을 다시 올리면 덮어쓴다
 *
 * Firestore 웹 SDK는 문서의 일부 필드만 받아올 수 없어 목록 조회에도 파일 본문이 함께 내려온다.
 * 그래서 컬렉션을 한 번 읽으면 메모리에 두고, 저장·삭제한 내용은 메모리의 목록에 바로 반영한다
 * (서버를 다시 읽지 않는다). 다른 사람이 올린 파일은 업로드 화면에 들어올 때 invalidate() 로 새로 읽는다.
 */
(function (root) {
  'use strict';

  const UD = (root.UD = root.UD || {});

  let db = null;
  /** 모듈(type)별 문서 목록 캐시. null 이면 아직 읽지 않았거나 무효화된 상태 */
  const cache = { profit: null, finance: null };

  function init(firestore) { db = firestore; }

  const collection = type => db.collection(UD.config.collections[type]);

  // ── base64 ────────────────────────────────────────────────────

  function bytesToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;   // 한 번에 너무 많은 인자를 넘기면 스택이 넘친다
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  // ── 조회 ──────────────────────────────────────────────────────

  /** 모듈의 저장 파일 목록 (최근 저장 순). 캐시가 있으면 서버를 다시 읽지 않는다. */
  async function list(type) {
    if (!cache[type]) {
      const snap = await collection(type).orderBy('savedAt', 'desc').get();
      cache[type] = snap.docs.map(d => d.data());
    }
    return cache[type];
  }

  async function get(type, id) {
    return (await list(type)).find(f => f.id === id) || null;
  }

  /** 문서의 파일 본문. 이전 방식(Storage)으로 저장되어 본문이 없는 문서는 null */
  function fileBytes(file) {
    return file && file.fileData ? base64ToBytes(file.fileData) : null;
  }

  function invalidate(type) { cache[type] = null; }

  // ── 변경 ──────────────────────────────────────────────────────

  /** Firestore 문서 ID로 쓸 수 없는 글자를 정리한다 */
  function safeId(text) {
    return String(text).replace(/[\/\\.#$\[\]\s]+/g, '_').slice(0, 120);
  }

  /** 저장 한도를 넘으면 안내 문장, 아니면 빈 문자열 */
  function sizeError(byteLength) {
    const limit = UD.config.maxUploadBytes;
    if (byteLength <= limit) return '';
    const kb = n => Math.round(n / 1024).toLocaleString('ko-KR');
    return `파일이 너무 큽니다 (${kb(byteLength)}KB). ${kb(limit)}KB 이하만 저장할 수 있습니다. 사용하지 않는 시트를 지우고 다시 올려 주세요.`;
  }

  /**
   * 파일을 저장한다. 같은 ID가 있으면 덮어쓴다.
   * @param {{uploadedBy?:string, uploadedUid?:string}} [who] 올린 사람
   * @throws {Error} 파일이 한도를 넘으면 사용자에게 보여줄 메시지와 함께 던진다
   */
  async function save(type, id, fileName, buffer, who = {}) {
    const tooBig = sizeError(buffer.byteLength);
    if (tooBig) throw UD.utils.userError(tooBig);
    const doc = {
      id,
      fileName: String(fileName).slice(0, 200),
      fileData: bytesToBase64(buffer),
      sizeBytes: buffer.byteLength,
      savedAt: new Date().toISOString(),
      uploadedBy: who.uploadedBy || '',
      uploadedUid: who.uploadedUid || '',
    };
    await collection(type).doc(id).set(doc);
    if (cache[type]) cache[type] = [doc, ...cache[type].filter(f => f.id !== id)];   // 최근 저장 순 유지
  }

  async function remove(type, id) {
    await collection(type).doc(id).delete();
    if (cache[type]) cache[type] = cache[type].filter(f => f.id !== id);
  }

  UD.store = { init, list, get, fileBytes, save, remove, invalidate, safeId, sizeError, bytesToBase64, base64ToBytes };
})(typeof window !== 'undefined' ? window : globalThis);
