# 渲染引擎与图像算法

> 物理/光谱路由补充：2026-11-14。下文历史贴图与经典路径的详细记录核验于 2026-08-05；它们不是全部渲染模式的统一描述。

## 光谱与物理片边

当前默认使用 Gold 200 光谱成像与物理 135。`services/spectral/stockRegistry.ts` 选择型号及其资源，`services/physical135/capability.ts` 决定物理光谱能力，`services/physical135/` 负责几何、材质和连续长条。光谱模块与资源按需加载，支持 CPU 与 WebGL2；`auto` 可以选择 CPU，显式 WebGL2 的失败必须报错。

物理片门与贴图片窗尺寸不同，不能复用贴图几何作为物理裁切标准。物理长条连续展开，不使用下文贴图路径的四帧换行。贴图长条同样支持光谱：每帧在片窗区域显影后再叠加颗粒与片边；模板长条在一次任务内共享一个长条级光谱会话，只加载一次 stock pipeline 并只创建一个后端，`finally` 释放。仅在胶片无光谱资源、非 135 渲染模式或 `useFilmOverlayTemplate === false` 时才报错，不静默退回经典色彩。CineStill、反转片和黑白片不具备已验收的物理光谱齿孔路径。

旧偏好与旧配方保留原渲染选择。精确的资源身份、色彩空间、行跨度、连续材质、资源释放和 Worker/主线程验证契约见 [光谱渲染规范](../../.trellis/spec/frontend/spectral-rendering.md)。下文的 Gold 字节色彩变换、随机片基和模板尺寸适用于经典色彩及历史贴图路径，不能用于解释光谱成像。

## 路由决策

UI 先决定 `OutputMode`，渲染门面再按能力与 `FrameRenderMode` 决定线程：

```text
single
  classic -> classic frame
  real135 -> registered template (Gold layered, other stocks flattened), fallback programmatic

strip
  classic -> classic strip
  real135 -> Gold continuous strip or complete flattened-template frames
```

classic 当前固定主线程，避免其两套实现的已知差异影响用户。16 款已注册 135 画幅模板在能力满足时都进入 Worker：Gold 200 使用分层专用路径，其余 15 款使用共享模板几何的扁平 overlay 路径；Worker 不可用或执行失败时由 client 回退完整主线程引擎。

## 135 物理模型

`PHYS_135`：

| 常量 | 值 |
| --- | --- |
| 片宽 | 35 mm |
| 画幅 | 36 x 24 mm |
| 帧进给 | 38 mm |
| 每帧齿孔 | 8 |
| 齿孔节距 | 4.75 mm |
| 齿孔尺寸 | 2.8 x 2.0 mm |
| rebate | 5.5 mm |

`create135LandscapeLayout(targetImageWidthPx)` 用 `target / 36` 得到 px/mm，生成传统上下齿孔布局。当前生产的程序化单张主要用 `create135SidePerforationLayout()`：左右各 3 mm rail、上下各 2 mm rebate、每侧 8 孔。前一个布局当前主要由测试覆盖，不要误以为两个都在主路径使用。

## 模板几何契约

已注册的 16 款 135 画幅模板都必须维持 1307 x 1203。片窗坐标：

```text
x = 92
y = 211
w = 1123
h = 800
```

`createKodakGoldOverlayLayout(targetImageWidthPx)` 是当前共用的模板几何函数，按 `target / (1123/1307)` 反推整张胶片尺寸，再使用归一化坐标计算片窗。替换图片但不保持同一尺寸和开窗会导致照片、mask、片基和帧号全部错位。

当前运行时资产：

