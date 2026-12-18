# AI Cast Tap · 独立互动角色台

Claude、ChatGPT、Gemini 三角色 24 帧透明立绘互动组件。前端零外部依赖，可纯静态直接嵌入任意网页；同时提供零第三方包依赖的 Node.js 22+ 原生 SQLite 全球计数后端。

<p align="center">
  <img src="./docs/demo-gameplay.gif" alt="AI Cast Tap 实机交互演示" width="900">
</p>

## 24 帧全姿态立绘图鉴

每位角色均包含 **8 帧** 透明 WebP 姿态（待机、侧看、瞌睡、左右受击、晕眩、抱头破防、反击），并搭配待机与按下挥击双态锤子光标（`hammer-cursor.svg` / `hammer-cursor-down.svg`）：

<p align="center">
  <img src="./docs/pose-atlas.png" alt="24 帧全角色姿态图鉴" width="900">
</p>

## 亮色 / 暗色双主题实拍

| 亮色模式（Light） | 暗色模式（Dark） |
| :---: | :---: |
| <img src="./docs/light-stage.png" alt="亮色主题实拍" width="440"> | <img src="./docs/dark-stage.png" alt="暗色主题实拍" width="440"> |

## 核心交互与动效机制

| 交互机制 | 具体表现 |
| --- | --- |
| **锤子挥击与受击物理** | 悬停切锤子光标，按下切下砸挥击态；受击触发弹性挤压、受击高光、`+1` / `xN!!` 跳字、脚底投影同步形变与数字弹跳 |
| **三段连击与过载反击** | `1–3` 连击为常规晕眩与台词；`4–7` 连击冒汗轻晃并切二段台词；`8+` 连击切入抱头破防帧、高频颤抖并释放双波纹过载反击；反击延迟随连击数从 `1.15s` 递增至 `3.2s` 上限，停手后自动恢复 |
| **三人跨角色围观联动** | 敲击其中一位角色时，其余两人若在瞌睡会惊醒弹起，向受击者方向微倾并切至侧看帧，首击/升级冒出 `!` / `...` 反应气泡 |
| **差异化待机与视线跟随** | Claude 优雅微摆、ChatGPT 悬停漂浮、Gemini 偶发双连小跳；鼠标靠近 360px 内轻微跟随前倾；闲置后自动闭眼打瞌睡并飘出 `Z z z` |

## 快速开始

### 1. 纯静态运行（零后端，仅保存本机计数）

直接把 `web/` 目录上传至任意静态托管（GitHub Pages / Cloudflare Pages / Nginx），或本地预览：

```sh
python -m http.server 8000 --bind 127.0.0.1 -d web
```

打开 `http://127.0.0.1:8000/`。纯静态模式下 `data-count-endpoint=""`，只保存访问者当前浏览器的 `我的` 点击数并自动隐藏 `全球` 计数。

### 2. 全栈运行（开启 Node.js 22+ 原生 SQLite 全球计数）

需要 **Node.js >= 22.5.0**（直接调用内置 `node:sqlite`，无需 `npm install`）：

```sh
npm start
```

默认监听 `http://127.0.0.1:8792/`，后端返回首页 HTML 时会自动将 `data-count-endpoint` 注入为 `/api/token-hits`。常用环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `8792` | 监听端口 |
| `PUBLIC_ORIGIN` | `http://<HOST>:<PORT>` | 同源写入校验的精确站点 Origin（线上反向代理后务必设为真实域名，如 `https://your.domain.com`） |
| `DATA_DIR` | `./data` | SQLite 数据库目录（自动生成 `hits.sqlite3` 及 WAL 文件） |

### 3. Docker 与反向代理

```sh
docker build -t ai-cast-tap .
docker run -d --name ai-cast-tap -p 127.0.0.1:8792:8792 -e PUBLIC_ORIGIN=https://your.domain.com -v ./data:/app/data ai-cast-tap
```

若仅需将 `/api/token-hits` 挂载到现有 Nginx 站点下，可参考 [deploy/nginx-location.conf.example](./deploy/nginx-location.conf.example)。

### 4. 嵌入现有页面

可将 `web/` 放到目标站点的 `/tap-widget/` 目录后用 `iframe` 嵌入：

```html
<iframe src="/tap-widget/" title="AI 角色互动台" style="width:100%;min-height:420px;border:0" loading="lazy"></iframe>
```

## 测试

```sh
npm test
```

内置 `node --test` 套件（`tests/tap.test.js`）覆盖严格 CSP、零内联样式与零 `innerHTML` 校验、`>=14px` 字号下限、24 帧状态机转换，以及 `/api/token-hits` 同源检验、UUIDv4 幂等去重、409 冲突拦截和限速规则。

## 角色来源与声明

角色原始形象设计来自 **ZipZipPipe**（[作者 Pixiv 主页](https://www.pixiv.net/users/18604994)）。本项目为非官方、非商业二创互动组件，迁移或二次开发请保留原作者署名，勿将角色立绘素材用于商业用途。
