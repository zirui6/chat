/* ==========================================================================
   梓睿聊天 · 手机网页版文件通道（与电脑版 chat/drive.js 同源同协议）
   --------------------------------------------------------------------------
   本文件由 chat/drive.js 复制而来，协议、函数名、行为与电脑版保持一致，
   手机端另外依赖：objectUrl（图片缩略图 / 全屏预览）、saveAs（保存原图 / 下载）。
   --------------------------------------------------------------------------
   用途：所有聊天客户端（电脑网页版 / 手机网页版 / Windows 版 / Android 版）
        共用同一套协议：
          1) 用「云盘账号密码」换 write 令牌（24h～7d，缓存复用）
          2) 上传时用「时间戳_随机串.扩展名」当后端文件名，避免同名覆盖
          3) 聊天表里存 [[ZFILE]]{json}：后端 key + 原始文件名 + 大小 + MIME
          4) 查看/下载时按 key 回读，用原始文件名展示与落盘
   ========================================================================== */
(function (global) {
  'use strict';

  var DRIVE_BASE = 'https://drive.ziruicloud.de5.net';
  var CFG_KEY = 'zrc_drive_cfg';        // { u, p } —— 本机保存，不上传
  var TOKEN_KEY = 'zrc_drive_token';    // { t, exp }
  var MARK = '[[ZFILE]]';
  var SMALL_LIMIT = 90 * 1024 * 1024;   // 直传上限
  var PART_SIZE = 8 * 1024 * 1024;      // 分片大小

  /* ---------------- 配置 ---------------- */

  function b64encode(str) {
    try { return btoa(unescape(encodeURIComponent(str))); } catch (e) { return ''; }
  }
  function b64decode(str) {
    try { return decodeURIComponent(escape(atob(str))); } catch (e) { return ''; }
  }

  function getConfig() {
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (!raw) return { u: '', p: '' };
      var o = JSON.parse(raw) || {};
      return { u: b64decode(o.u || ''), p: b64decode(o.p || '') };
    } catch (e) { return { u: '', p: '' }; }
  }

  function setConfig(username, password) {
    localStorage.setItem(CFG_KEY, JSON.stringify({
      u: b64encode(username || ''), p: b64encode(password || ''),
    }));
    token = null;
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
  }

  function isConfigured() {
    var c = getConfig();
    return !!(c.u && c.p);
  }

  /* ---------------- 令牌 ---------------- */

  var token = null;
  var tokenExp = 0;

  function loadCachedToken() {
    if (token && Date.now() < tokenExp - 60000) return token;
    try {
      var raw = localStorage.getItem(TOKEN_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && o.t && o.exp && Date.now() < o.exp - 60000) {
          token = o.t; tokenExp = o.exp; return token;
        }
      }
    } catch (e) {}
    return null;
  }

  async function getToken(force) {
    if (!force) {
      var cached = loadCachedToken();
      if (cached) return cached;
    }
    var cfg = getConfig();
    if (!cfg.u || !cfg.p) throw new Error('尚未配置云盘账号（设置 → 文件服务）');
    var res = await fetch(DRIVE_BASE + '/api/write/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: cfg.u, password: cfg.p, ttl: 604800 }),
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || !data || (!data.access_token && !data.token)) {
      var msg = (data && (data.error || data.code)) || ('HTTP ' + res.status);
      if (res.status === 401) msg = '云盘账号或密码错误';
      throw new Error(msg);
    }
    token = data.access_token || data.token;
    var ttl = Number(data.expires_in || 86400);
    tokenExp = Date.now() + ttl * 1000;
    try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ t: token, exp: tokenExp })); } catch (e) {}
    return token;
  }

  async function ping() {
    var t = await getToken(true);
    var res = await fetch(DRIVE_BASE + '/api/write/ping', {
      headers: { authorization: 'Bearer ' + t },
    });
    if (!res.ok) throw new Error('令牌无效（HTTP ' + res.status + '）');
    var d = await res.json().catch(function () { return {}; });
    return (d && d.data) || {};
  }

  /* ---------------- 工具 ---------------- */

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function randomHex(n) {
    var out = '';
    var arr = new Uint8Array(n);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(arr);
    else for (var i = 0; i < n; i++) arr[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < n; j++) out += pad(arr[j].toString(16)).slice(-2);
    return out;
  }

  function extOf(name) {
    var m = /\.([A-Za-z0-9]{1,8})$/.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }

  /** 后端文件名：时间戳_随机串.扩展名（避免同名覆盖/枚举） */
  function backendName(originalName) {
    var ext = extOf(originalName);
    return String(Date.now()) + '_' + randomHex(4) + (ext ? '.' + ext : '');
  }

  function monthFolder() {
    var d = new Date();
    return 'chat/' + d.getFullYear() + pad(d.getMonth() + 1);
  }

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function kindOf(mime, name) {
    mime = (mime || '').toLowerCase();
    var ext = extOf(name);
    if (mime.indexOf('image/') === 0) return 'image';
    if (mime.indexOf('audio/') === 0) return 'audio';
    if (mime.indexOf('video/') === 0) return 'video';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'heif', 'avif'].indexOf(ext) >= 0) return 'image';
    if (['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'amr', 'opus'].indexOf(ext) >= 0) return 'audio';
    if (['mp4', 'mov', 'webm', 'mkv', 'avi', '3gp'].indexOf(ext) >= 0) return 'video';
    return 'file';
  }

  function mimeOf(file) {
    if (file.type) return file.type;
    var ext = extOf(file.name);
    var map = {
      pdf: 'application/pdf', doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
      zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
      json: 'application/json', md: 'text/markdown; charset=utf-8',
    };
    return map[ext] || 'application/octet-stream';
  }

  /* ---------------- 上传 ---------------- */

  function xhrUpload(url, headers, file, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      Object.keys(headers).forEach(function (k) { xhr.setRequestHeader(k, headers[k]); });
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = function (e) {
          if (e.lengthComputable) onProgress(e.loaded / e.total);
        };
      }
      xhr.onload = function () { resolve({ status: xhr.status, text: xhr.responseText }); };
      xhr.onerror = function () { reject(new Error('网络错误，上传失败')); };
      xhr.onabort = function () { reject(new Error('已取消上传')); };
      xhr.send(file);
    });
  }

  /**
   * 上传一个 File/Blob
   * @returns {drive,key,name,size,mime,kind}
   */
  async function upload(file, opts) {
    opts = opts || {};
    var t = await getToken();
    var name = backendName(opts.name || file.name || 'file');
    var folder = opts.folder || monthFolder();
    var mime = mimeOf(file);

    if (file.size <= SMALL_LIMIT) {
      var url = DRIVE_BASE + '/api/write/upload?drive=1'
        + '&name=' + encodeURIComponent(name)
        + '&folder=' + encodeURIComponent(folder);
      var r = await xhrUpload(url, {
        authorization: 'Bearer ' + t,
        'content-type': mime,
      }, file, opts.onProgress);
      var body = {};
      try { body = JSON.parse(r.text); } catch (e) {}
      if (r.status === 401) throw new Error('云盘令牌已过期，请重试');
      if (r.status >= 300 || !body || !body.ok) {
        throw new Error((body && (body.error || body.code)) || ('上传失败（HTTP ' + r.status + '）'));
      }
      var d = body.data || {};
      return {
        drive: d.drive || 1, key: d.key || (folder + '/' + name),
        name: opts.name || file.name, size: file.size, mime: mime,
        kind: kindOf(mime, file.name),
      };
    }

    // 大文件：8MB 分片
    var initRes = await fetch(DRIVE_BASE + '/api/write/large/init', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' },
      body: JSON.stringify({ drive: 1, name: name, folder: folder, size: file.size, contentType: mime }),
    });
    var initJson = await initRes.json().catch(function () { return {}; });
    if (!initRes.ok || !initJson.ok) {
      throw new Error((initJson && initJson.error) || '初始化分片失败');
    }
    var upToken = initJson.data.token;
    var total = initJson.data.totalParts;
    var partSize = initJson.data.partSize || PART_SIZE;
    for (var i = 0; i < total; i++) {
      var blob = file.slice(i * partSize, Math.min((i + 1) * partSize, file.size));
      var pr = await fetch(DRIVE_BASE + '/api/write/large/part?token=' + encodeURIComponent(upToken)
        + '&partNumber=' + (i + 1), {
        method: 'PUT',
        headers: { authorization: 'Bearer ' + t, 'content-type': 'application/octet-stream' },
        body: blob,
      });
      if (!pr.ok) {
        await fetch(DRIVE_BASE + '/api/write/large/abort', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' },
          body: JSON.stringify({ token: upToken }),
        }).catch(function () {});
        throw new Error('分片 ' + (i + 1) + ' 上传失败（HTTP ' + pr.status + '）');
      }
      if (opts.onProgress) opts.onProgress((i + 1) / total);
    }
    var doneRes = await fetch(DRIVE_BASE + '/api/write/large/complete', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' },
      body: JSON.stringify({ token: upToken }),
    });
    var doneJson = await doneRes.json().catch(function () { return {}; });
    if (!doneRes.ok || !doneJson.ok) {
      throw new Error((doneJson && doneJson.error) || '合并分片失败');
    }
    var dd = doneJson.data || {};
    return {
      drive: dd.drive || 1, key: dd.key || (folder + '/' + name),
      name: opts.name || file.name, size: file.size, mime: mime,
      kind: kindOf(mime, file.name),
    };
  }

  /* ---------------- 读取 ---------------- */

  async function download(drive, key) {
    var t = await getToken();
    var url = DRIVE_BASE + '/api/write/files/download?drive=' + (drive || 1)
      + '&key=' + encodeURIComponent(key) + '&inline=1';
    var res = await fetch(url, { headers: { authorization: 'Bearer ' + t } });
    if (!res.ok) throw new Error('下载失败（HTTP ' + res.status + '）');
    return await res.blob();
  }

  var urlCache = {};   // key -> objectURL
  var urlOrder = [];

  async function objectUrl(drive, key) {
    var id = (drive || 1) + ':' + key;
    if (urlCache[id]) return urlCache[id];
    var blob = await download(drive, key);
    var u = URL.createObjectURL(blob);
    urlCache[id] = u;
    urlOrder.push(id);
    while (urlOrder.length > 40) {
      var old = urlOrder.shift();
      if (urlCache[old]) { URL.revokeObjectURL(urlCache[old]); delete urlCache[old]; }
    }
    return u;
  }

  /** 下载并落盘（用原始文件名） */
  async function saveAs(drive, key, name) {
    var u = await objectUrl(drive, key);
    var a = document.createElement('a');
    a.href = u;
    a.download = name || 'file';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); }, 1000);
  }

  /* ---------------- 消息信封 ---------------- */

  function pack(meta) {
    return MARK + JSON.stringify({
      v: 1,
      k: meta.key, d: meta.drive || 1, n: meta.name,
      s: meta.size || 0, m: meta.mime || 'application/octet-stream',
      c: meta.kind || kindOf(meta.mime, meta.name),
      w: meta.w || 0, h: meta.h || 0,
    });
  }

  function unpack(content) {
    if (!content || typeof content !== 'string') return null;
    if (content.indexOf(MARK) !== 0) return null;
    try {
      var o = JSON.parse(content.slice(MARK.length));
      if (!o || !o.k) return null;
      o.kind = o.c || kindOf(o.m, o.n);
      return o;
    } catch (e) { return null; }
  }

  /** 列表/通知里的一行预览 */
  function preview(content) {
    var f = unpack(content);
    if (!f) return content;
    if (f.c === 'image') return '[图片]' + (f.n ? ' ' + f.n : '');
    if (f.c === 'audio') return '[语音]' + (f.n ? ' ' + f.n : '');
    if (f.c === 'video') return '[视频]' + (f.n ? ' ' + f.n : '');
    return '[文件] ' + (f.n || '');
  }

  function fileIcon(ext) {
    ext = (ext || '').toLowerCase();
    if (ext === 'pdf') return '📕';
    if (['doc', 'docx'].indexOf(ext) >= 0) return '📘';
    if (['xls', 'xlsx', 'csv'].indexOf(ext) >= 0) return '📗';
    if (['ppt', 'pptx'].indexOf(ext) >= 0) return '📙';
    if (['zip', 'rar', '7z', 'tar', 'gz'].indexOf(ext) >= 0) return '🗜️';
    if (['txt', 'md', 'json', 'log'].indexOf(ext) >= 0) return '📄';
    if (['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].indexOf(ext) >= 0) return '🎵';
    if (['mp4', 'mov', 'webm', 'mkv'].indexOf(ext) >= 0) return '🎬';
    return '📎';
  }

  global.ZDrive = {
    BASE: DRIVE_BASE, MARK: MARK,
    getConfig: getConfig, setConfig: setConfig, isConfigured: isConfigured,
    getToken: getToken, ping: ping,
    upload: upload, download: download, objectUrl: objectUrl, saveAs: saveAs,
    pack: pack, unpack: unpack, preview: preview,
    kindOf: kindOf, extOf: extOf, formatBytes: formatBytes, fileIcon: fileIcon,
    mimeOf: mimeOf, backendName: backendName, monthFolder: monthFolder,
  };
})(window);