| 文件 | 尺寸 | 角色 |
| --- | --- | --- |
| `film-base.png` | 1307x1203 RGBA | 分层片基 |
| `aperture-mask-derived.png` | 1307x1203 grayscale | 片窗亮度 alpha mask |
| `aperture-shadow-derived.png` | 1307x1203 RGBA | 当前不加载、不绘制 |
| `kodak-gold-200.png` | 1307x1203 RGBA | legacy 单图模板 fallback |
| `kodak-portra-160.png` | 1307x1203 RGB | Portra 160 单图与长条扁平模板 |
| `kodak-portra-400.png` | 1307x1203 RGB | Portra 400 单图与长条扁平模板 |
| `kodak-ektar-100.png` | 1307x1203 RGB | Ektar 100 单图与长条扁平模板 |
| `kodak-portra-800.png` | 1307x1203 RGB | Portra 800 单图与长条扁平模板 |
| `kodak-ultramax-400.png` | 1307x1203 RGB | Ultramax 400 单图与长条扁平模板 |
| `kodak-colorplus-200.png` | 1307x1203 RGB | ColorPlus 200 单图与长条扁平模板 |
| `kodak-pro-image-100.png` | 1307x1203 RGB | Pro Image 100 单图与长条扁平模板 |
| `kodak-ektachrome-e100.png` | 1307x1203 RGB | Ektachrome E100 单图与长条扁平模板 |
| `kodak-tri-x-400.png` | 1307x1203 RGB | Tri-X 400 单图与长条扁平模板 |
| `kodak-tmax-100.png` | 1307x1203 RGB | T-Max 100 单图与长条扁平模板 |
| `kodak-tmax-400.png` | 1307x1203 RGB | T-Max 400 单图与长条扁平模板 |
| `kodak-tmax-p3200.png` | 1307x1203 RGB | T-Max P3200 单图与长条扁平模板 |
| `fuji-superia-400.png` | 1307x1203 RGB | Fuji Superia 400 单图与长条扁平模板 |
| `cinestill-800t.png` | 1307x1203 RGB | CineStill 800T 单图与长条扁平模板 |
| `ilford-hp5-plus.png` | 1307x1203 RGB | Ilford HP5 Plus 单图与长条扁平模板 |

`aperture-mask.png`、`aperture-shadow.png`、`aperture-shadow-clean.png`、`aperture-shadow-cutout.png` 是未被生产渲染引用的素材处理过程文件，现归档于 `docs/asset-sources/`，不随网页发布。保留来源摘要及原有权利审核，不把归档视为清权或删除历史证据。`aperture-shadow-derived.png` 与活跃分层素材仍保留在原路径。

## 135 画幅单张主线程路径

`processImage()` 在 `frameRenderMode=real135` 时先查询 `REAL135_TEMPLATE_URLS`。Gold 200 进入分层模板路径：

1. 加载分层素材 Promise；成功值在模块内缓存，失败会清空缓存以允许重试。
2. 加载用户图片。
3. 根据 processing mode 选择片窗宽度。
4. 创建模板比例画布和独立 emulsion canvas。
5. 将照片 center-cover 到片窗；竖图先旋转。
6. 光谱模式在片窗区域执行光谱显影；经典色彩对 Gold 200 应用 `applyGold200Look()`。
7. 在照片区域叠加颗粒。
8. 把 grayscale mask 的 RGB 亮度转换为 alpha。
9. 用 `destination-in` 把 emulsion 裁进片窗。
10. 绘制片基、动态帧号；shadow 当前禁用。
11. 可选合成到 4:3 扫描底板。
12. 若源图为竖图，把最终单张成片逆时针旋回。
13. 导出 JPEG/PNG Blob URL。

分层加载失败后，经典色彩先尝试 Gold legacy overlay；再失败才调用程序化 `processImageReal135()`。光谱模式保持分层素材错误并交回主线程，避免同一请求静默改用另一种模板。其余 15 款胶片直接加载注册表中的扁平模板，按同一片窗几何绘制照片、颗粒和动态帧号，再覆盖模板；四条模板边带严格止于片窗边界，不得把素材中的不透明黑色片窗向照片内重叠，否则缩放后会形成可见黑框。模板加载失败时经典色彩同样回退程序化渲染，光谱模式则报错。当前 16 种 `FilmType` 均已注册。

## Worker 真实单张路径

Worker 用 `createImageBitmap(file)` 解码原图，用 `fetch()` + `createImageBitmap(blob)` 读取同源资产，用 `OffscreenCanvas.convertToBlob()` 导出。成功返回 Blob，而不是 URL。overlay 与齿孔 mask 从共享注册表解析，并按 URL 缓存 `ImageBitmap`；失败会移除缓存项以允许下次重试。

Gold 200 结构与主线程分层路径相同。其余 15 款复用 `createKodakGoldOverlayLayout()`、`drawKodakGoldOverlayLayer()`、共享 cover、颗粒、齿孔 mask 和模板帧号函数，四条 overlay 边带与主线程保持同一片窗边界。

Worker 若缺资产或任一步报错，不在 Worker 内执行 legacy 模板 fallback，而是把错误回主线程；client 随后让完整主线程引擎重新处理。

## 照片 cover 与旋转

