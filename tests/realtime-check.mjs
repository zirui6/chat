/**
 * 实时链路静态自检（零构建项目，用断言代替跑不起来的前端）
 *   node tests/realtime-check.mjs
 *
 * 校验 5 条硬性约束是否真的落到了代码里：
 *   1) 通过 CDN UMD 引入，window.supabase.createClient，无 import
 *   2) 先 insert 拿到完整行，再 broadcast new-message
 *   3) 按 id 去重（Set），再走原渲染
 *   4) 频道名 zirui-chat-realtime + broadcast.self=false
 *   5) SUBSCRIBED 时补拉历史
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); }
};

function checkPair(label, jsFile, htmlFile) {
  const js = fs.readFileSync(jsFile, 'utf8');
  const html = fs.readFileSync(htmlFile, 'utf8');
  console.log('\n[' + label + '] ' + path.basename(jsFile));

  // 1. 引入方式
  ok(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2"><\/script>/.test(html),
    'HTML 用 CDN UMD 引入 supabase-js@2');
  ok(html.indexOf('supabase-js@2') < html.indexOf(path.basename(jsFile)),
    'SDK 在业务脚本之前加载');
  ok(/window\.supabase\.createClient\(\s*SUPABASE_URL\s*,\s*SUPABASE_KEY\s*\)/.test(js),
    '使用 window.supabase.createClient(URL, KEY)');
  ok(!/^\s*import\s+.+from\s+['"]/m.test(js), '没有 ES import 语法');

  // 4. 频道配置
  ok(js.includes("'zirui-chat-realtime'") || js.includes('"zirui-chat-realtime"'),
    '频道名固定 zirui-chat-realtime');
  ok(/broadcast:\s*\{\s*self:\s*false\s*\}/.test(js), 'config.broadcast.self = false');
  ok(/\.on\('broadcast',\s*\{\s*event:\s*RT_EVENT\s*\}/.test(js) ||
     /\.on\('broadcast',\s*\{\s*event:\s*'new-message'\s*\}/.test(js),
    '监听 broadcast 的 new-message 事件');

  // 2. 先 insert 再广播：广播调用必须出现在 insert .single() 之后
  const insertIdx = js.indexOf(".select('id, channel_id, user_id, content, created_at').single()");
  const broadcastIdx = js.indexOf('broadcastNewMessage(data)');
  ok(insertIdx > 0, 'insert 后 select 了完整行（含 channel_id / created_at）');
  ok(broadcastIdx > insertIdx, 'broadcast 在 insert 成功之后才调用',
    'insert@' + insertIdx + ' broadcast@' + broadcastIdx);
  ok(/type:\s*'broadcast'/.test(js) && /event:\s*RT_EVENT/.test(js),
    'send 使用 { type: broadcast, event: new-message }');
  ok(/payload:\s*row/.test(js), 'payload 是 insert 返回的完整行');

  // 3. 去重
  ok(/new Set\(\)/.test(js) && /function isDuplicateMessage\(id\)/.test(js),
    '用 Set 维护已见 id');
  ok(/if \(isDuplicateMessage\(m\.id\)\) return;/.test(js),
    '收消息入口先按 id 去重再渲染');
  ok(/function handleIncomingMessage\(m, source\)/.test(js),
    '广播与数据库兜底共用一个入口');

  // 5. 断线兜底
  ok(/status === 'SUBSCRIBED'/.test(js) && /resyncAfterRealtime\(/.test(js),
    'SUBSCRIBED 时触发历史补齐');
  ok(/async function resyncAfterRealtime/.test(js) &&
     /loadMessages\(/.test(js), '补齐逻辑调用 loadMessages/refreshFromServer');
}

checkPair('电脑网页版', path.join(root, 'chat.js'), path.join(root, 'chat.html'));
checkPair('手机网页版', path.join(root, 'phone', 'phone.js'), path.join(root, 'phone', 'chat.html'));

console.log('\n' + (fail === 0 ? '全部通过：' + pass + ' 项' : '失败 ' + fail + ' 项 / 通过 ' + pass + ' 项'));
process.exit(fail === 0 ? 0 : 1);
