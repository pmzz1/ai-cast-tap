# AI Cast Tap · 独立互动角色台

Claude、ChatGPT、Gemini 三角色 24 帧透明立绘互动组件，零外部依赖，开箱即用于任何静态网站或个人主页，同时附带可选的 Node.js 22+ 原生 SQLite 全球点击计数后端。

## 主要特性

- **24 张透明 WebP 立绘**：每个角色包含 8 个姿态帧（`idle` 待机、`watch` 侧看、`doze` 闭眼打瞌睡、`hit-left` / `hit-right` 左右受击、`dizzy` 晕眩、`panic` 抱头破防、`counter` 反击）。
- **锤子挥击与物理反馈**：自定义锤子光标与按下挥击态（`hammer-cursor.svg` / `hammer-cursor-down.svg`）、弹性挤压、受击高光、`+1` / `xN!!` 跳字、脚底投影联动与数字弹跳。
- **三段连击与停手恢复**：
  - `1–3` 连击：常规受击台词与晕眩星。
  - `4–7` 连击：二段台词、额侧冒汗与轻晃。
  - `8+` 连击：切换专属抱头破防帧、高频颤抖与过载反击特效；停手 `2.4s` 后自动恢复。
- **三人联动与差异化待机**：敲击其中一人时，其余两人从瞌睡中惊醒并转向侧看围观；闲置一段时间后会进入闭眼打瞌睡并飘出 `Z z z`；支持亮色/暗色主题与 `prefers-reduced-motion` 无障碍适配。

## 快速使用

### 1. 纯静态方式（无需后端，仅统计本地点击）

直接把 `web/` 目录下文件部署到任意静态托管（Nginx / Cloudflare Pages / GitHub Pages），或本地预览：

```sh
python -m http.server 8000 --bind 127.0.0.1 -d web
```

然后打开 `http://127.0.0.1:8000/`。纯静态模式下 `data-count-endpoint=""`，只保存访问者本机浏览器的 `我的` 点击次数，自动隐藏 `全球` 计数。

### 2. 全栈运行（开启 SQLite 全球共享计数）

需要 **Node.js >= 22.5.0**（使用内置 `node:sqlite`，零 `npm install` 第三方包）：

```sh
npm start
```

默认监听 `http://127.0.0.1:8792/`（可通过 `HOST`、`PORT`、`PUBLIC_ORIGIN`、`DATA_DIR` 环境变量配置）。运行时后端会自动为 `/` 返回的 HTML 注入 `data-count-endpoint="/api/token-hits"`。

也可使用 Docker 启动：

```sh
docker build -t ai-cast-tap .
docker run -d --name ai-cast-tap -p 127.0.0.1:8792:8792 -e PUBLIC_ORIGIN=https://your.domain.com -v ./data:/app/data ai-cast-tap
```

若静态站点与后端分开放置，可参考 `deploy/nginx-location.conf.example` 将同源的 `/api/token-hits` 反代至本服务。

## 目录结构

- `web/`：纯前端资源（`index.html`、`style.css`、`cast.js`、`hits.js`、`theme.js` 与 `assets/` 下 24 张立绘 + 2 个 SVG 光标）。
- `server/`：Node.js 22 HTTP 服务与 SQLite WAL 存储（UUIDv4 幂等去重、409 冲突拦截、分钟/小时级限速、同源校验）。
- `tests/`：`node --test` 自动化测试套件。

## 角色来源与声明

角色原始形象设计来自 **ZipZipPipe**（[作者 Pixiv 主页](https://www.pixiv.net/users/18604994)）。本项目为非官方、非商业二创互动组件，迁移或二次开发请保留原作者署名，勿将角色立绘素材用于商业用途。
