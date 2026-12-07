/**
 * 보안 설정이 실수로 풀리지 않았는지 확인한다. 실행: npm test
 *
 *  - index.html: 보안 정책(CSP)이 있고, HTML 안에 직접 적은 스크립트·외부 스크립트가 없다
 *  - assets/vendor: 라이브러리 파일이 VERSIONS.json 에 적힌 해시와 같다 (몰래 바뀌지 않았다)
 *  - firestore.rules: 허가 명단 없이 열려 있는 규칙이 없고, 크기 한도가 앱 설정과 같다
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const html = read('index.html');

test('보안 정책(CSP): 스크립트는 저장소 안의 파일만 허용한다', () => {
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/);
  assert.ok(meta, 'CSP meta 태그가 있어야 한다');
  const policy = Object.fromEntries(meta[1].split(';').map(d => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
  assert.deepEqual(policy['default-src'], ["'none'"]);
  assert.deepEqual(policy['script-src'], ["'self'"], "script-src 에 'unsafe-inline'·'unsafe-eval'·외부 주소를 넣지 않는다");
  assert.deepEqual(policy['object-src'], ["'none'"]);
  assert.deepEqual(policy['base-uri'], ["'none'"]);
  assert.ok(policy['connect-src'].every(src => /^https:\/\/[a-z.]+\.googleapis\.com$/.test(src)), 'connect-src 는 Firebase 주소만');
});

test('index.html: HTML 안에 직접 적은 스크립트·이벤트 속성·외부 스크립트가 없다', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 5);
  for (const [, attrs, body] of scripts) {
    const src = (attrs.match(/src="([^"]+)"/) || [])[1];
    assert.ok(src, '모든 <script> 는 src 로 파일을 불러와야 한다');
    assert.ok(!/^(https?:)?\/\//.test(src), `외부 스크립트 금지: ${src}`);
    assert.equal(body.trim(), '');
    assert.ok(fs.existsSync(path.join(ROOT, src.split('?')[0])), `파일 없음: ${src}`);
  }
  assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html), 'onclick 같은 이벤트 속성을 쓰지 않는다 (CSP 가 막는다)');
  assert.ok(!/javascript:/i.test(html));
});

test('앱 코드: 문자열을 코드로 실행하는 함수를 쓰지 않는다', () => {
  for (const file of fs.readdirSync(path.join(ROOT, 'assets/js'))) {
    const code = read(`assets/js/${file}`);
    assert.ok(!/\beval\s*\(|new Function\s*\(|document\.write\s*\(/.test(code), file);
  }
});

test('외부 라이브러리: 파일이 VERSIONS.json 의 해시와 같다', () => {
  const { files } = JSON.parse(read('assets/vendor/VERSIONS.json'));
  const onDisk = fs.readdirSync(path.join(ROOT, 'assets/vendor')).filter(f => f.endsWith('.js')).sort();
  assert.deepEqual(onDisk, Object.keys(files).sort(), '목록에 없는 파일이 있거나, 목록의 파일이 없다');
  for (const [file, info] of Object.entries(files)) {
    const bytes = fs.readFileSync(path.join(ROOT, 'assets/vendor', file));
    assert.equal(crypto.createHash('sha384').update(bytes).digest('base64'), info.sha384, `${file} 내용이 바뀌었다`);
    assert.equal(bytes.length, info.bytes);
  }
});

test('Firestore 규칙: 허가 명단 없이 열린 경로가 없고, 크기 한도가 앱 설정과 같다', () => {
  const rules = read('firestore.rules').replace(/\/\/.*$/gm, '');
  const allows = [...rules.matchAll(/allow\s+([a-z, ]+):\s*if\s+([^;]+);/g)].map(m => ({ ops: m[1], cond: m[2].trim() }));
  assert.ok(allows.length >= 6);
  for (const { ops, cond } of allows) {
    assert.ok(cond === 'false' || /isAllowed\(\)/.test(cond) || /request\.auth\.uid == uid/.test(cond), `'${ops}' 규칙이 허가 명단을 확인하지 않는다: ${cond}`);
  }
  require('../assets/js/config.js');
  const limit = Number((rules.match(/sizeBytes <= (\d+)/) || [])[1]);
  assert.equal(limit, globalThis.UD.config.maxUploadBytes, 'firestore.rules 의 크기 한도와 config.js 의 maxUploadBytes 가 같아야 한다');
  const base64Limit = Number((rules.match(/fileData\.size\(\) <= (\d+)/) || [])[1]);
  assert.ok(base64Limit >= Math.ceil(limit / 3) * 4, 'fileData 길이 한도가 최대 파일의 base64 길이보다 작다');
});
