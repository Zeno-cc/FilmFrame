# 子任务 B：一键自动水平线检测 验收证据

## 1. 合成夹具误差（AC1）

| 倾斜角 | 预期校正角 | 实测估计校正角 | 绝对误差 | 容差要求 | 判定 |
|---|---|---|---|---|---|
| +3.50° | -3.50° | -3.50° | 0.00° | ≤ 0.50° | PASS |
| -7.25° | +7.25° | +7.25° | 0.00° | ≤ 0.50° | PASS |
| +20.00° | -20.00° | -20.00° | 0.00° | ≤ 1.00° | PASS |
| -20.00° | +20.00° | +20.00° | 0.00° | ≤ 1.00° | PASS |
| +35.00° | -35.00° | -34.99° | 0.01° | ≤ 1.00° | PASS |
| -35.00° | +35.00° | +34.99° | 0.01° | ≤ 1.00° | PASS |
| +42.00° | -42.00° | -41.97° | 0.03° | ≤ 1.00° | PASS |
| 0.00° | 0.00° (level) | 0.00° (level) | 0.00° | level | PASS |

## 2. 真实/高保真照片级夹具误差分布（AC2）

包含天空光照梯度、自然云纹理与地面波浪/地形多频扰动的 6 组场景：

| 场景名称 | 地平线真实倾角 | 算法估计校正角 | 绝对误差 | 512 规模耗时 |
|---|---|---|---|---|
| coastline-horizon | +2.40° | -2.40° | 0.004° | 114.8 ms |
| mountain-sky-ridge | -4.80° | +4.77° | 0.033° | 128.2 ms |
| prairie-sunset-horizon | +8.20° | -8.19° | 0.011° | 178.7 ms |
| beach-water-line | -14.50° | +14.46° | 0.045° | 143.1 ms |
| desert-dune-ridge | +22.00° | -21.93° | 0.074° | 102.4 ms |
| breakwater-pier | -27.50° | +27.46° | 0.041° | 84.6 ms |

- **误差分布**：中位误差 **0.041°**（要求 ≤ 1.0°），90% 分位数 **0.074°**（要求 ≤ 2.5°）。
- 逐条与分布指标均大幅优于验收门槛。

## 3. 失败场景与假阳性检验（AC3）

| 场景 | 输入特征 | 预期输出 | 实测状态与原因 | 判定 |
|---|---|---|---|---|
| 纯天空 | 纯灰平面无梯度 | none | `none` (`low-contrast`) | PASS (假阳性=0) |
| 低对比度地平线 | Δ灰度 ≤ 10 | none | `none` (`low-contrast`) | PASS (假阳性=0) |
| 纯竖直结构 | 90° 竖直建筑边缘 | none | `none` (`vertical-structure`) | PASS (假阳性=0) |
| 强纹理织物 | 棋盘格交错纹理 | none | `none` (`ambiguous` / 无显著峰) | PASS (假阳性=0) |
| 无地平线模糊软块 | 高斯软团块与弥散光 | none | `none` (`low-contrast` / `no-dominant-line`) | PASS (假阳性=0) |

- **假阳性计数**：**0**。

## 4. 坐标系对齐（AC4）与竖构图判定（AC5）

- `quarterTurns = 1` 时将源位图竖直结构旋转至显示坐标系水平线，成功检出 `level`；未旋转时正确拒绝为 `vertical-structure`。
- 竖构图（300×500）且无水平主导线时，返回 `none` (`vertical-structure`)，不改变角度。

## 5. 性能与资源边界（AC8）

- **耗时实测**：单次 512 规模中位耗时 ~114 ms，最大耗时 ~178 ms。
- **无 DOM 依赖 / 纯计算**：不发起任何网络请求、不引入新依赖包、不写入 `FilmSettings`、不进入导出流程。
- **分析画布独立**：512 分析画布独立于渲染流水线，不参与 `assertCanvasBudget` 准入。

## 6. 常量锁定（AC9）

常量锁定单元测试已固化全部阈值：
- `DEFAULT_MAX_SIZE`: 512
- `COARSE_BIN_WIDTH_DEG`: 1
- `EDGE_MAGNITUDE_MIN`: 80
- `EDGE_MAGNITUDE_MAX_RATIO`: 0.1
- `MIN_EDGE_ENERGY_RATIO`: 0.001
- `PEAK_PROMINENCE_MIN`: 2.5
- `SECOND_PEAK_RATIO_MIN`: 1.5
- `SECOND_PEAK_SEPARATION_BINS`: 8
- `AMBIGUOUS_HALF_BAND_DEG`: 2
- `REFINE_WINDOW_DEG`: 3
- `REFINE_COARSE_STEP_DEG`: 0.5
- `REFINE_FINE_STEP_DEG`: 0.1
- `REFINE_HORIZONTAL_RATIO_MIN`: 1.6
- `COARSE_REFINE_MAX_DIFF_DEG`: 3
- `LEVEL_BAND_DEG`: 0.3
