# FilmFrame

FilmFrame 是一间运行在浏览器里的数字暗房。它把本地照片排成接触印样，为单张照片或整卷长条生成 35mm（135）胶片边框，并在当前设备完成裁切、渲染与导出。

照片不会上传到 FilmFrame 服务。刷新或关闭页面后，照片和处理结果不会保留；胶片设置与本地配方会保存在浏览器中。生产部署可以启用服务端邀请码门禁，但鉴权服务只处理邀请码哈希与会话状态，不接触照片。

[![React 19](https://img.shields.io/badge/React-19-149eca?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff?logo=vite)](https://vite.dev/)
[![Local processing](https://img.shields.io/badge/image_processing-local-2f855a)](#隐私与数据边界)

## 当前能力

### 片边方式与画幅样式

- 提供 29 款胶片选择；16 套历史 PNG 模板和齿孔蒙版供模板片边使用，其余型号使用标明兼容性的程序化片边。
- 支持物理片边、模板片边与经典边框。物理片边的光谱显影仅对通过能力检查的型号开放；Provia 100F、Velvia 100、Kodachrome 64、Acros II 没有经验证的物理片边定义，界面禁用其物理片边，只保留模板片边。
- 默认使用 Gold 200 光谱成像与物理片边。旧偏好和旧配方中的经典边框会在支持光谱的胶片上迁移为模板片边。
- 物理片边与模板片边都支持连续长条；光谱成像在长条中按帧显影，并与单张共用同一个长条级光谱会话。
- 支持光谱的 24 款胶片固定为 135 画幅；ColorPlus 200、Pro Image 100、Superia 400、T-Max 400 和 P3200 仍可选择经典边框。
- 经典边框使用 Canvas 程序化绘制，可调整文字、日期、边框和齿孔。
- 帧号颜色与 135 画幅齿孔颜色可以全局自定义，也可以恢复为原片效果。
- 扫描输出可保留自定义背景色，也可以只保留底片主体。

### 选片与冲洗

- 支持 JPG、PNG、WebP，以及静态 HEIC/HEIF；既可选择文件，也可拖入工作区。
- HEIC/HEIF 会在当前浏览器会话中转换为 JPEG 后进入同一套预览与冲洗流程，不会上传；当前只取单个主静态画面，不处理 Live Photo、视频或多帧导出。
- 接触印样支持排序、逐张入选、全部入选、清空入选和一键删除整卷。
- 只冲洗待处理或设置已变化的照片，失败项可单独重试。
- 冲洗期间可以停止后续任务，已完成的结果会保留。
- 大尺寸或高内存压力批次会在渲染前给出提示或阻止危险操作。
- 管理员可以把单个 Canvas 的 RGBA 准入预算设为 `128–6144 MiB`，默认值为 `6144 MiB`；这不是上传文件大小限制，也不保证浏览器一定能完成分配。

### 构图与预览

- 在固定胶片窗口内拖动照片，使用滚轮或滑杆进行 100% 至 300% 缩放。
- 支持 90 度旋转、重置、取消与应用构图。
- 原图与成片可快速切换，设置变化后会生成本地即时预览。
- 构图只在确认后写入当前照片，取消不会改变正式结果。

### 导出

- 单张输出支持 JPEG 与 PNG。
- 多张单幅成片可按当前顺序打包为 ZIP。
- 连底长条按入选顺序生成，可直接预览和下载。
- 只有与当前设置和构图匹配的结果可以下载，旧结果会标记为待更新。

### 空暗房

- 空工作区使用连续滚动的 135 胶片作为背景，画幅保持 36:24（3:2）。
- 胶片动画在悬停、键盘聚焦和拖入文件时暂停，并遵守 `prefers-reduced-motion`。
- 片轨照片默认使用随应用发布的 12 张公共领域纪实摄影；空暗房可见时会尝试从 Wikimedia Commons 换一批人工审核过的版本，失败或超时则继续使用本地照片。
- 摄影名言来自人工审核的本地快照，每 24 小时自动更换；浏览器不会为轮换实时请求第三方接口。

## 支持的胶片

| 品牌 / 系列 | 型号 |
| --- | --- |
| Kodak Portra | 160、400、800、800 Push 1、800 Push 2 |
| Kodak 彩色负片 | Gold 200、Ultramax 400、ColorPlus 200、Pro Image 100、Ektar 100 |
| Kodak 反转片 | Ektachrome E100、Kodachrome 64 |
| Kodak 黑白片 | Tri-X 400、T-Max 100、T-Max 400、T-Max P3200 |
| Fujifilm | Superia 400、C200、X-Tra 400、Pro 400H、Acros II、Provia 100F、Velvia 100 |
| Kodak Vision3 | 50D、200T、250D、500T |
| CineStill | 800T |
| Ilford | HP5 Plus |

其中 24 款提供光谱成像。ColorPlus 200、Pro Image 100、Superia 400、T-Max 400 和 P3200 保留经典色彩，不以其他型号的光谱数据替代。CineStill、反转片和黑白片的光谱成像使用兼容片边；Pro 400H 的物理片边使用 X-Tra 兼容布局，不代表实测 Pro 400H 扫描。

## 快速开始

环境要求：Node.js 20 或更高版本。

```bash
git clone https://github.com/Zeno-cc/FilmFrame.git
cd FilmFrame
npm ci
npm run dev
```

Vite 默认输出本地访问地址。若需要固定到项目常用端口：

```bash
npm run dev -- --host 127.0.0.1 --port 5174
```

## 使用流程

1. 添加 JPG、PNG、WebP、HEIC 或 HEIF 照片。
2. 在接触印样中排序并选择需要冲洗的照片。
3. 在暗房配方中选择胶片、片边方式，以及输出设置。
4. 需要时打开单张预览调整构图。
5. 生成单张成片或连续胶片长条。
6. 下载单图、长条，或把当前有效成片打包为 ZIP。

桌面端使用右侧暗房配方面板；平板使用侧边抽屉；手机使用底部设置面板和固定操作栏。

## 常用命令

```bash
npm run dev          # 启动 Vite 开发服务器
npm run typecheck    # TypeScript 类型检查
npm test             # 运行 Vitest 单元测试
npm run test:e2e     # 运行 Playwright 浏览器测试
npm run check        # 单元测试 + 光谱数值校验 + 类型检查 + 生产构建
npm run check:access # 鉴权服务测试 + 类型检查 + 构建
npm run check:all    # 前端与鉴权服务完整检查
npm run check:release # 完整 pre-tag 发布门禁
npm run build        # 构建 dist 静态站点
npm run preview      # 本地预览生产构建
npm run sync:quotes  # 从 Wikiquote 生成待人工审核的名言候选
npm run verify:deployment # 校验 Compose、OpenResty 边界与可选线上探针
```

`sync:quotes` 只生成 `generated/` 下的候选文件，不会自动覆盖应用使用的审核快照。

## 技术结构

```text
Cloudflare / OpenResty
  -> 服务端邀请码与会话检查
  -> 通过后分发 React 静态应用
      -> App 工作流与页面状态
      -> Canvas / Worker 本地图像处理
      -> Blob URL 预览、下载与 ZIP

独立管理域名
  -> Cloudflare Access：白名单 Google + Independent MFA Passkey
  -> 鉴权服务验证 Access JWT
  -> 生成、查看和撤销邀请码
```

- React 19 + TypeScript + Vite 6
- Tailwind CSS 4 + 项目语义化 CSS token
- Canvas / OffscreenCanvas 图像合成
- 光谱成像与 WebGL2 / CPU 后端，按型号延迟加载光谱资源
- Web Worker 可选渲染路径
- `exif-js` 本地读取拍摄日期
- `heic-to/csp` 1.5.2 按首次 HEIC/HEIF 导入延迟加载并在本地转换静态画面；该依赖体积较大（npm 解包约 24.4 MB），许可证为 LGPL-3.0
- Express 5 + SQLite 邀请码与服务端会话
- Cloudflare Access JWT 源站校验
- Vitest 单元测试与 Playwright 浏览器测试

关键文档：

- [产品工作流](docs/project/product-workflows.md)
- [系统架构](docs/project/architecture.md)
- [渲染实现](docs/project/rendering.md)
- [工程与部署](docs/project/engineering.md)
- [风险与排障](docs/project/operations-and-risks.md)

## 隐私与数据边界

应用没有普通用户账户、图片上传接口、云同步或遥测。用户照片只通过浏览器 `File`、Canvas、Worker 和 Blob URL 在当前页面会话中流转。HEIC/HEIF 转换同样发生在页面内；首次使用只加载同源发布的转换代码，不会把照片发送给转换服务。

可选的生产门禁使用 SQLite 保存邀请码与会话 token 的 SHA-256 哈希、有效期和撤销状态。数据库不保存邀请码明文、照片、EXIF、胶片设置或渲染结果。

运行时网络请求只有两类。第一类是同源静态素材，例如 135 画幅模板和齿孔蒙版，以及受邀请码会话保护的 `/api/runtime-config`；该配置接口只返回当前 Canvas 准入预算，不包含照片、管理员身份或邀请码信息。第二类是空暗房的公共摄影轮换：页面在空工作区可见时请求 `commons.wikimedia.org` 的公开接口并下载被选中照片的缩略图。这类请求只使用固定主机、`credentials: omit` 和 `no-referrer`，不带 Cookie、来源页或任何用户数据，请求失败时回退到随应用发布的本地照片；照片本身不会进入这条链路。摄影名言来自随应用发布的审核快照；只有用户主动点击出处链接时才会打开 Wikiquote。

## 测试

提交前建议运行：

```bash
npm ci
npm --prefix server/access ci
npm run check:all
npm run test:e2e
git diff --check
```

当前测试覆盖上传校验、设置与配方存储、构图几何、批次准入、运行时 Canvas 预算、结果失效、Worker 生命周期、135 画幅素材、齿孔蒙版、空暗房响应式布局，以及从上传到冲洗、预览和导出的关键浏览器流程。

## 部署

不启用访问控制时，`dist/` 仍可部署到任意静态文件服务器。需要不可由前端状态绕过的邀请码门禁时，必须使用仓库中的 Compose 与 OpenResty 反代方案；纯静态托管不能形成权限边界。

| 配置项 | 值 |
| --- | --- |
| 前端 Node.js | `>=20` |
| 鉴权服务 Node.js | `22 LTS` |
| 静态容器 | `127.0.0.1:18082` |
| 鉴权容器 | `127.0.0.1:18083` |
| 持久化 | SQLite named volume |
| 配置模板 | `.env.example` |
| OpenResty 模板 | `ops/openresty/` |

```bash
cp .env.example .env
# 填写 Cloudflare Access team domain、管理应用 audience 和管理员邮箱
docker compose up -d --build
npm run verify:deployment -- --live
```

生产切换前还必须配置 Cloudflare Access 的精确管理员邮箱、Google 登录方式与 Independent MFA WebAuthn，清理旧缓存，并把两个 OpenResty 示例合并到对应的 1Panel 站点。任何 Google Client Secret 都只能保存在 Google/Cloudflare 配置中，不能写入 `.env` 或仓库。

## 浏览器兼容性

| 浏览器路径 | 自动化范围 | 发布证据 |
| --- | --- | --- |
| Chromium / Desktop Chrome | 完整 Playwright 回归 | CI 必须通过 |
| Firefox | 聚焦兼容流程 | CI 必须通过 |
| WebKit / Desktop Safari | 聚焦兼容流程（建议 Safari ≥16.4 以确保 EXIF Blob 方向一致） | CI 必须通过；不能替代真机 iPhone |
| iPhone Safari | 不以桌面模拟替代（建议 iOS ≥16.4） | `v1.3.0` 标签前必须完成脱敏真机烟测 |
| Android Chrome | 不以桌面模拟替代 | `v1.3.0` 标签前必须完成脱敏真机烟测 |

Worker 或 OffscreenCanvas 不可用时，应用会回退到主线程 Canvas。光谱后端 `auto` 可在不适用的 GPU 上使用 CPU；显式选择 WebGL2 时，失败会显示错误。真机流程和内存压力记录方法见 [浏览器与移动端烟测](docs/project/browser-mobile-smoke.md)。

## 许可证

FilmFrame 以 **GPL-3.0-or-later** 发布，完整文本见 [LICENSE](LICENSE)，版权与署名声明见 [NOTICE](NOTICE)。因为本仓库包含 GPL-3.0-or-later 代码和 CC BY-SA 4.0 数据的衍生部分，任何分发构建都必须保留这些条款；每个发行标签所指的提交就是对应的完整源码，构建步骤见上文「快速开始」、`server/access/README.md` 与 `ops/updater/README.md`。

`heic-to` 1.5.2 使用 LGPL-3.0-or-later，以未修改的独立模块形式随包分发，许可文本保留在 `ops/provenance/licenses/`。

仍有 4 项上游数据来源未获得权利核实（Hanatos 光谱上采样常量、两个继承该常量的派生表、以及 CineStill 空间模型的独立数值验证）：owner 于 2026-11-20 决定在有记录的风险接受前提下分发，`npm run verify:provenance` 会持续列出这些条目。逐项状态、保留的许可文本与修改记录见 [来源与分发清单](ops/provenance/README.md) 与 [NOTICE](NOTICE)。
