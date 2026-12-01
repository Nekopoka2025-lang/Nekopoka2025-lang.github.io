# Kellro guestbook Worker

Cloudflare Worker 后端，给 [kellro.dpdns.org](https://kellro.dpdns.org) 的手绘留言板提供存储和限流。前端由 Web Design 负责；本目录只包含 API。接口约定见 [API.md](./API.md)。

**这一阶段只做本地实现和测试，不要部署到生产，也不要改 Pages / DNS / HTTPS。**

## 功能摘要（Kellro 的实际要求）

来自 Kellro 给 Web Design 的说明，以及后续对齐：

- 留言板是 **纯绘制**，访客在画板里画，页面上 **不能打字**。
- 只保存绘制内容，**不存储、不返回时间戳**。
- 列表按插入 `id` **从旧到新**，全部展示，居中依次向下排列。
- 没有留言时，画板中间显示 “write here”（前端素材）；有人画过之后这张图消失（看 `total === 0`）。
- Kellro 没有给出数量上限。下面这些是 Web Design 建议的默认值，做成了配置项，还需要和 Kellro 确认：每张画最多约 50KB、200 笔、5000 个点；Turnstile 验证；每个 IP 哈希每小时约 5 条；全局最多 1000 条（安全阀）；管理员可用密钥删除。

绘制以规范化到 0..1 的矢量 stroke JSON 存在 **D1**，不使用 R2。

## 本地运行

`wrangler dev --local` does not always apply migrations by itself. Create the tables first (idempotent):

```bash
cd guestbook-worker
cp .dev.vars.example .dev.vars   # already present for local tests
npx wrangler d1 execute kellro-guestbook --local --file=schema.sql
npx wrangler dev --local --ip 127.0.0.1 --port 8788
```

Then:

```bash
curl http://127.0.0.1:8788/api/guestbook/config
curl "http://127.0.0.1:8788/api/guestbook?limit=50"
```

`.dev.vars` uses `TURNSTILE_SECRET_KEY=dev-bypass` so POSTs skip the Turnstile network call. Send any non-empty `turnstile_token`.

```bash
npm test          # unit tests + wrangler dev integration tests
npm run test:unit
```

## 生产部署

已部署到账户 `fb4a4dd893786aee74db937d5b9fe861`，路由：

- `https://kellro.dpdns.org/api/guestbook`
- `https://kellro.dpdns.org/api/guestbook/*`

D1 数据库名为 `kellro-guestbook`（id 见 `wrangler.toml`）。Turnstile 为 invisible 模式，site key 在 `[vars].TURNSTILE_SITE_KEY`，也会由 `GET /api/guestbook/config` 返回。密钥只通过 `wrangler secret put` / `secret bulk` 配置（`TURNSTILE_SECRET_KEY`、`IP_HASH_SALT`、`ADMIN_DELETE_TOKEN`），不要提交。

重新发布：

```bash
npx wrangler deploy
```

不要改现有的 Pages、CNAME 或 SSL（Full strict）。

## 为什么不用 R2

留言是短小的矢量 JSON（默认上限 50KB），放进 D1 一行即可。这样不需要开通 R2。R2 即使在免费额度下，有时也要求账户先加支付方式；D1 对这个功能更合适。
