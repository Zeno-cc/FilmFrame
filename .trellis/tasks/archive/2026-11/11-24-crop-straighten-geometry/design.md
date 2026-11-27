# 技术设计：旋转几何与构图界面

公式与契约以父任务 `../11-24-crop-straighten/design.md` 为准，本文只补充本子任务的实现落点与易错点。

## 1. 改动文件

| 文件 | 改动 |
| --- | --- |
| `types.ts:54` | `RenderTransform` 增 `angleDeg?: number` |
| `services/renderTransform.ts` | `DEFAULT_RENDER_TRANSFORM`、`normalizeRenderTransform`、`createRenderTransformKey` 增 `angleDeg`；`createCoverPlacement` 通用化（删守卫、加 bias、0 归一化）；`CoverPlacement` 增字段；两处反解加 bias |
| `services/filmGeometry.ts:212` | 在 clip 与 offset 平移之间插入绕片门中心的旋转绘制 |
| `components/CropEditor.tsx` | 角度控件、有效缩放读出、matrix 预览、−θ 交互换算、`canPan`/拖拽除数改读 placement |
| `tests/renderTransform.test.ts` | 补 `angleDeg: 0`；新增 θ=0 逐位、θ≠0 bias 反解、key 含角度的断言 |

`services/filmEngine.ts` 与 `services/filmWorker.ts` 无需各自改动——它们共享 `filmGeometry` 的绘制函数（各只有一处调用：`filmEngine.ts:1166`、`filmWorker.ts:375`）。**但要跑两条路径的对比验证**。

## 2. 预览与渲染同源

`CropEditor.tsx:241-262` 现在用 `left/top` 承载 offset 平移，并手写 90° 旋转串（`imageTransform()` 函数，`CropEditor.tsx:41-48`）。加入任意角后继续手写两种表示必然发散。

改为由同一份 `CoverPlacement` 生成一个 `matrix(a,b,c,d,e,f)`，`<img>` 用 `transformOrigin: '0 0'` 套用。**枢轴易错点**：canvas 端的最终矩阵是 `R_gate(θ)·T(offset)·Q`，而 CSS 已经用 `left/top` 承担了 `T(offset)`，所以 `matrix()` 必须是 `T(−offset)·R_gate(θ)·T(offset)·Q`，等价于绕 `(片门中心 − offset)` 旋转。θ=0 时该矩阵与现有 CSS 结果相同。

若保留 `left/top` 方案，则必须用 `transformOrigin` 表达同一枢轴——两种做法都要用 θ=0、`quarterTurns=0..3` 的截图对比确认与现状一致。

## 3. 交互换算

按父任务 design.md 第 5 节。实现时的顺序是"先换算、再钳制"：

```ts
const localDx = dx * Math.cos(theta) + dy * Math.sin(theta);
const localDy = -dx * Math.sin(theta) + dy * Math.cos(theta);
focusX = clamp(focusX - localDx / overflowX, 0, 1);   // overflowX > 0 时
```

- 拖拽：`dx/dy` 取指针设备位移（`CropEditor.tsx:173-182`），除数改用 `placement.overflowX/overflowY`（现在 `:168-169` 用的是 `drawWidth - viewportSize.width`）。
- 方向键（`:149-156`）：对单位位移做同样换算；粗调（≥1°）由 R5 单独定义。
- 滚轮（`:104-125`）：锚点先绕片窗中心做 −θ 映射再交给 `changeZoomPreservingPoint`，因为该函数内部在未旋转的放置空间里求源点。
- `canPan`（`:144-147`）与拖拽除数一律读 placement 暴露的溢出量。

## 4. 无障碍与响应式实现要点

- 角度滑杆：`aria-label="角度"`、`aria-valuetext={`${value.toFixed(2)} 度`}`；粗调用 PageUp/PageDown（步进 5°）与 Shift+方向键（步进 1°），并把这层写进 `aria-label` 或相邻说明，避免用户以为方向键坏了。
- 角度数值输入：`type="number"`、`min={-45}`、`max={45}`、`step={0.01}`；解析失败或越界时保留旧值，不写入 transform。
- live 播报：不要在滑杆或输入上放 `aria-live`。现有 `<output aria-live="polite">` 若继续显示随拖动变化的数值会每 0.01 步播报一次，必须改为**只在提交/重置时**播报（例如把 live 区域放在状态文案上，数值读出改为非 live）。
- 390px：footer 是 `flex-col sm:flex-row`（`CropEditor.tsx:271`）。新增行后要保证 stage ≥180px、viewport 宽 >200px、`data-crop-controls` 仍在 viewport 下方、「完成」可见可点（对应 `frontend-redesign.spec.ts:797-826`）。
- 数值读出元素宽度固定，避免 flex 换行改变 footer 高度 → stage 尺寸变化 → ResizeObserver 触发放置重算 → 预览跳动。

## 5. 验证

| 层次 | 内容 |
| --- | --- |
| 单元 | θ=0 逐位相等（含 `-0`）；θ≠0 的 `gateBox/scale/overflow/bias/offset`；bias 反解（放大后锚点不动）；`angleDeg≠0` 时 key 变化；非有限值/越界回落 0 |
| 交互 | θ≠0 拖拽跟手；滚轮锚点保持；θ=0 三者与旧行为一致；无溢出轴不可平移 |
| 像素 | CA2/CA3：同路径、`grainIntensity=0`、解码后像素、8×8 块、`maxAbs<4`（复用 `tests/e2e/routeComparison.ts`） |
| 覆盖 | CA4：多个角度下片窗四角被内容覆盖，用旋转后局部坐标断言 |
| E2E | 角度控件可键盘操作；390px 无横向溢出；`data-crop-*` 与 `NNN%` 唯一性断言不变 |

## 6. 回滚

与父任务 design.md 第 6 节一致：类型、normalize、key、字面量与测试、绘制、交互换算**整体进退**。不得只回退绘制而保留 key 中的 `angleDeg`。
