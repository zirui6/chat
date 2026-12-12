/**
 * 文件通道自检（Node 环境，不联网）
 *   node chat/phone/tests/drive-selftest.mjs
 * 与 chat/tests/drive-selftest.mjs 完全相同，只把读取目标改成同目录上一级的
 * chat/phone/drive.js（手机版与电脑版同源，36 项必须全过）。
 * 覆盖：后端文件名格式 / 信封编解码 / 预览文案 / 类型判定 /
 *       小文件直传流程 / 大文件分片流程 / 令牌缓存 / 错误分支
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// 手机版测试位于 chat/phone/tests/，drive.js 在其上一级
const driveFile = path.join(here, '..', 'drive.js');
const code = fs.readFileSync(driveFile, 'utf8');

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); }
};

const store = new Map();
const calls = [];

function makeCtx() {
  const ctx = {
    window: {},
    console,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    crypto: {
      getRandomValues: (arr) => {
        for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
        return arr;
      },
    },
    Blob,
    URL,
    setTimeout,
    clearTimeout,
    fetch: null,
    XMLHttpRequest: null,
  };
  ctx.globalThis = ctx;
  return ctx;
}

class FakeXHR {
  constructor() { this.headers = {}; this.upload = {}; }
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader(k, v) { this.headers[k.toLowerCase()] = v; }
  send(body) {
    calls.push({ kind: 'xhr', url: this.url, headers: this.headers, size: body && body.size });
    if (this.upload && this.upload.onprogress) {
      this.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 });
      this.upload.onprogress({ lengthComputable: true, loaded: 2, total: 2 });
    }
    const name = new URL(this.url).searchParams.get('name');
    setTimeout(() => {
      this.status = 200;
      this.responseText = JSON.stringify({
        ok: true,
        data: { drive: 1, key: 'chat/202612/' + name, name, size: body.size, url: '/api/…' },
      });
      this.onload && this.onload();
    }, 0);
  }
}

const ctx = makeCtx();
ctx.XMLHttpRequest = FakeXHR;
ctx.fetch = async (url, opts = {}) => {
  calls.push({ kind: 'fetch', url: String(url), method: opts.method || 'GET', headers: opts.headers || {} });
  const u = String(url);
  const json = (obj, status = 200) => ({
    ok: status < 300, status,
    json: async () => obj,
    blob: async () => new Blob(['x']),
  });
  if (u.endsWith('/api/write/token')) {
    return json({ ok: true, access_token: 'tok_abc', expires_in: 604800 });
  }
  if (u.endsWith('/api/write/ping')) {
    return json({ ok: true, data: { scope: 'write', token: { expires_at: '2026-12-12T00:00:00Z' } } });
  }
  if (u.includes('/api/write/large/init')) {
    return json({ ok: true, data: { token: 'up_1', partSize: 8 * 1024 * 1024, totalParts: 3 } });
  }
  if (u.includes('/api/write/large/part')) {
    return json({ ok: true, data: { partNumber: 1 } });
  }
  if (u.includes('/api/write/large/complete')) {
    return json({ ok: true, data: { drive: 1, key: 'chat/202612/big.bin', size: 20 * 1024 * 1024 } });
  }
  if (u.includes('/api/write/files/download')) {
    return json({}, 200);
  }
  return json({ ok: false, error: 'unexpected ' + u }, 404);
};

vm.createContext(ctx);
vm.runInContext(code, ctx);
const Z = ctx.window.ZDrive;

console.log('\n[1] 后端文件名（时间戳 + 随机串）');
const n1 = Z.backendName('报告 v2.pdf');
ok(/^\d{13}_[0-9a-f]{8}\.pdf$/.test(n1), '格式 13位时间戳_8位十六进制.扩展名', n1);
ok(!n1.includes('报告'), '不含原文件名（避免中文/同名冲突）', n1);
const n2 = Z.backendName('photo.JPG');
ok(/\.jpg$/.test(n2), '扩展名统一小写', n2);
const n3 = Z.backendName('noext');
ok(/^\d+_[0-9a-f]{8}$/.test(n3), '无扩展名也合法', n3);
ok(Z.backendName('a.pdf') !== Z.backendName('a.pdf'), '连续调用不重复');
ok(/^chat\/\d{6}$/.test(Z.monthFolder()), '按月份归档目录', Z.monthFolder());

console.log('\n[2] 消息信封');
const packed = Z.pack({ key: 'chat/202612/1_ab.pdf', drive: 1, name: '报告.pdf', size: 2048, mime: 'application/pdf', kind: 'file' });
ok(packed.startsWith('[[ZFILE]]'), '以 [[ZFILE]] 开头');
const back = Z.unpack(packed);
ok(back.k === 'chat/202612/1_ab.pdf', '后端 key 可还原', back.k);
ok(back.n === '报告.pdf', '原始文件名可还原', back.n);
ok(back.s === 2048 && back.d === 1, '大小/盘位可还原');
ok(Z.unpack('普通文本') === null, '普通消息不误判');
ok(Z.unpack('[[ZFILE]]{bad json') === null, '坏 JSON 返回 null 不抛错');
ok(Z.unpack(packed + '\n') !== null, '尾部脏字符仍可解析');

console.log('\n[3] 列表预览');
ok(Z.preview(Z.pack({ key: 'k', name: 'a.png', mime: 'image/png' })) === '[图片] a.png', '图片预览');
ok(Z.preview(Z.pack({ key: 'k', name: 'a.pdf', mime: 'application/pdf' })) === '[文件] a.pdf', '文件预览');
ok(Z.preview('你好') === '你好', '纯文本原样');

console.log('\n[4] 类型与大小');
ok(Z.kindOf('image/png', 'a.png') === 'image', 'MIME 图片');
ok(Z.kindOf('', 'a.MP3') === 'audio', '扩展名音频');
ok(Z.kindOf('', 'a.xlsx') === 'file', '表格归为文件');
ok(Z.formatBytes(0) === '0 B' && Z.formatBytes(2048) === '2.0 KB' && Z.formatBytes(5 * 1024 * 1024) === '5.0 MB', '大小格式化');
ok(Z.fileIcon('pdf') === '📕' && Z.fileIcon('docx') === '📘' && Z.fileIcon('xlsx') === '📗' && Z.fileIcon('pptx') === '📙', '文件图标');

console.log('\n[5] 令牌与直传');
ok(!Z.isConfigured(), '初始未配置');
let threw = '';
try { await Z.getToken(true); } catch (e) { threw = e.message; }
ok(/尚未配置/.test(threw), '未配置时给出明确提示', threw);

Z.setConfig('zirui', 'pass123');
ok(Z.isConfigured(), '保存配置后 isConfigured');
const tok = await Z.getToken();
ok(tok === 'tok_abc', '换取令牌');
ok(store.get('zrc_drive_token') !== undefined, '令牌写入本机缓存');
const tok2 = await Z.getToken();
ok(tok2 === 'tok_abc' && calls.filter(c => /\/api\/write\/token$/.test(c.url)).length === 1, '缓存命中不重复申请');

const smallFile = new Blob(['hello world'], { type: 'text/plain' });
Object.defineProperty(smallFile, 'name', { value: '说明.txt' });
const meta = await Z.upload(smallFile, { onProgress: () => {} });
ok(meta.drive === 1, '直传返回盘位');
ok(/^chat\/\d{6}\/\d{13}_[0-9a-f]{8}\.txt$/.test(meta.key), '直传 key 含时间戳随机名', meta.key);
ok(meta.name === '说明.txt', '保留原始显示名');
ok(meta.kind === 'file', '判定为文件');
const xhrCall = calls.find(c => c.kind === 'xhr');
ok(/name=\d{13}_[0-9a-f]{8}\.txt/.test(decodeURIComponent(xhrCall.url)), '上传 URL 携带后端名', decodeURIComponent(xhrCall.url));
ok((xhrCall.headers.authorization || '').startsWith('Bearer tok_'), '带 Bearer 令牌');

console.log('\n[6] 大文件分片');
const big = { size: 100 * 1024 * 1024, type: 'application/octet-stream', name: 'big.bin',
  slice: (a, b) => new Blob(['x'.repeat(1)]) };
const bigMeta = await Z.upload(big, { onProgress: () => {} });
ok(bigMeta.drive === 1 && bigMeta.key === 'chat/202612/big.bin', '分片完成后返回 key', bigMeta.key);
const partCalls = calls.filter(c => c.url.includes('/api/write/large/part'));
ok(partCalls.length === 3, '按 totalParts 逐片上传', String(partCalls.length));

console.log('\n[7] 错误分支');
ctx.fetch = async (url) => {
  if (String(url).endsWith('/api/write/token')) {
    return { ok: false, status: 401, json: async () => ({ ok: false, error: 'invalid_credentials' }) };
  }
  return { ok: false, status: 500, json: async () => ({}) };
};
Z.setConfig('zirui', 'wrong');
threw = '';
try { await Z.getToken(true); } catch (e) { threw = e.message; }
ok(/账号或密码错误/.test(threw), '401 转成中文提示', threw);

console.log('\n' + (fail === 0 ? `全部通过：${pass} 项` : `失败 ${fail} 项 / 通过 ${pass} 项`));
process.exit(fail === 0 ? 0 : 1);
