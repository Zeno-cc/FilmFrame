# 技术设计：共享契约（父任务）

自动水平线检测的设计在 `../11-24-crop-straighten-auto-level/design.md`；几何与界面实现的细节在 `../11-24-crop-straighten-geometry/design.md`。本文持有两者共用的契约。

## 1. 边界与不变量

只改"照片内容在片窗内的放置"，不碰片边、齿孔、帧号、光谱与颜色。

1. **片边几何不变**：模板片边 PNG（`1307x1203`，片窗 `92/211/1123/800`）与物理片边定义不动。
2. **输出尺寸不变**：旋转发生在被裁剪的片窗内部，成片画布尺寸与输出方向不变。准入与各渲染器的画布尺寸只读 `quarterTurns`（`renderAdmission.ts:58,80`、`filmEngine.ts:1096,1136`、`filmWorker.ts:357,541`），因此 `assertCanvasBudget` 调用点无需新增。
3. **θ=0 等价**：placement 层逐位相等（见第 3 节）。
4. **采样顺序**：旋转必须发生在片窗像素被读取之前。全仓只有 `services/filmGeometry.ts:186,212` 两处调用绘制函数，主线程、Worker、长条、物理路径都经由它，物理路径里的 `plan.frame.straightenDegrees` 旋转在更外层、也在采样之前——**没有绕过路径**，保留为断言即可。

## 2. 数据契约

### 2.1 `RenderTransform.angleDeg`

```ts
export interface RenderTransform {
  focusX: FocusAnchor;
  focusY: FocusAnchor;
  zoom?: number;
  quarterTurns: QuarterTurn;
  /** 用户级水平线校正角度，度，顺时针为正，范围 ±45。 */
  angleDeg?: number;
}
```

命名必须是 `angleDeg`。仓内已有两个相近概念，禁止复用它们的名字：`FilmSettings.physicalStraighten`（±5°，界面「拉直」）与 `physical135` 的 `FrameVariation.straightenDegrees`。

### 2.2 归一化、key 与过期

- `normalizeRenderTransform` 增加 `angleDeg: normalizeFinite(candidate?.angleDeg, 0, -45, 45)`；非有限值一律回落 0。
- `DEFAULT_RENDER_TRANSFORM` 增加 `angleDeg: 0`。
- `createRenderTransformKey` 必须把 `angleDeg` 量化后加入序列化数组（沿用现有 `quantize`，精度 1e-4，远小于 0.01° 步进）。加了它，单张成片与长条的过期判定自动生效（`renderResult.ts:62-73,50-60`），无需额外机制。
- **不要依赖编译器枚举字面量**：全仓只有 `DEFAULT_RENDER_TRANSFORM`（`renderTransform.ts:5`）一个带类型的 `NormalizedRenderTransform` 字面量；`CropEditor.tsx:320` 的 `DEFAULT_POSITION` 是推断类型，`tests/renderTransform.test.ts:23-24,39-44` 是无类型字面量 + 精确 `toEqual`——这些**不会编译失败，会在 vitest 里运行期失败**，而 `npm run check` 含 vitest。必须手工更新测试断言；`DEFAULT_POSITION` 无需改（`normalizeRenderTransform` 会补 0，与"重置归 0"一致）。
- transform 只存在于会话内，不得进入 `FilmSettings`、localStorage 或配方。

## 3. 几何模型

落点：**把旋转后的片门外接框放进画面**。标记：源图经 90° 旋转后 `(rw, rh)`；片窗 `(W, H)`；用户缩放 `z ∈ [1,3]`；角度 `θ`，`cosT = cos θ`、`sinT = |sin θ|`。

```ts
gateBoxW = W * cosT + H * sinT;
gateBoxH = W * sinT + H * cosT;
scale    = Math.max(gateBoxW / rw, gateBoxH / rh) * zoom;   // 覆盖片门的最小精确解
drawWidth  = rw * scale;
drawHeight = rh * scale;
overflowX  = Math.max(0, drawWidth  - gateBoxW);
overflowY  = Math.max(0, drawHeight - gateBoxH);
biasX = W / 2 - gateBoxW / 2;
biasY = H / 2 - gateBoxH / 2;
offsetX = biasX - overflowX * focusX;
offsetY = biasY - overflowY * focusY;
```

三个必须同时处理的点：

1. **`biasX/biasY` 不可省**。θ≠0 时它们非零，是"旋转后片门外接框中心与片门中心的偏移"。θ=0 时精确为 `+0`，公式退化为现有 `-overflowX * focusX`。
2. **必须删掉现有守卫** `overflowX === 0 || focus.x === 0 ? 0 : -overflowX * focus.x`（`renderTransform.ts:144-145`，Y 同理）。θ≠0 且 `overflowX=0` 时新公式给的是非零的 `biasX`，守卫会把它强行清零，导致片窗出现未覆盖区域。
3. **必须做 0 归一化**：删掉守卫后，θ=0 且 `focus.x=0` 会得到 `-0`（`-overflowX * 0`），而 `tests/renderTransform.test.ts:136-146` 用 `toBe(0)`，vitest 的 `toBe` 走 `Object.is`，`-0` 会失败。返回前统一 `value === 0 ? 0 : value`。

