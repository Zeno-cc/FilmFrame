# 执行计划：旋转几何与构图界面

父任务：`../11-24-crop-straighten`。公式与契约见父任务 `design.md`；本子任务实现落点见 `design.md`。

## 阶段 1：契约与几何

- [x] 1.1 `types.ts`：`RenderTransform` 增 `angleDeg?: number`（命名必须是 `angleDeg`）。
- [x] 1.2 `services/renderTransform.ts`：`DEFAULT_RENDER_TRANSFORM` 与 `normalizeRenderTransform` 增 `angleDeg`（±45 钳制、非有限值回落 0）；`createRenderTransformKey` 加入量化后的 `angleDeg`。
- [x] 1.3 `createCoverPlacement` 通用化：加 `gateBoxWidth/gateBoxHeight`、`biasX/biasY`、`overflowX/overflowY`、`angleDeg`；`scale` 与 `offset` 按父任务 design.md 第 3 节；**删除 `overflowX === 0 || focus.x === 0 ? 0 : ...` 守卫**；返回值做 0 归一化以避免 `-0`。
- [x] 1.4 `changeZoomPreservingPoint` / `changeZoomPreservingView`：溢出改读 `placement.overflowX/overflowY`，反解加 `biasX/biasY`。
- [x] 1.5 `tests/renderTransform.test.ts`：三处精确 `toEqual` 补 `angleDeg: 0`；新增 θ=0 逐位相等（含 `focus=0`、`overflow=0` 的 `toBe(0)`）、θ≠0 的 bias 反解、key 含角度。
  - 验证：`npm run check`（vitest + tsc + build）；**CA1 通过才进阶段 2**。

## 阶段 2：绘制

- [x] 2.1 `services/filmGeometry.ts`：在 clip 之后、offset 平移之前插入绕**片门矩形中心**（`dx + gw/2, dy + gh/2`）的旋转，带 `dx/dy`。
- [x] 2.2 确认 θ=0 时两次 translate 为恒等；确认插入点没有被放到 quarterTurns 之后。
- [x] 2.3 记录阶段 0 基线并对齐：θ=0 时单张与长条输出与改动前一致，口径为**同路径、`grainIntensity=0`、解码后像素、8×8 块均值、`maxAbs<4`**（复用 `tests/e2e/routeComparison.ts`）。**不要**用逐像素：颗粒使用未播种的 `Math.random()`（`services/filmTexture.ts:28,63,80-85`），逐像素不可复现。
- [x] 2.4 CA4：多个角度下用旋转后局部坐标断言片窗四角被内容覆盖。
  - 验证：CA2 / CA3 / CA4 全过才进阶段 3。

## 阶段 3：界面

- [x] 3.1 `CropEditor.tsx`：`NormalizedRenderTransform` 字面量补 `angleDeg`（`DEFAULT_POSITION` 无需改，normalize 会补 0）。
- [x] 3.2 预览改为由 placement 生成的 `matrix()` + `transformOrigin: '0 0'`；枢轴为 `(片门中心 − offset)`（见子任务 design.md 第 2 节）。
- [x] 3.3 角度滑杆（±45，`step=0.01`）、角度数值输入、粗调（PageUp/PageDown 5°、Shift+方向键 1°）；写入前量化到 0.01°。
- [x] 3.4 把 `CropEditor.tsx:209` 的 `<output>` **替换**为有效缩放（覆盖系数 × zoom）；确认全页面只有一处 `NNN%` 文本。
- [x] 3.5 「重置位置与角度」：角度归 0、focus 归 0.5、zoom 归 1，保留 `quarterTurns`；文案与可访问名同步。
- [x] 3.6 live 策略：滑杆与输入不做 live；数值读出改为非 live；只在提交/重置时播报。
- [x] 3.7 为子 B 的「自动」按钮预留位置；定义 390px 堆叠策略，保证「完成」可达。
- [x] 3.8 数值读出元素定宽，避免 footer 换行导致 stage 尺寸变化与预览跳动。
  - 验证：Playwright 覆盖键盘操作、390px 无横向溢出、`data-crop-*` 契约、`NNN%` 唯一性（`frontend-redesign.spec.ts:784-786,797-826` 两条既有断言必须仍通过）。

## 阶段 4：交互换算

- [x] 4.1 拖拽（`CropEditor.tsx:173-182`）与方向键（`:149-156`）按 −θ 换算设备位移；除数改读 `placement.overflowX/overflowY`。
- [x] 4.2 滚轮（`:104-125`）锚点绕片窗中心做 −θ 映射。
- [x] 4.3 `canPan`（`:144-147`）改读 placement 溢出量。
- [x] 4.4 `changeZoomPreservingView`（缩放滑杆）**不动**——它锚在片窗中心，即旋转不动点。
  - 验证：θ≠0 拖拽跟手、滚轮锚点保持；θ=0 三者与旧行为一致；无溢出轴不可平移且界面无"能拖却没反应"。

## 阶段 5：收敛

- [x] 5.1 全量：`npm run check`、`npm run test:e2e`、`git diff --check`。
- [x] 5.2 逐条核对本子任务 AC1–AC10，附实际证据（命令输出、块对比数值、角度覆盖断言）。未执行或未通过的标为未验证。
- [x] 5.3 按父任务 design.md 第 7 节的文档清单逐项处理：`docs/project/rendering.md`、`docs/project/product-workflows.md`、`docs/project/file-map.md`、`README.md`、`PRODUCT.md`、`.trellis/spec/frontend/` 三份。无需改动的明说。
- [x] 5.4 记录不可验证项：真实 GPU、真机 iOS Safari、Safari <16.4、生产环境。

## 门禁与回滚

- CA1 不过不进阶段 2；CA2/CA3/CA4 不过不进阶段 3。
- 回滚单位为整体（类型 + normalize + key + 字面量与测试 + 绘制 + 交互换算），不得只退一半，退完重跑 CA1 与 CA5。

## 完成后

把结果交给父任务做集成评审；**子 B 在此之前不得开工**。

最终像素验收见[父任务的 CA2、CA3 记录](../11-24-crop-straighten/evidence/render-pixel-parity.md)。
