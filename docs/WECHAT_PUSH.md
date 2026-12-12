# 微信实时推送（公众号测试号）

> 目标：聊天里有新消息、而你没开着的那个会话，**直接推到微信**（微信「梓睿」公众号），
> 点开消息回到聊天。四个客户端（电脑网页版 / 手机网页版 / Windows / Android）行为一致。

## 1. 为什么需要一个中转服务

浏览器的 `fetch`（手机网页、Windows、Android 同样）**不能直接调 `api.weixin.qq.com`**：

- `api.weixin.qq.com` 不返回 CORS 头，网页请求会被浏览器拦掉；
- 拿 `access_token` 需要 `appsecret`，它在任何客户端（尤其是公开的网页版）里都会立刻泄露。

所以统一走已有的微信 Worker：`https://wx.ziruicloud.de5.net`（源码 `C:\Users\Administrator\Desktop\weixin\wx-worker`）。
`appsecret` 只以 `wrangler secret` 保存在 Worker 里，客户端拿不到。

```
客户端（后台/非当前会话） --POST /api/wx/push--> Worker --模板消息/客服消息--> 微信用户
                                                 └── access_token 缓存 7000s（KV）
```

## 2. Worker 新增接口

### 2.1 推送

```http
POST /api/wx/push
Content-Type: application/json
X-Push-Key: <可选，服务端设置了 PUSH_KEY 才需要>

{ "userId": "<聊天用户 id>", "title": "梓睿聊天 · 群名", "content": "张三：在吗", "url": "https://zirui6.github.io/chat/chat.html" }
```

定位收件人（三选一，按顺序）：

1. `openid`（直接给，调试用）；
2. `userId` → KV `binduser:<userId>`；
3. `account` → KV `bindacct:<account>`。

发送策略：

- 配了 `WX_TEMPLATE_ID` → 发**模板消息**（`first / keyword1 / keyword2 / remark`）；
- 未配置，或微信返回 `43004`（未关注）/`47003`（参数错）→ 自动回落**客服消息**（文本，48 小时会话内可达）。

响应：

```json
{ "ok": true, "data": { "via": "template", "matchedBy": "userId", "msgid": 123, "at": "..." } }
{ "ok": false, "error": "not_bound", "message": "该账号还没有绑定微信（先在微信里打开公众号完成绑定）" }
```

### 2.2 测试

```http
POST /api/wx/push/test   { "userId": "<id>" }
```

服务端会补测试文案，用于客户端设置页的「发送测试」。

### 2.3 绑定状态

```http
GET /api/wx/push/status?userId=<id>
→ { "ok": true, "data": { "bound": true, "matchedBy": "userId", "template": true, "appid": "wx...", "pushKeyRequired": false } }
```

## 3. 需要的配置

| 变量 | 说明 |
|---|---|
| `APPID` | 已在 `wrangler.toml`：`wxd78175ddb607238e`（测试号，公开信息） |
| `APPSECRET` | `wrangler secret put APPSECRET`（测试号后台 → 基本配置） |
| `WX_KV` | 已绑定 KV：存 `access_token` 缓存、绑定关系 |
| `WX_TEMPLATE_ID` | 可选。测试号后台「模板消息」里新增模板后的 ID |
| `PUSH_KEY` | 可选。设置后客户端必须在设置里填同样的密钥 |
| `MSG_TOKEN` | 已配置，公众号后台「服务器配置」用它校验 |

> 部署：`cd C:\Users\Administrator\Desktop\weixin\wx-worker; wrangler deploy`
> （需要先 `wrangler login`，当前机器上 Cloudflare 授权已过期，需要重新登录后部署。）

## 4. 客户端行为（已实现）

| 端 | 开关位置 | 触发条件 |
|---|---|---|
| 电脑网页版 `chat/` | 设置 → 消息通知 → 微信实时推送 | 新消息、非自己、非当前会话、4 秒节流 |
| 手机网页版 `chat/phone/` | 设置 → 微信实时推送 | 同上 |
| Windows `chat/desktop/winforms/` | 设置 → 消息通知 → 微信实时推送 | 同上 |
| Android `Android/` | 设置 → 微信实时推送 | 同上（`PushService` 里调用） |

共同点：

- 免打扰（`dnd`）开启时不推；
- 4 秒内最多一条，避免刷屏；
- 推送失败只写日志，不影响聊天与本地通知；
- 「发送测试」把服务端返回的原因原样显示（例如「该账号还没有绑定微信」）。

## 5. 前置条件

1. 用户在微信里打开「梓睿」公众号并完成**绑定**（`vxlogin.html` 那套流程，绑定关系存在 Worker KV）。
2. Worker 已部署最新代码（含 `/api/wx/push`）。
3. 若用模板消息：公众号后台已创建模板，且 `WX_TEMPLATE_ID` 已配置。

## 6. 安全说明

- 客户端只发 `userId + 文案`，**不含 appid/appsecret/access_token**；
- `PUSH_KEY` 可防止别人拿你的 Worker 滥发模板消息（模板消息有每日额度）；
- 若要彻底防止伪造推送，可在 Worker 里改成校验聊天服务签发的 token（当前为了兼容四个端先用共享密钥）。
