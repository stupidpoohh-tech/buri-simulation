// /todo 페이지 암호화 도구. 키는 저장소에 두지 않고 환경변수 TODO_KEY(팀 링크의 # 뒤 값)로 받습니다.
//   TODO_KEY=… node scripts/todo-page.mjs open <평문 저장 경로>   # todo.html → 평문 HTML (저장소 밖 경로 권장)
//   TODO_KEY=… node scripts/todo-page.mjs seal <평문 HTML 경로>   # 평문 HTML → todo.html 갱신
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { webcrypto as crypto } from 'node:crypto';

const [cmd, file] = process.argv.slice(2);
const code = (process.env.TODO_KEY || '').trim().split('#').pop();
if (!code || !['open', 'seal'].includes(cmd) || !file) {
  console.error('사용법: TODO_KEY=<팀 키> node scripts/todo-page.mjs open|seal <파일>');
  process.exit(1);
}
const page = new URL('../todo.html', import.meta.url);
const wrapper = readFileSync(page, 'utf8');
const key = await crypto.subtle.importKey('raw', Buffer.from(code, 'base64url'), 'AES-GCM', false, ['encrypt', 'decrypt']);

if (cmd === 'open') {
  const buf = Buffer.from(wrapper.match(/const payload='([^']+)'/)[1], 'base64');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, key, buf.subarray(12));
  writeFileSync(file, gunzipSync(Buffer.from(plain)));
} else {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, gzipSync(readFileSync(file), { level: 9 }));
  const payload = Buffer.concat([iv, Buffer.from(ct)]).toString('base64');
  writeFileSync(page, wrapper.replace(/const payload='[^']+'/, `const payload='${payload}'`));
}
console.log(cmd === 'open' ? `평문 저장: ${file}` : 'todo.html 갱신 완료');