**反向求解**（`changeZoomPreservingPoint` / `changeZoomPreservingView`）必须带 bias，只读 `placement.overflowX/Y` 不够：

```ts
focusX = overflowX > 0 ? clamp((biasX - desiredOffsetX) / overflowX, 0, 1) : 0.5;
```

现在这两处用 `drawWidth - frameWidth` 重算溢出并在 `renderTransform.ts:194-195` 用无 bias 的反解；θ≠0 时会把 focus 直接钳到 1，锚点保持逻辑失效。

**`CoverPlacement` 新增**：`angleDeg`、`gateBoxWidth`、`gateBoxHeight`、`overflowX`、`overflowY`、`biasX`、`biasY`。溢出必须暴露——拖拽与 `canPan` 都要读它。

**`getAutoQuarterTurns` / `rotateFocusAnchor` 的叠加是自洽的**：单张会 `rotateCanvas(−auto·90°)` 整幅旋转（`canvasRuntime.ts:74-91`），相对角度 `user·90 + angleDeg` 在编辑器与成片两侧一致。**不要为此制造额外的坐标系换算。**

## 4. 绘制

插入点在 **clip 之后、现有 offset 平移之前**，旋转必须绕**片门矩形中心**，不是原点：

```ts
ctx.save();
clipGateRect(ctx, dx, dy, gw, gh);                 // 现有片门裁剪，不变
ctx.translate(dx + gw / 2, dy + gh / 2);
ctx.rotate(angleRadians);
ctx.translate(-(dx + gw / 2), -(dy + gh / 2));
ctx.translate(dx + offsetX, dy + offsetY);         // 现有 offset 平移，不变
// ...现有 quarterTurns 变换...
ctx.drawImage(photo, 0, 0, sourceW, sourceH);
ctx.restore();
```

- 必须带 `dx/dy`：物理路径恰好 `dx=dy=0` 而侥幸正确，模板与长条路径传 `dx=imageX, dy=imageY`（`filmEngine.ts:449,660,730,1059`、`filmWorker.ts:456,598,961`），照字面量绕 `(W/2, H/2)` 会绕错点。
- 插入点若放到 quarterTurns 之后，会把 offset 一起转掉。
- θ=0 时两次 translate 精确抵消（`cos 0 = 1`、`sin 0 = 0`），矩阵为恒等。

## 5. 交互的坐标换算

**`offset` 是在旋转之前施加的局部平移**，因此改变 `offset` 在屏幕上表现为沿旋转了 θ 的方向移动。现有 handler 直接把设备坐标差除以 overflow 写进 focus，θ≠0 时画面会斜着走（θ=45° 时偏差达拖拽距离的 0.707 倍），滚轮则把光标的设备坐标当成局部坐标。三处都要先把设备坐标换算到局部空间：

- **拖拽**（`CropEditor.tsx:173-182`）：`localDx = dx·cosθ + dy·sinθ`、`localDy = −dx·sinθ + dy·cosθ`，再按现有 `focus -= local / overflow` 更新。除数改用 `placement.overflowX/overflowY`（现在用 `drawWidth - viewportSize.width`，见 `:168-169`）。
- **方向键**（`:149-156`）：对 `(deltaX, deltaY)` 做同样的 −θ 换算。
- **滚轮**（`:104-125`）：传入 `changeZoomPreservingPoint` 的锚点要先绕片门中心做 −θ 映射，因为该函数内部在未旋转的放置空间里求源点。
- **`canPan`**（`:144-147`）：改用 `placement.overflowX/overflowY`。
- **缩放滑杆 `changeZoomPreservingView`（`:283-292`）不要改**：它锚在片窗中心，而片窗中心正是旋转的不动点，θ 不影响它。误改会扩大范围。

**几何推论必须如实呈现**：最小覆盖缩放下，`max()` 取到的那一轴 `overflow` 恰为 0，**该轴完全不能平移**；且随 θ 变化，能平移的轴会切换（示例：源 400×300、片窗 300×200，θ=0 时 `overflowY=25` 可竖直平移，θ=20° 时 `overflowY=0`、`overflowX≈37.1`）。这不是缺陷而是"填满片门且不露空角"的必然结果，但界面不能出现"能拖却没反应"，且用户若想在该轴重新取景需要略微放大。

## 6. 兼容与回滚

