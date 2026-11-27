# 子任务 A：旋转几何与构图界面

父任务：`../11-24-crop-straighten`。**共享契约、几何公式、绘制与交互换算的规范都在父任务的 `design.md`**，本文只写本子任务的交付、验收与边界。

## Goal

把任意角度旋正落到几何、绘制与编辑器界面上：θ=0 时与现有实现等价（placement 层逐位相等），θ≠0 时片窗被内容完全覆盖，且拖拽/滚轮/方向键在旋转后仍然跟手。**不含**自动水平线检测（子 B）。

## Requirements

### R1 契约与几何
- `RenderTransform.angleDeg`、`normalizeRenderTransform`、`DEFAULT_RENDER_TRANSFORM`、`createRenderTransformKey` 按父任务 design.md 第 2 节落地。
- `createCoverPlacement` 按父任务 design.md 第 3 节通用化，并**删除** `overflowX === 0 || focus.x === 0 ? 0 : ...` 守卫、加入 0 归一化以避免 `-0`。
- `changeZoomPreservingPoint` / `changeZoomPreservingView` 的反解加入 `biasX/biasY`。
- `CoverPlacement` 暴露 `overflowX/overflowY/biasX/biasY/angleDeg/gateBoxWidth/gateBoxHeight`。

### R2 绘制
- 在主线程与 Worker 共用的绘制函数里按父任务 design.md 第 4 节插入旋转，绕**片门矩形中心**（带 `dx/dy`），插入点位于 clip 之后、offset 平移之前。
- 旋转只作用于片窗内的照片内容；片边、齿孔、帧号不受影响。

### R3 编辑器界面
- 「调整构图」编辑器新增：角度滑杆（±45，`step=0.01`）、角度数值输入、重置。
- **缩放读出**：现有 `CropEditor.tsx:209` 的 `<output>` 必须**替换**为有效缩放（覆盖系数 × zoom），或改用不同格式。全页面只能存在一处 `NNN%` 文本，否则 `frontend-redesign.spec.ts:784-786` 的 strict 断言会红。旋转自动补满后画面已被放大，读数必须如实反映，不得显示 100%。
- 角度写入 `transform.angleDeg` 前量化到 0.01°，与滑杆原生 step 吸附一致，避免"数值与滑杆同步"出现约 0.003 的分歧。
- 重置口径：角度归 0、`focusX/focusY` 归 0.5、`zoom` 归 1，**保留 `quarterTurns`**；可见文案与可访问名用"重置位置与角度"。
- 为子 B 的「自动」按钮预留位置，并定义 390px 下的堆叠/折叠策略；「完成」在任何断点都必须可达。
- 不新增解释性文案段落。

### R4 交互（旋转感知）
- 拖拽、方向键、滚轮锚点按父任务 design.md 第 5 节做 −θ 换算；`canPan` 与拖拽除数改用 `placement.overflowX/overflowY`。
- `changeZoomPreservingView`（缩放滑杆）**不要改**：它锚在片窗中心，正是旋转不动点。
- 无溢出的轴不可平移，界面不得表现为"能拖却没反应"。

### R5 无障碍
- 三个控件的可访问名必须唯一且不与既有控件混淆（尤其不得含「拉直」，也不得与「自动（优先 GPU）」这类既有选项撞名）。
- 角度滑杆：`aria-valuetext` 带"度"单位。±45 配合 0.01 步进约 9000 档，**方向键逐档不可用**，必须提供粗调（PageUp/PageDown 或 Shift+方向键，步进 ≥1°）并在可访问名里说明。
- 角度数值输入：显式 `type="number"` 与 `min/max/step`，非法输入不得写入 transform。
- live region：**不得**把角度滑杆或数值输入本身设为 live；现有 `CropEditor.tsx:209` 的 `<output aria-live="polite">` 会随每 0.01 步重复播报，需重新指定播报策略（例如只在提交/重置时播报）。
- 键盘可完成全流程，焦点可见，触控目标 ≥44px。

## Acceptance Criteria

- [x] AC1：θ=0 时 `scale/offsetX/offsetY/drawWidth/drawHeight` 与旧公式逐位相等，含 `focus=0` 与 `overflow=0` 的 `-0` 情形（CA1，硬门）。
- [x] AC2：θ=0 时单张与长条输出与改动前一致，口径为同路径、`grainIntensity=0`、解码后像素、8×8 块、`maxAbs<4`（CA2）。
- [x] AC3：主线程与 Worker 在同一 transform 下一致，口径同 AC2（CA3）。
- [x] AC4：多个角度（≥3 个，含一个负角与一个接近边界角）下片窗四角都被内容覆盖，用旋转后局部坐标验证（CA4）。
- [x] AC5：改变角度使该照片的单张成片与长条过期；`angleDeg≠0` 时 render key 随角度变化（CA5）。
- [x] AC6：θ≠0 时拖拽跟手（设备位移与画面位移方向一致，容差内）、滚轮锚点保持；θ=0 时三者与改动前行为一致。
- [x] AC7：无溢出轴上不可平移，且界面不出现"能拖却没反应"。
- [x] AC8：角度滑杆/数值输入/重置的键盘、触控、可访问名、`aria-valuetext`、粗调满足 R5。
- [x] AC9：全页面只有一处 `NNN%` 文本；390px 无横向溢出且「完成」可达；`data-crop-*` 契约不变。
- [x] AC10：`npm run check`、`npm run test:e2e`、`git diff --check` 通过；父任务 design.md 第 7 节的文档清单逐项处理完毕（无需改动的要明说）。

## Out of Scope

- 自动水平线检测与「自动」按钮的状态机（子 B）。
- 自由比例成片、`physicalStraighten` 语义变更、修复 `physicalStraighten≠0` 时预览不显示该旋转的既有差异。
- 卡片式裁切框手柄：裁切框恒等于片门，8 手柄与"拖照片 + 缩放"语义等价，不另做。

## Risks / Deferred

- 既有 `tests/renderTransform.test.ts` 的精确 `toEqual` 与 `toBe(0)` 必须手工更新——编译器不会报错，会在 vitest 里运行期失败。
- 390px footer 增行后的堆叠是实测项，不能只靠推断。
- 真实 GPU 与真机不在本任务能力范围内。
