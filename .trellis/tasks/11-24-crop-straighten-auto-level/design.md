# 技术设计：一键自动水平线检测

父任务：`../11-24-crop-straighten`。子任务 A 交付几何与编辑器，本文只写检测服务与它的接入。

## 1. 接口

```ts
// services/autoStraighten.ts
export type StraightenDetection =
  | { status: 'suggested'; angleDeg: number; confidence: number }
  | { status: 'level'; angleDeg: 0; confidence: number }
  | { status: 'none'; reason: 'no-dominant-line' | 'low-contrast' | 'ambiguous' | 'vertical-structure' }
  | { status: 'failed'; reason: string };

export interface DetectOptions {
  /** 显示方向的四分之一圈数（含 autoQuarterTurns），检测据此对齐坐标系。 */
  quarterTurns: 0 | 1 | 2 | 3;
  /** 下采样最长边，默认 512。 */
  maxSize?: number;
  signal?: AbortSignal;
}

export function detectHorizon(
  source: { bitmap: ImageBitmap } | { data: ImageData },
  options: DetectOptions,
): Promise<StraightenDetection>;
```

- **异步**：内部在开始计算前让出一次事件循环，界面才能进入"检测中"；并在粗筛与细化之间检查一次 `signal`，使取消有实际意义（同步函数无法被抢占）。
- **输入是位图或 `ImageData`，不接收 `HTMLImageElement`**：`width/height` 是布局尺寸而非自然尺寸，容易用错。
- **`quarterTurns` 是必需参数**，不给调用方忘记对齐坐标系的机会（见第 3 节）。

## 2. 算法（两级）

1. **预处理**：下采样到最长边 ≤ `maxSize`，转灰度，轻模糊去噪。
2. **粗筛**：Sobel 求 `gx, gy`；边缘方向 `φ = atan2(gy, gx) − 90°`，归一并折叠到 `[0°, 90°)`；只统计幅值超过阈值的像素，按 0.5°–1° 分箱、权重取幅值。取峰值得候选角。
3. **细化**：在候选角 ±3° 窗口内，用 Hough 累计器或投影剖面方差以 0.05°–0.1° 步长细化，峰值处做二次（抛物线）插值到亚度精度。
4. **极性判定**：把细化结果归约到 `[-45°, 45°]`，得到带符号的建议角。这一步不能只靠折叠直方图——折叠丢失了水平/竖直的极性，必须用未折叠（带符号）的直方图或细化阶段的投票结果决定符号。

**置信度**：峰值显著度（峰/均值或峰/次峰，越接近 1 越不可信）×有效边缘能量占比×粗细一致性，取组合判据。

**"无建议"判定**（任一成立即 `none`，不改变当前角度）：

| 条件 | reason |
| --- | --- |
| 峰值显著度低于阈值（直方图过平） | `no-dominant-line` |
| 有效边缘/梯度能量不足（低对比、纯天空、失焦） | `low-contrast` |
| 存在多个可比峰值，无法择一 | `ambiguous` |
| 最佳角落在歧义区间（接近 45°，水平与竖直不可区分），或粗筛与细化结果矛盾 | `vertical-structure` |
| 竖构图且未找到与画幅方向一致的水平线 | `vertical-structure` |

`|angle|` 小于 `LEVEL_BAND_DEG` 时返回 `level`。

**角度范围**：与产品的 ±45° 对齐。**歧义区间接近 45°，不是 10–15°**——水平的反面是竖直，二者相差 90°，混淆只发生在角平分线附近。用 10–15° 当拒绝带会把正常倾斜的照片误判成"竖直结构"，必须由真实照片夹具否掉这种实现。

阈值常量（`PEAK_PROMINENCE_MIN`、`MIN_EDGE_ENERGY_RATIO`、`LEVEL_BAND_DEG`、`AMBIGUOUS_BAND_DEG`、分箱宽度）由夹具标定后写死，并由单元测试固定其取值。

## 3. 坐标系对齐

`angleDeg` 定义在**显示坐标系**（父任务 design.md 第 3 节的顺序：先 `quarterTurns`，再 `angleDeg`）。而 `CropEditor` 手里的源位图是**源坐标系**。

当 `totalQuarterTurns` 为奇数时，源图的水平线在显示里是竖直线——不做对齐就会给出错误角度，或错误地落进 `vertical-structure`。

实现：在预处理阶段把源位图按 `quarterTurns × 90°` 旋转后画进 ≤512 的分析画布（用一次 `ctx.rotate`，不要逐帧重采样），使分析坐标系与显示坐标系一致。必须有一条 `quarterTurns = 1` 的夹具证明对齐正确。

## 4. 编辑器接入

- 状态机：`idle → detecting → suggested | level | none | failed`；结果带请求 id，关闭编辑器、切换照片、`quarterTurns` 变化之后返回的结果一律丢弃。
- 检测期间按钮 `disabled` + `aria-busy="true"`；用户在此期间拖动角度或提交，以用户操作为准，迟到结果不覆盖。
- 状态文案走 `aria-live`（复用既有 `<output aria-live="polite">` 位置）：
  - `detecting`：`检测中`
  - `suggested`：`已校正 3.50°`
  - `level`：`已经是水平的`
  - `none`：`没找到明确的水平线`
  - `failed`：`检测失败，可手动调整`
- 应用前量化到 0.01°；应用后用户可继续微调或重置。`level` / `none` / `failed` **不改变**当前角度。
- runtime config 加载期间「自动」不可用（既有"加载期阻塞昂贵渲染"的要求）。

## 5. 测试与标定

| 夹具类型 | 用途 | 断言 |
| --- | --- | --- |
| 合成旋转图（3.5°、−7.25°、±20°、±35°、接近边界、`quarterTurns=1` 各一） | 证明管线与坐标系对齐 | 误差容差；**只是必要条件** |
| 真实照片（≥6 张，人工标注真值） | 证明算法可用 | 逐条误差 + 分布（中位 ≤1.0°、90% 分位 ≤2.5°） |
| 失败场景（纯天空、纯竖直建筑、低对比、织物、无地平线） | 证明不乱给角度 | **假阳性计数 = 0** |

合成夹具的局限必须写进结论：实色象限与规则边缘的梯度直方图只有一个尖峰，几乎不可能失败，因此不能只靠它验收。

**性能**：记录 512 最长边下单次检测的实测耗时（中位数与最大值）进证据文件；不按量级估计充当证据。

## 6. 边界

- 检测只读像素，无网络、无新依赖、不写入 `FilmSettings`、不进入导出。
- 512 级别的分析画布不参与 `assertCanvasBudget` 准入（不进渲染流水线），但要在结论里明说，避免被视为绕过预算。
- 不补偿 `physicalStraighten`：角度定义在未叠加它的片门上（父任务 design.md 第 9 节）。
