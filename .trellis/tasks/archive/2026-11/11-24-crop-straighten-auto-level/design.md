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
2. **粗筛**：Sobel 提取边缘，再按 1° 对方向分箱。Hough 投票统计各方向上共线的边缘，分别取得最强水平候选和最强竖直候选。
3. **细化**：在水平候选 ±1° 内以 0.1° 步进重新投票，并在峰值处做二次插值。建议校正角取线方向的相反数。
4. **判定**：检查线段的横向覆盖率、竞争方向、竖直干扰和重复网格。置信度取覆盖率、峰值显著度和粗细结果一致性三项的平均值。

| 条件 | reason |
| --- | --- |
| 峰值显著度或线段覆盖率不足 | `no-dominant-line` |
| 有效边缘不足 | `low-contrast` |
| 多条水平候选强度接近，或双向都有重复网格 | `ambiguous` |
| 竖直结构占优，或最佳角落在 ±45° 附近的歧义区 | `vertical-structure` |

建议校正角的绝对值不超过 `LEVEL_BAND_DEG` 时返回 `level`。检测阈值由夹具标定，并由单测锁定。

## 3. 坐标系对齐

`angleDeg` 定义在**显示坐标系**（父任务 design.md 第 3 节的顺序：先 `quarterTurns`，再 `angleDeg`）。而 `CropEditor` 手里的源位图是**源坐标系**。

当 `totalQuarterTurns` 为奇数时，源图的水平线在显示里是竖直线——不做对齐就会给出错误角度，或错误地落进 `vertical-structure`。

预处理把源位图按 `quarterTurns × 90°` 旋转后画进 ≤512 的分析画布。对 `ImageData` 直接按显示坐标反向采样到同样有界的灰度栅格。两条路径都有 `quarterTurns = 1` 回归。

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
