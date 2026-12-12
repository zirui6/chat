/**
 * 静态检查：chat.html 的 id 与 phone.js 引用的 id 是否一一对得上
 *   node chat/phone/tests/id-check.mjs
 *
 * 检查两件事：
 *   1) phone.js 里通过 $('#xxx') / $("#xxx") / getElementById('xxx') 引用的 id，
 *      必须在 chat.html 里存在（否则手机上就是空引用）；
 *   2) chat.html 里没有被 phone.js 引用的 id 只做提示（不算失败）。
 *
 * 例外：少数元素是运行时才创建的（调试面板、表情面板），HTML 里本来就没有，
 *       列在 RUNTIME_IDS 里白名单放行。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const phoneDir = path.join(here, '..');

const html = fs.readFileSync(path.join(phoneDir, 'chat.html'), 'utf8');
const js = fs.readFileSync(path.join(phoneDir, 'phone.js'), 'utf8');

/** 运行时动态创建、HTML 里不存在的 id */
const RUNTIME_IDS = ['debugBox', 'emojiPanel'];

const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

const refs = new Map(); // id -> 出现次数
const patterns = [
  /\$\('#([A-Za-z0-9_-]+)'\)/g,
  /\$\("#([A-Za-z0-9_-]+)"\)/g,
  /getElementById\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g,
];
for (const re of patterns) {
  let m;
  while ((m = re.exec(js))) refs.set(m[1], (refs.get(m[1]) || 0) + 1);
}

const missing = [...refs.keys()].filter((id) => !htmlIds.has(id) && !RUNTIME_IDS.includes(id));
const unused = [...htmlIds].filter((id) => !refs.has(id) && !RUNTIME_IDS.includes(id));

console.log('chat.html id 数:', htmlIds.size, '| phone.js 引用 id 数:', refs.size);
console.log('运行时创建（白名单）:', RUNTIME_IDS.join(', '));
console.log('HTML 里缺失的引用:', missing.length ? missing.join(', ') : '(none)');
console.log('HTML 中未被引用（仅提示）:', unused.length ? unused.join(', ') : '(none)');

if (missing.length) {
  console.log('\n✗ 有 ' + missing.length + ' 个 id 在 chat.html 中找不到');
  process.exit(1);
}
console.log('\n✓ 所有 phone.js 引用的 id 都能在 chat.html 里找到');
