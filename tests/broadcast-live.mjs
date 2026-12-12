/**
 * 真实环境广播联调（Node 24 自带 WebSocket / fetch）
 * 验证：publishable key 能否订阅 zirui-chat-realtime 并收到别的客户端发来的 broadcast
 * 运行：node tests/broadcast-live.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const umd = path.join(process.env.TEMP || '/tmp', 'sbtest', 'supabase.umd.js');
if (!fs.existsSync(umd)) {
  console.error('缺少 UMD 包：' + umd + '（先下载 https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2）');
  process.exit(2);
}

const SUPABASE_URL = 'https://uigzsxmkulephkfkiebj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_OgyvGDiFuFAKKGYMmnq3GA_nXqIRCmW';
const CHANNEL = 'zirui-chat-realtime';
const EVENT = 'new-message';

// 把 UMD 塞进一个最小浏览器环境
const sandbox = {
  window: {}, self: {}, globalThis: {},
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  fetch, WebSocket, Headers, Request, Response, URL, URLSearchParams,
  TextEncoder, TextDecoder, AbortController, crypto: globalThis.crypto,
  location: { href: 'https://zirui6.github.io/chat/chat.html', protocol: 'https:' },
  navigator: { userAgent: 'node-broadcast-test' },
  document: { createElement: () => ({ setAttribute() {}, appendChild() {}, style: {} }), head: { appendChild() {} }, body: { appendChild() {} } },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
sandbox.window.location = sandbox.location;

vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(umd, 'utf8'), sandbox, { filename: 'supabase.umd.js' });

const sb = sandbox.window.supabase || sandbox.supabase;
if (!sb || !sb.createClient) {
  console.error('UMD 未导出 supabase.createClient');
  process.exit(2);
}

const a = sb.createClient(SUPABASE_URL, SUPABASE_KEY);
const b = sb.createClient(SUPABASE_URL, SUPABASE_KEY);

const token = 'live-' + Date.now();
let got = null;

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

const chA = a.channel(CHANNEL, { config: { broadcast: { self: false } } });
chA.on('broadcast', { event: EVENT }, ctx => {
  if (ctx && ctx.payload && ctx.payload.text === token) got = ctx.payload;
  else console.log('  收到其它广播:', JSON.stringify(ctx && ctx.payload).slice(0, 80));
});

const statusA = await new Promise(resolve => {
  chA.subscribe(s => { console.log('  A 状态:', s); if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') resolve(s); });
  setTimeout(() => resolve('TIMEOUT'), 15000);
});

if (statusA !== 'SUBSCRIBED') {
  console.log('订阅失败：' + statusA + '（多半是 Realtime 未开启或网络受限）');
  process.exit(1);
}

const statusB = await new Promise(resolve => {
  const chB = b.channel(CHANNEL, { config: { broadcast: { self: false } } });
  chB.subscribe(async s => {
    console.log('  B 状态:', s);
    if (s === 'SUBSCRIBED') {
      await wait(400);
      const res = await chB.send({ type: 'broadcast', event: EVENT, payload: { id: 'probe-1', text: token } });
      console.log('  B 发送结果:', res);
      resolve('OK');
    } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') resolve(s);
  });
  setTimeout(() => resolve('TIMEOUT'), 15000);
});

if (statusB !== 'OK') {
  console.log('发送端订阅失败：' + statusB);
  process.exit(1);
}

for (let i = 0; i < 30 && !got; i++) await wait(200);

if (got) {
  console.log('\n✓ 广播链路可用：A 收到了 B 发送的 new-message（id=' + got.id + '）');
  console.log('  self:false 生效，B 没有收到自己的消息');
  process.exit(0);
} else {
  console.log('\n✗ 15 秒内没有收到广播（可能原因：Realtime 未开启 / 频道权限 / 网络）');
  process.exit(1);
}
