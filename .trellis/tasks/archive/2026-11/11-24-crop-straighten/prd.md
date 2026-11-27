# 构图：裁切与旋正工具（父任务）

本任务不直接实施，持有源需求、子任务映射、跨子任务契约与验收、以及最终集成评审。实际交付在两个孩子：

| 子任务 | 交付 | 关键门禁 |
| --- | --- | --- |
| `11-24-crop-straighten-geometry` | 任意角度旋正的几何、绘制（主线程 + Worker）、构图编辑器的角度控件与旋转感知交互 | θ=0 时 placement 层逐位相等 |
| `11-24-crop-straighten-auto-level` | 一键自动水平线检测服务与编辑器状态机 | 真实照片误差分布 + 失败场景假阳性为 0 |

**顺序**：子 A 完成并通过其 θ=0 门禁后，子 B 才开工。父任务不 `start`。

## Goal

在现有「调整构图」编辑器里让用户能摆正照片并决定保留哪一块：任意角度旋正（滑杆 + 数值 + 一键自动水平线检测），并把现有拖拽/缩放裁切补成完整工具。成片始终是 135 片门比例并填满片门；135 画幅、模板片边与物理片边的几何和资产不变。

## 背景

- `components/CropEditor.tsx` 已是「调整构图」模式：拖拽平移、滚轮缩放、方向键微调、90° 旋转、重置、取消/完成；视窗比例等于片窗比例，视窗白边框即裁切框。
- 构图模型是 `RenderTransform{focusX, focusY, zoom, quarterTurns}`（`types.ts:54`）。放置由 `createCoverPlacement`（`services/renderTransform.ts:112`）解算，绘制由 `drawImageCoverWithTransform`（`services/filmGeometry.ts:192`）完成，只支持 90° 步进旋转。
- **不存在任意角度旋转**。仓内唯一的角度是 `settings.physicalStraighten`（±5°，界面标签「拉直」，`components/settings/RecipeInspector.tsx:438`），它**旋转的是照片内容本身**（`services/physical135/plan.ts:30-56`、`canvas.ts:309-326`），只在物理片边模式生效。
- **不存在水平线自动检测**，也没有任何图像内容分析。
- 渲染两条路径共享同一份放置与绘制数学（`filmWorker.ts:35` 是 import，不是副本）；光谱后端只接收已定好的片窗矩形，因此旋转必须发生在采样之前。
- `RenderTransform` 只存在于会话内，从不持久化（`.trellis/spec/frontend/state-management.md`），新增字段没有存储迁移成本；但 `createRenderTransformKey`（`services/renderTransform.ts:42`）参与成片有效性判定，新字段必须进 key。

## 已确认的产品决策

1. **成片形状固定为 135 片门比例**（横 3:2 / 竖 2:3）并填满片门。裁切只决定保留照片哪一块；不提供自由比例成片。
2. **旋正空角自动放大补满**，成片内不出现片基空角；裁切框始终限制在旋转后的画面内。
3. **「自动」= 一键检测 + 滑杆微调**，不做多候选选择器。
4. **片边几何与输出尺寸不变**；不改光谱算法、颜色管线、stock 资产与 `physicalStraighten`。
5. 沿用现有「调整构图」编辑器，不新建第二套裁切界面。
6. 全新本地处理：不上传照片、不新增第三方请求或依赖。
7. 不做「外观比例 / 影像限制 / 比例锁定」控件——成片比例固定、裁切框恒等于片门、旋转强制补满，这三项在本产品模型下没有对应语义。这是产品模型决定的省略，不是功能缺失。

## 父任务持有的契约

以下内容两个孩子都必须遵守，具体设计见 `design.md`：

- `RenderTransform.angleDeg`：度、顺时针为正、范围 ±45、默认 0；命名不得复用 `physicalStraighten` 或 `FrameVariation.straightenDegrees`。
- 归一化、钳制、render key、以及成片/长条过期判定必须一起改；**回滚必须整体进退**（见 design.md 第 6 节）。
- transform 只存在于会话内，不得进入 `FilmSettings`、localStorage 或配方。
- 片中角度作用于片窗内的照片内容，不旋转片边、齿孔、帧号。
- 界面命名：构图编辑器内的控件叫「角度」，不得与物理片边的「拉直」混用。

## 跨子任务验收

- **CA1（硬门）**：θ=0 时 `scale / offsetX / offsetY / drawWidth / drawHeight` 与旧公式**逐位相等**（含 `focus=0` 与 `overflow=0` 的 `-0` 情形）。
- **CA2**：θ=0 时输出与改动前一致，口径为**同一条路径、关闭颗粒（grainIntensity=0）、解码后像素、8×8 块均值对比、maxAbs<4**（复用 `tests/e2e/routeComparison.ts` 的既有口径）。**不要求逐像素一致**：颗粒使用未播种的 `Math.random()`（`services/filmTexture.ts:28,63,80-85`），逐像素不可复现。
- **CA3**：主线程与 Worker 在同一 transform 下输出一致，口径同 CA2。
- **CA4**：任意角度下片窗四角都被内容覆盖（用旋转后的局部坐标验证四角，不得沿用 θ=0 的不等式）。
- **CA5**：改变角度使该照片的单张成片与长条过期（key 含 `angleDeg`）；`angleDeg≠0` 时 key 必须随角度变化。
- **CA6**：构图编辑器内不存在可访问名为「拉直」的控件；物理片边区块仍只有「拉直」（`RecipeInspector.tsx:438-439`）。
- **CA7**：design.md 第 7 节的文档同步清单逐项完成，或明确说明该项无需改动。
- **CA8（集成）**：两子任务合并后 `npm run check`、`npm run test:e2e`、`git diff --check` 通过；全页面只有一处 `NNN%` 文本节点；390px 布局无横向溢出且「完成」可达。

## Out of Scope

- 自由比例成片（1:1、4:5、16:9 等）。
- 片门/片边随裁切比例重画，改动模板与物理片边资产。
- 前景/背景分离、水平与竖直同时校正、透视/梯形校正。
- 修改光谱算法、颜色管线、stock 资源或 `physicalStraighten`。
- 上传、遥测或第三方处理；自动检测引入外部依赖或网络请求。
- 修复 `physicalStraighten≠0` 时编辑器预览不显示该旋转的既有差异（另立任务）。

## Risks / Deferred

- **EXIF 方向**：已核实并实测，见 `evidence/exif-direction-engines.md`；处置为零代码方案 1，但 Safari <16.4 与 iOS 真机未覆盖。
- **`physicalStraighten` 与角度的合成**：physics 模式下成片会再被该参数倾斜一次，因此当它非 0 时「自动」不保证成片水平线绝对水平。语义与处理见 design.md 第 5.6 节，必须写明而不是留隐式行为。
- **自动检测可靠性**：远景、纯天空、强垂直结构、低对比可能给出错误建议。缓解见子 B 的判据与夹具要求。
- **未验证项**：真实 GPU、真机与生产环境沿用既有发布门禁，不在本任务声称通过。
