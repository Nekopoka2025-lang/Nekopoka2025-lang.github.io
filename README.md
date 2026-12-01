# Geometra

The live site at [kellro.dpdns.org](https://kellro.dpdns.org/) is the handwritten Geometra site in [`site/`](site/). GitHub Pages deploys that folder. The earlier coming-soon page is kept in [`landing/`](landing/).

The original scrapbook blog (Markdown in `posts/`, builder in `build.js`, output in `docs/`) is still in this repository and can be turned back on later.

---

# My Journal

一本手账风格的静态博客：横线笔记本纸、树叶光影、硬阴影贴纸卡片，以及会在悬停时放大的小黑点光标。纯 HTML / CSS / JS，构建后可直接用 GitHub Pages 发布。

站点名、作者和地址在根目录的 [`site.config.json`](site.config.json) 里统一配置：

```json
{
  "name": "My Journal",
  "author": "Kellro",
  "description": "一本手账风格的静态博客，用来记下日常与灵感。",
  "baseUrl": "/",
  "siteUrl": "",
  "lang": "zh-CN"
}
```

- `baseUrl`：路径前缀。如果仓库是用户主页（`username.github.io`），保持 `"/"`。如果是项目主页，改成 `"/仓库名/"`。
- `siteUrl`：站点源，例如 `https://username.github.io`（不要带末尾斜杠，也不要重复写仓库路径）。填写后，RSS 与 sitemap 会使用绝对地址。没填时它们会写成相对路径，本地预览仍然可用。
- 自定义域名 `kellro.dpdns.org` 已写入 `site/CNAME`（`landing/CNAME` 里也有一份备份）。

## 本地预览

当前上线的是 `site/` 里的手写风格站点：

```bash
npm run serve
```

然后打开 http://127.0.0.1:8080。若要预览仓库里仍保留的博客，先 `npm install && npm run build`，再执行 `npm run serve:blog`。

## 如何新增一篇文章

1. 在 `posts/` 目录里新建一个 Markdown 文件。推荐用日期作为文件名前缀，方便排序，例如：

   `posts/2026-11-20-a-new-page.md`

   日期后面的部分会成为网址，上例对应 `/posts/a-new-page/`。

2. 文件开头写 frontmatter（YAML 风格），正文用普通 Markdown：

   ```markdown
   ---
   title: 文章标题
   date: 2026-11-20
   tags: [随笔, 旅行]
   excerpt: 一句话摘要，会出现在首页和列表里。
   cover:
   ---

   正文从这里开始。可以用标题、列表、引用、图片和代码块。
   ```

   - `title`、`date`、`tags`、`excerpt` 是常用字段。
   - `cover` 可选。留空时会按标题生成一张单色渐变封面；也可以写成 `/assets/img/your.svg` 这样的站点路径。
   - 正文里的链接如果写成 `/about/`、`/assets/img/sunset.svg` 这种根路径，构建时会自动加上 `baseUrl`。

3. 把用到的图片放到 `src/img/`（会复制到 `docs/assets/img/`），或直接放进 `src/assets/`。

4. 重新构建：

   ```bash
   npm run build
   ```

   生成的页面在 `docs/`。这个目录需要一并提交，这样即使不跑 GitHub Actions，也可以在仓库设置里选择 “Deploy from a branch → /docs”。

## 部署到 GitHub Pages

仓库里已经有 [`.github/workflows/pages.yml`](.github/workflows/pages.yml)：推送到 `main` 后会把 `site/` 发布到 GitHub Pages（自定义域名 `kellro.dpdns.org`）。博客的构建输出仍在 `docs/`，Coming soon 页仍在 `landing/`，但当前工作流不会部署它们。

Pages 的 Source 需要设为 **GitHub Actions**。

## 目录结构

```
blog/
├── landing/              # 当前上线的 Coming soon 页面
├── site.config.json      # 站点名、作者、baseUrl（博客用）
├── build.js              # 把 Markdown 变成 HTML 的小构建脚本
├── package.json
├── posts/                # 文章源文件（Markdown + frontmatter）
├── src/
│   ├── assets/           # style.css、app.js、favicon.svg
│   └── img/              # 插画与占位图
├── docs/                 # 博客构建输出（暂不部署）
└── .github/workflows/pages.yml
```

构建脚本只依赖 `marked`，没有其它打包器。服务站点时不需要再执行构建。
