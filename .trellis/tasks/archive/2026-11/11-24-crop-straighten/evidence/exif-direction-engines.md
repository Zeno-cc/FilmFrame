# 证据：EXIF 方向在三个引擎上的实测（2026-11-24）

对应 `implement.md` 阶段 0.2 与 `design.md` 第 8 节。这是测量，不是实现——未改动任何产品代码。

## 目的

FilmFrame 的两条取像素路径不同：`components/CropEditor.tsx:245-248` 用 `<img>.naturalWidth/naturalHeight`，`services/filmWorker.ts` 用 `createImageBitmap(file)`。研究（`research/exif-and-skew-detection.md` §1）指出 Safari 的 Blob 源路径在约 16.4 之前不应用 EXIF，会导致裁切/角度整幅错位。本测量确认当前目标引擎的实际行为。

## 方法

- 夹具：`src.jpg` 为 240×120 四象限实色图（左上红 / 右上绿 / 左下蓝 / 右下黄，JPEG q100），由 `make-exif-fixture.py` 在 SOI 之后插入单标签 Exif APP1。
  - `fixture6.jpg`：Orientation = 6（RightTop，需顺时针 90° 显示）
  - `fixture8.jpg`：Orientation = 8（LeftBottom，需逆时针 90° 显示）
  - 独立复核：`magick identify -verbose fixture6.jpg` 报 `Orientation: RightTop`，确认标签真实可读。
- 探测页对同一个 Blob 同时取三条路径，并读取像素角点：
  1. `<img>`（`naturalWidth/Height` + `drawImage` 后读左上像素）
  2. `createImageBitmap(blob)`（不传 options）
  3. `createImageBitmap(blob, { imageOrientation: 'from-image' })`
- 判定：三条路径的宽高与左上像素都一致，且与"应用 EXIF"的预期角点颜色相符，即为 `CONSISTENT`。

预期角点（应用 EXIF 时）：
- `fixture6`：顺时针 90° 后左上应为蓝（原左下）
- `fixture8`：逆时针 90° 后左上应为绿（原右上）
- `src.jpg`：无标签，左上应为红

## 结果

| 引擎 | 版本 | fixture6 | fixture8 | src.jpg |
| --- | --- | --- | --- | --- |
| Chromium | 149.0.7827.55 | 120×240 左上蓝，三路径一致 | 120×240 左上绿，三路径一致 | 240×120 左上红，三路径一致 |
| Firefox | 151.0 | 120×240 左上蓝，三路径一致 | 120×240 左上绿，三路径一致 | 240×120 左上红，三路径一致 |
| WebKit | 26.5 | 120×240 左上蓝，三路径一致 | 120×240 左上绿，三路径一致 | 240×120 左上红，三路径一致 |

原始记录：`exif-direction-raw.json`。

要点：

1. **三条路径全部应用 EXIF**，包括 `createImageBitmap(blob)` 不传 options。与研究一致：该 API 的 `imageOrientation` 默认值就是 `from-image`。
2. **`{ imageOrientation: 'from-image' }` 未抛错**，WebKit 26.5 接受该枚举值名（与研究给出的 Safari ≥16.4 起识别一致）。
3. **本机三个引擎上不存在路径不一致**，因此研究指出的错位风险只存在于旧 Safari（约 <16.4）。

## 局限（必须如实说明）

- **无法覆盖 Safari <16.4**：本机没有该版本，WebKit 26.5 已修复，因此这台机器上测不出那个缺陷。风险是否仍然存在，取决于项目要支持多旧的 Safari。
- **Playwright WebKit ≠ iOS Safari**：引擎版本号接近但不等同于真机；`README.md:202-206` 把 iPhone Safari 真机列为必过项，最终结论仍以真机为准。
- 本测量只覆盖静态 JPEG 的 Blob 路径；HEIC 经 `services/heicConversion.ts` 重编码后是否保留方向标记仍未核实。

## 对任务的影响

- `design.md` 第 8 节的**方案 1（收窄支持声明、零代码）在当前目标引擎上足够**：Chromium 与 Firefox 无问题，WebKit 从 16.4 起无问题。
- **方案 3（读 Orientation 把方向烘进像素）只有在必须支持 Safari <16.4 时才需要**，代价是多一次解码/绘制；不建议在没有该需求时提前实现。
- 仍然不得声称"支持带方向标记的照片"是通过真机验证的——真机门禁未跑。