普通 cover 由共享 `RenderTransform` 控制。每张图片默认 `{focusX:0.5, focusY:0.5, zoom:1, quarterTurns:0, angleDeg:0}`，因此与旧居中 cover 等价。`focusX/focusY` 是 `[0,1]` 连续位置，`zoom` 是 `[1,3]` 的 cover 基准倍率，`quarterTurns` 为 `0..3` 的四分之一圈旋转，`angleDeg` 为 `[-45, 45]` 度的连续旋正角度（顺时针为正，默认 0）；旧 transform 缺少 zoom 时自动补 1，缺少 angleDeg 时自动补 0。

构图编辑器的「角度」是每张照片的 `RenderTransform.angleDeg`，以未应用扫描旋转的片门为基准。物理片边设置中的「拉直」是独立的 `FilmSettings.physicalStraighten`（±5°，顺时针为正）。物理 135 的单张与长条渲染先按「拉直」旋转片门并裁切，再在已旋转的片门内按「角度」旋转照片。照片的连续倾角是两者的带符号之和。构图编辑器预览显示照片相对原片门的角度，临时冲洗预览和正式成片都应用两者。因此，构图预览中的水平线在应用非零「拉直」后会随片门倾斜。

`createCoverPlacement()` 在启用 135 画幅自动旋入时，先根据照片经用户 `quarterTurns` 旋转后的宽高和片窗宽高决定是否自动旋入。随后按 `angleDeg` 计算旋转片门的外接框（`gateBoxWidth` / `gateBoxHeight`），用外接框和应用用户旋转及自动旋入后的照片宽高求最小覆盖倍率，再应用用户缩放。函数根据覆盖几何计算 `biasX/biasY` 和 `overflowX/overflowY`，再结合映射后的构图位置计算有界偏移。主线程与 Worker 使用同一 placement，旋转自动放大补满，拖动和缩放不会暴露空白。

启用自动旋入时，下面的 `sourceWidth` 和 `sourceHeight` 是应用用户 `quarterTurns` 后的照片宽高：

```text
sourceHeight > sourceWidth && frameWidth > frameHeight
```

满足时：

- 片窗内顺时针 `Math.PI / 2`；
- 自动旋入后交换上述宽高，再计算 cover；
- 单张输出最后只恢复自动旋入的角度，不撤销用户旋转。

用户通过 `CropEditor` 在本地草稿中拖动照片、连续缩放、角度旋正、旋转或重置。点击完成后才把一次 normalized transform 写回 `ImageItem` 并触发即时胶片预览，pointermove 不运行昂贵 renderer。EXIF orientation 处置目标为 Safari ≥16.4。

裁切片窗不能直接使用原图比例。已注册的真实模板使用实际 `1123/800` aperture；竖向用户视图取其倒数。classic 的片窗跟随用户旋转后的原图比例。`getVisibleFrameAspect()` 统一这条 UI 几何契约，避免 4:3、16:9 原图在编辑器与成片之间发生隐形二次裁切。

## 分辨率策略

单帧物理光谱渲染在 CPU 后端上实测约 12-65 秒（preview 级片窗），因此多帧物理光谱长条只在具备硬件 WebGL2 后端的设备上可用：五帧长条会超过 Worker 的 120 秒请求预算（`services/filmWorkerClient.ts` 的 `DEFAULT_WORKER_TIMEOUT_MS`），超时后不发布半条，只报告失败。`auto` 后端在软件渲染器上回退 CPU，此时长条应改用模板片边或减少帧数。

| 模式 | 片窗宽度 |
| --- | --- |
| 真实单张 preview | 1200 |
| 真实单张 high | `max(1800, min(sourceWidth, 3600))` |
| 真实长条 preview | 每帧 900 |
| 真实长条 high | 每帧 1400 |

高质量模式会把小于 1800 宽的源图放大。所有单张和长条画布创建前统一检查 32767 最大边长和管理员配置的单 Canvas RGBA 预算；预算范围为 `128–6144 MiB`，默认 `6144 MiB`。超限时必须在分配画布前失败。

The Canvas budget is one admission guardrail, not an upload limit or a browser capability guarantee. The following measurements remain independent:

| Measurement | Contract |
| --- | --- |
| Upload bytes | Warning at 25 MiB; unchanged by the administrator setting |
| Decoded source | `width * height * 4` estimated RGBA bytes |
| Batch working set | Decoded source estimate times the processing multiplier, plus strip output |
| Single Canvas | 32,767 px edge and configured 128–6,144 MiB RGBA ceiling |
| ZIP input | Warning at 192 MiB and block above 256 MiB |