**回滚单位是整体**：`类型 + normalize + render key + 全部字面量/测试 + 绘制 + 交互换算` 同进同退。不允许只退一半——若 `angleDeg` 仍进 key 而绘制忽略角度，用户设过的角度会被静默丢掉，且 key 认为成片"当前"、过期判定不报错。必须加断言：`angleDeg≠0` 时 render key 随角度变化。

**既有测试影响**（必须手工处理，等不到编译器）：

- `tests/renderTransform.test.ts:23-24,39-44`：精确 `toEqual` 需补 `angleDeg: 0`。
- `tests/renderTransform.test.ts:136-146,170-186`：`toBe(0)` 需要新的 0 归一化才不返回 `-0`。
- `tests/e2e/frontend-redesign.spec.ts:784-786`：`getByText('300%', { exact: true })` 要求全页面只有一处 `NNN%`。新增缩放读出必须**替换** `CropEditor.tsx:209` 的那个 `<output>`，或改用不同格式（例如 `×3.00`），否则 strict mode 命中两个节点直接红。
- `tests/e2e/frontend-redesign.spec.ts:797-826`：390px 下断言 stage 高 >180、viewport 宽 >200、`data-crop-controls` 在 viewport 下方、无横向溢出，然后直接点击「完成」。footer 增行后必须保证这些仍成立。

## 7. 文档同步清单（子 A 阶段 5 逐项处理，无需改动的要明说）

- `docs/project/rendering.md:114-132`：明文写"旋转只接受四分之一圈"、默认 transform 字面量、`getVisibleFrameAspect` 契约。
- `docs/project/product-workflows.md:126,161`：裁切器交互描述（拖动/滑杆/wheel 100-300%/旋转/重置/Escape/方向键）。
- `docs/project/file-map.md:31,50`：`CropEditor.tsx` / `renderTransform.ts` 职责；新增 `services/autoStraighten.ts` 需登记。
- `README.md:196-206`：浏览器兼容声明加最低 Safari 版本（EXIF 处置方案 1 的落点）。
- `PRODUCT.md` Capabilities：补"取景固定为 135 片门比例"，与现有"支持裁切、旋转"口径对齐。
- `.trellis/spec/frontend/component-guidelines.md`（裁切控件约定）、`quality-guidelines.md`（E2E 契约与像素比对口径）、`spectral-rendering.md`（"旋转发生在像素读取之前"的不变量多了一个来源）。

## 8. EXIF 方向（已实测）

`<img>` 与 `createImageBitmap(blob)` 默认都应用 EXIF（该枚举值历史上叫 `none`，含义一直是"应用图片自身方向"）。不一致只存在于 Safari 的 Blob 源路径（约 16.4 之前，WebKit 缺陷 237895）。实测（`evidence/exif-direction-engines.md`）：Chromium 149 / Firefox 151 / WebKit 26.5 上三条路径完全一致，显式 `from-image` 未抛错。

**处置 = 方案 1，零代码**：目标 Safari ≥16.4，在 `README.md:196-206` 写明。**不要**无条件传 `{ imageOrientation: 'from-image' }`——在旧引擎上该枚举值不被识别，WebIDL 规定字典枚举转换失败会抛 TypeError，而这些引擎本来已应用 EXIF。

遗留：本机无法覆盖 Safari <16.4，Playwright WebKit 不等于 iOS Safari 真机；`services/heicConversion.ts` 重编码后是否保留方向标记未核实。真机门禁未跑前不得声称已验证。

## 9. 角度与「拉直」的合成语义

- 界面：构图编辑器内的控件叫「角度」，可访问名不得含「拉直」；物理片边区块仍只有「拉直」。
- 重置按钮的可见文案用"重置位置与角度"，因为按现有口径它保留 `quarterTurns`，单写"重置"会误导。
- **几何**：`angleDeg` 定义在**未叠加 `physicalStraighten` 的片门**上。物理片边模式下片门会先被 `physicalStraighten` 绕片门左上角旋转一次（`physical135/canvas.ts:304-328`），两次倾斜**相加**；因此当 `physicalStraighten≠0` 时，对预览帧扶正不保证成片水平线绝对水平。这是显式语义，不是缺陷；必须写明并加一条"两者同时非零时按相加合成"的回归测试。
- 编辑器预览不显示 `physicalStraighten` 的旋转，是**改动前就存在**的预览/成片差异，不在本任务范围（另立任务）。

## 10. 待确认项

- 检测阈值（显著度比值、能量占比、`level` 判定带、歧义区间边界）由子 B 用真实照片夹具标定。
- Safari 修复的确切版本存在来源冲突，以真机实测为准。
- θ≈0 时 `ctx.rotate(0)` 在具体引擎上是否严格恒等：数学上 `cos0=1, sin0=0` 是恒等矩阵，实现时用 CA1（placement 层）+ CA2（8×8 块）双重覆盖，不靠推断。
