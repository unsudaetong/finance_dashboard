/**
 * Firestore 보안 규칙(firestore.rules) 검사. 로컬 에뮬레이터에서 돌며 실제 데이터에는 접근하지 않는다.
 * 규칙을 고쳤으면 배포 전에 반드시 돌려 본다. (Java 11 이상 필요, npm test 에는 포함되지 않는다)
 *
 * 실행:  npm i --no-save firebase-tools @firebase/rules-unit-testing firebase   (최초 1회)
 *        npm run test:rules
 */
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, getDocs, collection, query, orderBy } from 'firebase/firestore';
import fs from 'node:fs';

const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const env = await initializeTestEnvironment({ projectId: 'demo-ud', firestore: { rules, host: '127.0.0.1', port: 8787 } });
await env.withSecurityRulesDisabled(async ctx => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'allowedUsers/alice'), { note: '재무팀' });
  await setDoc(doc(db, 'financeFiles/finance_2026-06'), { id: 'finance_2026-06', fileName: '26년6월.xlsx', fileData: 'AAAA', sizeBytes: 3, savedAt: '2026-06-30T00:00:00.000Z' });   // v2.0 이전 형식(올린 사람 없음)
  await setDoc(doc(db, 'profitFiles/profit_1700000000000'), { id: 'profit_1700000000000', fileName: 'old.xlsx', fileData: 'AAAA', sizeBytes: 3, savedAt: '2025-01-01T00:00:00.000Z' });
});
const alice = env.authenticatedContext('alice', { email: 'alice@example.com' }).firestore();   // 명단에 있는 사용자
const mallory = env.authenticatedContext('mallory', { email: 'mallory@example.com' }).firestore(); // 임의 가입자
const anon = env.unauthenticatedContext().firestore();
const file = (id, over = {}) => ({ id, fileName: 'a.xlsx', fileData: 'A'.repeat(1000), sizeBytes: 750, savedAt: new Date().toISOString(), uploadedBy: 'alice@example.com', uploadedUid: 'alice', ...over });
let pass = 0, fail = 0;
const t = async (name, p) => { try { await p; pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '→', String(e.message).slice(0, 160)); } };

console.log('[명단에 있는 사용자]');
await t('목록 조회 (앱과 같은 쿼리)', assertSucceeds(getDocs(query(collection(alice, 'financeFiles'), orderBy('savedAt', 'desc')))));
await t('수익률 목록 조회', assertSucceeds(getDocs(query(collection(alice, 'profitFiles'), orderBy('savedAt', 'desc')))));
await t('재무 파일 저장', assertSucceeds(setDoc(doc(alice, 'financeFiles/finance_2026-07'), file('finance_2026-07'))));
await t('같은 달 덮어쓰기', assertSucceeds(setDoc(doc(alice, 'financeFiles/finance_2026-06'), file('finance_2026-06'))));
await t('수익률 파일 저장 (한글 파일명 ID)', assertSucceeds(setDoc(doc(alice, 'profitFiles/profit_26년_운송료_지출_xlsx'), file('profit_26년_운송료_지출_xlsx'))));
await t('한도 크기(760KB) 파일 저장', assertSucceeds(setDoc(doc(alice, 'financeFiles/finance_2026-08'), file('finance_2026-08', { fileData: 'A'.repeat(1037656), sizeBytes: 778240 }))));
await t('v2.0 형식(올린 사람 필드 없음) 저장', assertSucceeds(setDoc(doc(alice, 'financeFiles/finance_2026-09'), { id: 'finance_2026-09', fileName: 'a.xlsx', fileData: 'AAAA', sizeBytes: 3, savedAt: new Date().toISOString() })));
await t('삭제', assertSucceeds(deleteDoc(doc(alice, 'profitFiles/profit_1700000000000'))));
await t('본인 명단 확인', assertSucceeds(getDoc(doc(alice, 'allowedUsers/alice'))));
await t('✗ 문서 ID 형식 위반', assertFails(setDoc(doc(alice, 'financeFiles/anything'), file('anything'))));
await t('✗ id 필드와 문서 ID 불일치', assertFails(setDoc(doc(alice, 'financeFiles/finance_2026-10'), file('finance_2026-11'))));
await t('✗ 올린 사람 속이기', assertFails(setDoc(doc(alice, 'financeFiles/finance_2026-10'), file('finance_2026-10', { uploadedUid: 'bob' }))));
await t('✗ 허용되지 않은 필드 추가', assertFails(setDoc(doc(alice, 'financeFiles/finance_2026-10'), file('finance_2026-10', { extra: 1 }))));
await t('✗ 크기 한도 초과', assertFails(setDoc(doc(alice, 'financeFiles/finance_2026-10'), file('finance_2026-10', { sizeBytes: 778241 }))));
await t('✗ 명단 스스로 수정', assertFails(setDoc(doc(alice, 'allowedUsers/bob'), { note: 'x' })));
await t('✗ 명단 전체 조회', assertFails(getDocs(collection(alice, 'allowedUsers'))));
await t('✗ 다른 컬렉션', assertFails(setDoc(doc(alice, 'other/x'), { a: 1 })));
console.log('[가입만 한 사용자 — 명단에 없음]');
await t('✗ 목록 조회', assertFails(getDocs(query(collection(mallory, 'financeFiles'), orderBy('savedAt', 'desc')))));
await t('✗ 문서 읽기', assertFails(getDoc(doc(mallory, 'financeFiles/finance_2026-06'))));
await t('✗ 저장', assertFails(setDoc(doc(mallory, 'financeFiles/finance_2026-07'), file('finance_2026-07', { uploadedUid: 'mallory' }))));
await t('✗ 삭제', assertFails(deleteDoc(doc(mallory, 'financeFiles/finance_2026-06'))));
await t('✗ 명단에 자기 등록', assertFails(setDoc(doc(mallory, 'allowedUsers/mallory'), { note: 'me' })));
console.log('[로그인하지 않은 사용자]');
await t('✗ 목록 조회', assertFails(getDocs(collection(anon, 'financeFiles'))));
await t('✗ 저장', assertFails(setDoc(doc(anon, 'profitFiles/profit_x'), file('profit_x'))));
await env.cleanup();
console.log(fail ? `\n실패 ${fail}건` : `\n규칙 검사 ${pass}건 모두 통과`);
process.exit(fail ? 1 : 0);