At startup, `runtimeConfig.ts` reads the same-origin, invitation-session-protected `/api/runtime-config` response and converts whole MiB to exact `RenderBudgetLimits`. Invalid or unavailable configuration is recoverable and remains bounded by the compiled 6144 MiB default. A saved administrator change applies only after the application is opened again or refreshed.

`canvasRuntime.ts` owns main-thread DOM Canvas mechanics: image loading, Canvas-to-Blob/Object URL export, output rotation/orientation restoration, and the coupled luminance-to-alpha mask conversion. `filmEngine.ts` retains film policy, drawing order, templates, texture, markings, and the stable public rendering facade. The Worker keeps its separate `OffscreenCanvas` implementation.

## Gold 200 色彩

`applyGold200Look()` 逐像素执行：

- 红：`r * 1.045 + 3`；
- 绿：`g * 1.015 + 1`；
- 蓝：`b * 0.965`；
- 各通道做轻微绕 0.5 中心的软对比；
- 归一化值超过 0.72 的高光按 0.82 压缩；
- 最后 clamp 到 0-255。

这是 sRGB 字节空间的直接处理，没有色彩管理、ICC、线性光转换或广色域策略。

## 纹理与非确定性

- 主线程真实颗粒使用缓存的 256x256 高斯噪声 canvas，overlay 混合并随机偏移。
- Worker 有独立的颗粒实现。
- 程序化片基会随机绘制扫描线、灰尘、划痕和树脂颗粒。
- 部分 DX-like blocks 的 alpha 随机。

由于没有 seed，视觉回归应使用容差/结构性断言，或先把随机源可注入化。

## 经典单张

主线程使用原图宽高确定横图/竖图：

- 横图上下扩边，竖图左右扩边；
- 边宽约为长边乘 `borderSize / 100`；
- 原图绘于中心；
- 按预设绘制齿孔、型号/自定义文字、帧号和可选日期；
- `dateOverride` 优先于手填日期；
- 输出格式与质量直接传给 `canvas.toBlob()`。

Worker 文件仍保留对应实现，但 client 不再把 classic 路由给 Worker；重新启用前必须先完成标记、尺寸和旋转契约对齐。

## 135 画幅长条

Gold 200 使用 `createKodakGoldStripLayout(target, count, 4)`：

- 最多 4 帧一行；
- `frameGap = round(imageW * 0.065)`；
- `frameStride = imageW + frameGap`；
- 行距为单模板高的约 8%；
- 外边距为单模板宽的约 3.5%；
- 最后一行可以少于 4 帧，但总宽仍按第一行最大列数。

主线程先为每一行画连续片基，再逐帧加载图片、cover、Gold 色彩、颗粒和文字。Worker 同样程序化绘制连续片基，不读取分层 PNG。

其余 15 款胶片使用 `createFilmTemplateStripLayout(target, count, 4)`，逐帧保留完整的扁平模板和片边，并让相邻模板边缘直接相接，不额外添加帧间空隙；照片、颗粒和动态帧号在各自模板内绘制。主线程与 Worker 使用同一布局和绘制 helper。

旧版 `getKodakGoldStripSegment()` 没有生产调用，且它的分段算法与真实布局契约不一致，已经连同失真断言删除。当前几何测试覆盖实际使用的 strip layout、旋转和帧号契约。

## 经典长条差异

主线程经典长条：每行最多 6，固定条带高度 1600，并绘制完整边框、齿孔和文字；帧号统一通过 `getFrameNumberForIndex()` 按 24/36 卷长循环。

Worker 文件中的旧 classic 长条仍为 1200 高且绘制简化，但当前路由策略禁用它。长期方案是共享 RenderPlan/绘制契约，而不是再次复制常量。

## 4:3 扫描底板

以胶片宽为初始输出宽，高为 `width * 3/4`；若胶片高度加 5.5% 上下 padding 后放不下，则先扩高，再按 4:3 扩宽。底色 `#e8e3d8`，叠加轻微径向明暗渐变，胶片居中。原先阴影已经移除。

## 导出契约

- 主线程 `canvas.toBlob(type, quality)` -> Object URL。
- Worker `convertToBlob({type, quality})` -> Blob -> 主线程 Object URL。
- PNG 不使用 alpha 的多条路径以不透明 canvas 创建；扫描底板固定不透明。
- 结果记录生成时 MIME 与稳定 settings key；长条 key 还包含有序图片 ID。下载只接受 current 结果，文件扩展名来自 artifact MIME。
