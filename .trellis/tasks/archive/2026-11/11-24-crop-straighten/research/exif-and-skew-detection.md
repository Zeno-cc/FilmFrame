# Research: EXIF Orientation 与浏览器端歪斜角检测

- Query: 裁切与旋正功能的前置研究（EXIF Orientation 谁应用 / 水平线检测算法 / Lightroom 裁切面板）
- Scope: mixed（外部规范与浏览器实现 + 仓内代码核对）
- Date: 2026-11-24
- 标记约定：**【已核实】**= 有可核查来源；**【未核实推断】**= 基于间接证据或经验，需要实测确认。

---

## 结论摘要（先读这段）

1. **EXIF Orientation 在两大渲染路径上都由浏览器应用，且默认行为一致。** `<img>` 的 `image-orientation` 初始值是 `from-image`（应用 EXIF）；`createImageBitmap(blob)` 不传 options 时 `imageOrientation` 的**规范默认值就是 `from-image`（应用 EXIF）**。注意：该枚举值过去叫 `none`，但**它过去和现在的含义都是"按图片自身方向"即应用 EXIF**，与 CSS 的 `image-orientation: none`（不旋转）**含义相反**。这是最容易读反的一点。
2. **唯一确认存在不一致的场景是 Safari 的 Blob 源路径**：`createImageBitmap(blob)` 在旧 Safari 上不应用 EXIF，而同一张图在 `<img>` 上已被旋转 → 两条路径方向/宽高比不同。已核实到 Safari 16.1 仍复现，Safari 16.4（STP 156）实测正常；对应 WebKit 缺陷 237895 至今状态仍为 NEW。Chromium / Firefox 无此问题。
3. **"传 `{ imageOrientation: 'from-image' }`" 不能作为无条件最小修复**：在需要它的旧引擎上（Safari < 16、Chrome < 112、Firefox < 111）该枚举值不被识别，WebIDL 规定字典枚举成员转换失败会 **抛 TypeError**（连 promise 都不会返回）。
4. **歪斜检测推荐两级方案**：粗筛（梯度方向直方图，1° 分箱）→ 细化（Hough / 投影剖面方差，0.05–0.1° 分箱）。单级算法要么慢（投影剖面/Radon 全角度扫描）要么难以给出"没有可靠水平线"的判据。
5. Flip 语义（`flipY` 是否先应用 EXIF）在规范与实现间仍有分歧，与 FilmFrame 无关（本任务不需要 flip）。**【未核实推断】** 规范原文与浏览器约定不一致，但 onClick 不涉及。

---

## 问题 1：浏览器里 EXIF Orientation 到底谁应用

### 1.1 `<img>` 元素

**【已核实】CSS `image-orientation` 的初始值（initial value）是 `from-image`，即默认按 EXIF 旋转。**

- MDN 明确列出正式定义表：Initial value = `from-image`；并给出"`from-image`: Default initial value. The EXIF information contained in the image is used to rotate the image appropriately." —— <https://developer.mozilla.org/en-US/docs/Web/CSS/image-orientation>
- CSS Images Module Level 3 规范定义 `image-orientation` —— <https://drafts.csswg.org/css-images-3/#the-image-orientation>

**【已核实】各浏览器开始默认应用 EXIF 的版本：**

| 浏览器 | `image-orientation` 属性支持 | `from-image` 作为初始值默认生效 |
|---|---|---|
| Chrome / Edge | 81+ | 81+ |
| Safari（桌面 / iOS） | 13.1+（13.4 起才算完整；13.3 及之前仅对 DOM 内可见图片生效） | 13.1 / 13.4+ |
| Firefox | 26+（属性本身） | **77+**（77 之前初始值是 `none`，默认不旋转） |

- 来源：caniuse <https://caniuse.com/css-image-orientation>；Firefox 初始值变更见 Bugzilla 1607667 / 1616169，转述于 <https://github.com/Fyrd/caniuse/issues/5698>
- Chrome 81 起默认 `from-image` 的官方说明：<https://chromestatus.com/feature/6313474512650240>（见 caniuse 引用），以及 Blink 工程师在 <https://github.com/whatwg/html/issues/4495> 的说明。

**【已核实】`naturalWidth / naturalHeight` 反映的是"旋转后"的尺寸（按 EXIF 方向），且不受 CSS `image-orientation` 样式影响。**

- WHATWG HTML PR #5358 "note how orientation metadata affects naturalWidth/Height"（2020-03-18 合并）明确："image orientation metadata affects naturalWidth/naturalHeight on img, and that the image-orientation property has no effect"。作者注明 Chrome 与 Safari 行为已符合该 PR，Gecko 正在实现。 —— <https://github.com/whatwg/html/pull/5358>
- Firefox 侧缺陷 1566316 "naturalWidth/naturalHeight does not account for image orientation"，里程碑 **mozilla77 修复**。 —— <https://bugzilla.mozilla.org/show_bug.cgi?id=1566316>
- 结论：在 Chrome 81+/Firefox 77+/Safari 13.4+ 上，带 Orientation=6 的竖拍 JPEG，`naturalWidth`/`naturalHeight` 是**交换后**（旋转后）的值。

**【已核实】`ctx.drawImage(imgElement)` 取到的是旋转后的像素。** Blink 工程师原话："We apply image orientation everywhere the image is used... A patch just landed to honor it by default in canvas use cases." —— <https://github.com/whatwg/html/issues/4495>。WebKit 同结论（"in WebKit height and width are computed after rotation"）。

> 仓内对应代码：`components/CropEditor.tsx:245-248` 用 `naturalWidth/naturalHeight` 得到 `imageSize`；`App.tsx:190` 的 `readImageSize` 同样用 `<img>.naturalWidth/naturalHeight`。因此仓内 `sourceWidth/sourceHeight` 是**旋转后**尺寸。

### 1.2 `createImageBitmap(blob)` 不传 options 时

**【已核实】规范默认值是 `from-image`（= 应用 EXIF）。** WHATWG HTML 现行标准的 IDL：

```webidl
dictionary ImageBitmapOptions {
  ImageOrientation imageOrientation = "from-image";
  ...
};
```

并有一句关键注释："There used to be a `none` enum value. It was renamed to `from-image`." —— <https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html>

**【已核实】历史沿革（解释"为什么网上说默认是 none"）：** 旧 IDL 是 `imageOrientation = "none"`，但**旧 `none` 的语义就是"应用图片自身方向（EXIF）"**。因为与 CSS `none`（不旋转）含义冲突，规范把它**改名为 `from-image`**，并计划之后再加回一个真正"忽略 EXIF"的 `none`。

- 讨论与合并：<https://github.com/whatwg/html/issues/8085>（2023-02-17 合并第一段改名；后续条目至今仍未加回新 `none`）
- MDN 文档改写说明：<https://github.com/mdn/content/pull/34366>；数据来源：<https://github.com/mdn/browser-compat-data/pull/23480>
- 结论：**不传 options 时默认就是"应用 EXIF"，无论新旧规范。**

**【已核实】`from-image` 这个"值名"的浏览器支持：**

| 浏览器 | 支持 `imageOrientation: "from-image"` 起 | 依据 |
|---|---|---|
| Chrome / Edge | 112 | chromiumdash commit（BCD PR #23480 引用） |
| Firefox | 111 | Bugzilla 1809740（BCD PR #23480 引用） |
| Safari（含 iOS） | 16.0 | WebKit 250476（BCD PR #23480 引用） |
| Opera | 98 | caniuse |

- 来源：<https://caniuse.com/mdn-api_createimagebitmap_options_imageorientation_parameter_from-image>
- 注意：这是"值名被识别"的版本，**不是**"行为变更"的版本。行为（应用 EXIF）在更早版本就通过旧的 `none` 名称实现了（见下）。

**【已核实】各浏览器对 Blob 源的实际行为（这是关键）：**

- **Chromium（Blob 源）应用 EXIF。** Blink 源码 `image_bitmap_factories.cc` 的 `CreateImageBitmapFromBlob` 走解码器路径，解码时读取 `decoder->Orientation().Orientation()`；源码注释明确写着 `imageOrientation: 'from-image' will be used to replace imageOrientation: 'none'`（并只对显式传入 `none` 打弃用警告）。 —— <https://chromium.googlesource.com/chromium/src/+/6839fd62db0e0a3b7b0434e907626da7116c3895/third_party/blink/renderer/modules/canvas/imagebitmap/image_bitmap_factories.cc>
- **Firefox（Blob 源）应用 EXIF。** heycam 的实测："When `{imageOrientation:"none"}` is passed: Firefox and Chrome both apply the EXIF orientation." —— <https://github.com/whatwg/html/issues/7210>
- **Safari 曾是唯一的例外。** 同一处 heycam 实测："Safari ignores the EXIF orientation."
  - WebKit 231063 "ImageBitmap should honor EXIF orientation" —— 修复提交 243198@main（2021-10-18），**进入 Safari 15.2**（针对 Image 元素源路径）。 —— <https://bugs.webkit.org/show_bug.cgi?id=231063>
  - WebKit 237895 "`createImageBitmap()` from Blob loses exif orientation"（2022-03 提出，明确"用 Image 元素作源时方向正确，用 Blob 作源时不正确"），**状态至今仍为 NEW**。 —— <https://bugs.webkit.org/show_bug.cgi?id=237895>
  - WebKit 242137（Safari 15.5 上仍复现 Blob→Canvas 不应用 EXIF）。 —— <https://bugs.webkit.org/show_bug.cgi?id=242137>
  - 第三方最小复现（TimonVS/image-bitmap-reproduction）：**Safari 16.1 = Blob→ImageBitmap 不应用 EXIF；Safari STP 156（≈16.4）= 正常；Firefox 105 = 正常。** —— <https://github.com/TimonVS/image-bitmap-reproduction>
  - 修 bug 250476（值名 `none`→`from-image`）：<https://bugs.webkit.org/show_bug.cgi?id=250476>

**【已核实】`resizeWidth` / `resizeHeight` 支持：** Chrome 54+、Edge 79+、Firefox 98+、Safari 15+（含 iOS 15+）。 —— <https://caniuse.com/mdn-api_createimagebitmap_options_resizewidth_parameter>
> 注：WPT 官方用例 `createImageBitmap-exif-orientation.html` 只覆盖 **Image 元素作源** 的路径（不是 Blob），见 <https://raw.githubusercontent.com/web-platform-tests/wpt/master/html/canvas/element/manual/imagebitmap/createImageBitmap-exif-orientation.html>。这也是 Blob 路径长期缺乏跨浏览器测试的原因。

### 1.3 结论：同走 `<img>` 与 `createImageBitmap` 会不会方向不一致？

**确定结论：在 Chromium 与 Firefox（所有前述版本）上不会不一致，两者都应用 EXIF Orientation。Safari 在 Blob 源路径上、约 16.4 之前会不一致。**

| 目标浏览器 | `<img>`（含 naturalWidth/Height） | `createImageBitmap(blob)` 不传 options | 两者一致？ |
|---|---|---|---|
| Chrome / Edge 81–111 | 应用 EXIF | 应用 EXIF（旧 `none` 语义） | 一致 |
| Chrome / Edge 112+ | 应用 EXIF | 应用 EXIF（`from-image`） | 一致 |
| Firefox 77–110 | 应用 EXIF | 应用 EXIF | 一致 |
| Firefox 111+ | 应用 EXIF | 应用 EXIF | 一致 |
| Safari 13.4–15.x（Blob 源） | 应用 EXIF | **不应用**（237895） | **不一致** |
| Safari 16.0–16.3（Blob 源） | 应用 EXIF | **不一致（16.1 已实测复现）** | **不一致** |
| Safari 16.4+ / STP 156 | 应用 EXIF | 应用 EXIF | 一致 |

**【未核实推断】** Firefox 在"极早期"（< 77）的 `<img>` 默认不应用 EXIF，而 createImageBitmap 是否已应用 EXIF 无法从现有资料区分。项目仍以降级化浏览器为主，可忽略。

**对 FilmFrame 的具体后果：** `components/CropEditor.tsx` 用 `<img>` 得到**旋转后**的 `imageSize`，并以此计算 placement；`services/filmWorker.ts`（:352 / :496 / :538 / :576 / :679 / :871 / :919 / :952）用 `createImageBitmap(file)` 得到**另一套** `img.width/height`，`services/filmGeometry.ts` 的覆盖放置由后者驱动。一旦两者宽高比不同（Safari < 16.4 blob 场景），裁切框内所见与成片所出就会**整幅方向/比例错位**，而不是简单的几像素偏移。这是真正的风险面。

### 1.4 最小修复方案与浏览器矩阵

**【已核实】为什么不能简单地"到处传 `{ imageOrientation: 'from-image' }`"：** WebIDL 规定把字符串转成枚举类型时，若不在枚举值集合内则抛 `TypeError`；字典成员的枚举转换同样会抛（不是静默忽略；属性赋值才是特例忽略）。 —— WebIDL #es-enumeration/ #es-dictionary，<https://webidl.spec.whatwg.org/#es-enumeration>；澄清见 <https://www.w3.org/Bugs/Public/show_bug.cgi?id=26767>；Chromium 早年在字典枚举上落地"抛错"的实现见 <https://codereview.chromium.org/561633003/>。

推论（**【已核实】**）：在 Chrome < 112 / Firefox < 111 / Edge < 112 上，`createImageBitmap(file, { imageOrientation: 'from-image' })` 会**抛 TypeError、promise 被 reject**，而**这些浏览器本来就已经应用了 EXIF**。也就是说这个"修复"恰恰砸在不需要修的浏览器上。

可选修复（按最小改动排序）：

1. **不做任何事，只收窄支持声明（最省）**：把这几个路径的行为差异写进兼容说明，Safari 目标版本要求 ≥ 16.4；对更旧 Safari 明确不支持带方向标记的 Blob 渲染。**不新增代码**。
2. **能力探测 + try/catch 回退（次省）**：`try { await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { await createImageBitmap(file) }`。在旧引擎上会走 catch 分支——但旧 Safari 的 no-options 分支**同样不应用 EXIF**，因此该方案**修不好旧 Safari**，只保证不抛异常。**不能单独作为修复依据。**
3. **自行读取并归一化方向（唯一真正修好旧 Safari 的方案）**：`exif-js` 已在依赖里（`services/uploadFiles.ts:1`），可复用其 `EXIF.readFromBinaryFile` 读 `Orientation`；若为 5–8 且当前引擎的 `createImageBitmap` 未应用方向，则在导入阶段把方向**烘焙进像素**（旋转到正立，或转成无方向标记的稳定中间态），使两条路径看到同一份像素。代价：多一次解码/绘制，需按 tag 值做 90° 步进的规范化。
4. 折中：只在检测到"引擎会忽略 Blob 方向"时启用方案 3（探测方式：对同一 Blob 同时用 `<img>` 与 `createImageBitmap` 读尺寸，宽高比不一致即判定为不一致引擎），避免对 Chrome/Firefox 增加额外开销。

**支持矩阵（`{ imageOrientation: 'from-image' }` 是否足够）：**

| 浏览器 | 传 `from-image` 是否安全 | 是否足够修好 EXIF | 说明 |
|---|---|---|---|
| Chrome/Edge 112+ | 安全 | 是（但默认就已是该行为） | 属冗余 |
| Chrome/Edge 81–111 | **抛 TypeError** | 否（本来已应用） | 不可传 |
| Firefox 111+ | 安全 | 是（冗余） | — |
| Firefox 77–110 | **抛 TypeError** | 否（本来已应用） | 不可传 |
| Safari 16.0–16.3 | 安全（值名已识别） | **否**（Blob 路径仍未应用） | 需方案 3 |
| Safari < 16 | **抛 TypeError** | 否 | 需方案 3 |
| Safari 16.4+ | 安全 | 是（默认已是） | 冗余 |

**能确定的结论**：仅靠传 `{ imageOrientation: 'from-image' }` **不足够**，也不安全。

---

## 问题 2：浏览器端"水平线/歪斜角"检测，什么算法合适

约束回顾：纯本地、无新依赖（不引 opencv.js）、最长边下采样到 ~512px 后**几百毫秒内**跑完、精度 0.1° 量级、需要能判定"没有可靠水平线"。

### 2.1 候选算法对比

| 算法 | 原理一句话 | 512×512 的复杂度量级 | 精度 | 鲁棒性（有地平线 / 无水平线 / 逆光低对比 / 竖构图） | 已知失败模式 |
|---|---|---|---|---|---|
| **梯度方向直方图**（gradient direction histogram） | 统计边缘梯度的方向直方图，直线方向 = 主梯度方向 ±90°，取直方图峰值 | 计算一次梯度 O(H·W)=262k 次 + 直方图 O(H·W)；**~0.5–2M 次运算，个位～数十 ms** | 峰值加抛物/二次插值可到 0.1° 量级 | 地平线：好；无水平线：易给出"最强边缘方向"（可能是竖直/斜向）；逆光低对比：幅值加权可弱化噪声；竖构图：会把竖线当成候选 | 主方向可能来自竖直结构（建筑）、强纹理织物、天空占比过大导致梯度稀疏；对"到底是水平还是竖直"无法直接区分，需靠角度归约判断 |
| **Hough 变换（含概率 Hough / PPHT）** | 每个边缘点在 (ρ,θ) 空间投票，累计器峰值即直线 | 标准 Hough：O(N_edges·N_θ)。512² 强边缘 ~5k–20k 点，N_θ=180（1°）→ **0.9M–3.6M 次投票**；若要 0.1° 全范围（900 箱）→ 约 5 倍，~200ms 量级 | 峰值 + 二次拟合可到亚度；0.5° 分箱是文献常用值 | 地平线：好；无水平线：峰值低或弥散 → 天然可给"无建议"；低对比：需先用 Canny 阈值化；竖构图：可在 ±45° 角度窗内搜索以排除竖直 | 长直物体（铁轨、栏杆、电线）会抢票；子区域 bug（Chrome/Safari 在 EXIF+子矩形下有历史缺陷，见 §1.2）；参数（阈值、ρ/θ 分辨率）敏感 |
| **投影剖面方差最大化**（projection profile variance） | 把图按角度投影成 1D 直方图，取使"剖面方差最大/剖面导数平方和最大"的角度 | 朴素"每角度重投影"= O(N_θ·H·W)：180°×512² = **47M 次** → 数百 ms～秒级；必须两级/层级搜索（Baird）或整数剪切优化 | 精度受角度步长限制；越小步长代价越大 | 地平线：好；低对比：差（方差峰变宽、峰高下降）；无水平线：峰宽且平 | 多列/多结构错位会削弱方差；非文本大面积半调/纹理区会加噪；文献指出精度仅在 ±10°–15° 内可靠 |
| **Radon 变换** | 与投影剖面数学等价（沿指定方向积分），可用 FFT 加速 | 与投影剖面相仿；FFT 加速后约 O(N_θ·H·W log) 但实现重 | 同投影剖面 | 同投影剖面 | 同投影剖面 |
| **边缘方向投票（Sauvola/Sun 式）** | 把图分块求"局部主方向"，投向角度直方图，取峰值 | 与梯度方向直方图同量级，但块级归一化略增开销 | 亚度 | 对文本/结构体好；对自然场景（无长直线）假设不成立 | 假设"多数梯度垂直于文本行"，在自然照片上不成立 |
| **ML 回归（如 Fischer 2015）** | CNN 直接回归图片方向角 | 不满足"无新依赖 / 轻量"约束 | ±30° 下平均误差 ~3° | 无长直线场景明显优于以上所有传统方法 | 需模型体积/推理时间，违背本地无依赖约束（此处仅作基线参考） |

**量级估计的依据：**
- 投影剖面方差法、Hough 法、Radon 法的等价性与复杂度，见 Leptonica《Analysis of Document Skew》（Bloomberg）——<http://www.leptonica.org/papers/docskew.pdf>；文档歪斜方法综述（Rehman & Saba 2011）——<https://www.tandfonline.com/doi/full/10.1080/08839514.2011.607009>；另一份综述 PDF——<http://www.rebe.rau.ro/RePEc/rau/jisomg/WI15/JISOM-WI15-A10.pdf>
- Hough 用于歪斜的经典工作是 Srihari & Govindaraju 1989；投影剖面由 Postl 1986 提出、Baird 1987 用连通域底边中点做投影并层级细化（以上均见上述两份综述）。梯度方向直方图由 Sauvola & Pietikäinen 1995、Sun & Si 1997 提出。
- **自然图像（非文档）** 的实测基线很有参考价值：Fischer/Dosovitskiy/Brox 2015《Image Orientation Estimation with Convolutional Networks》用 **Hough-var / Hough-pow / Fourier** 三种传统基线，**Hough 分箱 0.5°、并把方向空间折叠到 [0°,90°)**，报告 ±30° 场景传统方法平均误差明显高于网络——<https://lmb.informatik.uni-freiburg.de/Publications/2015/FDB15/image_orientation.pdf>。**0.5° 分箱 + 折叠到 90°** 是可直接借用的参数起点。
- 面向"照片里的地平线"的专门工作：Koo & Cho 2013《Skew estimation of natural images based on a salient line detector》——**先用长块边缘检测器得到边缘图，再用概率 Hough（PPHT）+ 细化，对每条线加权投票**，明确为处理"微弱/杂乱地平线"设计——<https://doi.org/10.1117/1.jei.22.1.013020>。Shen 等 2012《A Hierarchical Horizon Detection Algorithm》同样采用**粗级探测（低通+ Canny + Hough）+ 细级调整**的两级结构——<https://doi.org/10.1109/lgrs.2012.2194473>。
- **失败模式的公开证据**：自动透视/水平线校正专利 US20190260939A1 明确指出"取最长线段当主导线"会在铁轨/汇聚线上出错——<https://patents.google.com/patent/US20190260939A1/en>；地平线检测开源实现 apsai/horizon-detection 记录"水天边界、太阳入镜/云层逆光"是主要失败场景——<https://github.com/apsai/horizon-detection>；"亚特兰大世界假设"失效会让基于线段的整幅矫正失败（Lee 等《Automatic Upright Adjustment of Photographs》）——<https://cg.postech.ac.kr/papers/06_Automatic-Upright-Adjustment-of-Photographs-with-Robust-Camera-Calibration.pdf>。

### 2.2 推荐：两级（粗筛 + 细化），而不是单一算法

理由：单一算法的两种极端都不好——梯度方向直方图极快但难以区分"水平"还是"竖直"，且拿不出可信的"无建议"判据；投影剖面/Radon 全角度扫描在 512² 上要 47M 次运算、逼近或超出几百 ms 预算。分级后各取所长，且文献里的地平线检测本来就多用层级结构（Shen 2012；Baird 的层级角度搜索）。

**推荐流程（仅描述算法与参数，不含代码）：**

1. **预处理**：下采样到最长边 512；转灰度；轻高斯或箱式模糊去噪（对应 apsai 实现里的高斯去噪）。
2. **粗筛（一级）**：幅值加权的梯度方向直方图（Sobel/Prewitt），分箱 0.5°–1°，**将方向折叠到 [0°,90°)**（借 Fischer 2015 基线的做法）。取峰值 → 得到候选直线角的粗值。
3. **细化（二级）**：在粗值 ±3° 窗口内，用 Hough 累计器/投影剖面方差以 0.05°–0.1° 步长细化；峰值位置做二次（抛物线）插值，得到亚度精度。范围只需覆盖 ±45°（与产品角度范围一致），单侧窗口很小 → 代价可控。
4. **极性判定**：细化结果归约到 `[-45°, 45°]`；接近 ±90° 的候选一律判为"这是竖直结构，不是水平线"。**不做**"水平/竖直都校正"（PRD 已列为 Out of Scope）。

**置信度定义（建议）**：用细化峰值的"显著度"而非绝对值。可组合：
- 峰值 / 均值（或峰值 / 次高峰）的比值——越接近 1 越不可信；
- 参与投票的有效边缘能量占比（低对比/纯天空时应很低）；
- 粗筛与细化的角度偏差是否在窗口内（不一致则可疑）。

**建议阈值（起点，需用合成夹具标定）【未核实推断】**：
- 显著度比值 < ~1.3–1.5 → 无建议；
- 有效边缘能量占比 < 某比例（例如 < 1% 强边缘像素）→ 无建议；
- 细化得到的 |θ| > 10°–15° → 无建议（结合 Fischer 2015 的观察：±45° 内水平/竖直易混淆，越界应保守）。

**"无建议"判定条件（任一成立即返回"未检测到"，不改动当前角度）**：
1. 峰值显著度低于阈值（直方图过平）；
2. 有效边缘/梯度能量不足（低对比、纯天空、失焦）；
3. 最佳角落在竖直/对角线区间（|θ| 超过约 10°–15°），或粗筛与细化结果矛盾；
4. 存在多个可比峰值（歧义），无法择一；
5. 竖构图且未找到与画幅方向一致的水平线。

> 与 PRD R3 的对应：以上 1–5 覆盖了"有明确水平线 / 已经水平（角度≈0）/ 无可靠水平线 / 竖构图 / 检测失败"五类分支。

---

## 问题 3（次要）：Lightroom Classic 的「裁切并拉直」面板

**【已核实】官方文档：**
- Crop and Straighten photos（Lightroom Classic）——<https://helpx.adobe.com/lightroom-classic/desktop/help/crop-rotate-straighten.html>
- Adobe Learn: Crop and straighten your photos——<https://www.adobe.com/learn/lightroom-classic/web/crop-straighten-photo>
- 键盘快捷键——<https://helpx.adobe.com/au/lightroom-classic/help/keyboard-shortcuts.html>
- 法语帮助页（含旋转轴说明、叠加网格）——<https://helpx.adobe.com/fr/lightroom-classic/help/retouch-photos.html>

**交互与参数：**

| 控件 | 语义与范围 | 来源 |
|---|---|---|
| Angle 滑杆 | 手动旋转图像；**范围 ±45°** | Photo.SE 明确"Crop & Straighten Angle 范围 ±45°"（对比 Lens Corrections 的 ±10°）——<https://photo.stackexchange.com/questions/21994/why-are-there-two-rotation-controls-in-lightroom-and-how-do-they-differ> |
| 角度精度/步长 | 官方文档未给出数值；**【未核实推断】** 界面显示/键入通常到 0.1° 或更细 | 官方文档未载明 |
| Auto | 一键自动拉直（自动水平线检测，写回角度） | 官方帮助页"Auto: Straighten the image automatically." |
| Angle 工具（拉直标尺） | 沿用户想变水平的线段拖拽，释放后按该线水平自动旋转 | Adobe Learn 第 3 步 |
| 拖拽旋转 | 在裁切框外拖动出现弯曲双箭头，旋转图像；**旋转轴 = 裁切矩形中心** | 法语帮助页（"L'axe de rotation est le centre du rectangle de recadrage."） |
| Aspect Ratio | 可选固定比例或自定义；最多保存 5 个自定义比例；`Original` 表示原图比例；X 键切换横竖 | 官方帮助页 |
| 锁定图标（Lock） | 锁定当前比例 → 拖拽裁切手柄时等比缩放；解锁 → 自由改宽高 | 官方帮助页 + Adobe Learn 第 5 步 |
| Constrain to Image | 让裁切框留在影像区域内；**仅在应用了镜头校正 / Transform 工具时有意义** | 官方帮助页明确"applicable only when you apply Lens Corrections or the Transform tool" |
| 网格叠层 | 裁切时显示三分线；旋转时显示更细的网格辅助对齐直线 | 法语帮助页 |
| 快捷键 | R = 裁切工具；A = 约束比例；Shift+A = 用上一次比例裁切 | 快捷键页 |

**关键语义辨析——"锁定"与"影像限制"到底管什么：**
- **Lock 只管"形状比例"**，不管尺寸或构图位置。Adobe 社区专家原话："Aspect Ratio lock refers only to preserving the crop's shape proportion, not its dimensions or its pictorial composition."
- **一旦旋转/移动/缩放到裁切框某角触及原图边界，Lightroom 会自动缩小裁切尺寸以避免出现白边**（例如 6240×4160 → 6211×4141）。这与 Transform 面板里可关闭的"Constrain Crop"不同：主裁切工具**始终**不产生白边。 —— <https://community.adobe.com/t5/lightroom-classic-discussions/changing-the-angle-in-the-crop-tool-does-not-keep-quot-locked-quot-aspect-ratio/m-p/14186729>

> 对 FilmFrame 的意义：PRD 已把"成片比例固定为 135 片门、旋正空角由自动放大补满"写死，等价于 Lightroom 里"Lock 常开 + 始终不产生白边"的退化情形。

---

## 对 FilmFrame 的直接影响

### (a) 必须处理的正确性问题

1. **双路径方向一致性（最高优先）。** `<img>`（`CropEditor.tsx:245-248`、`App.tsx:190` 的 `readImageSize`）在 Chrome 81+/Firefox 77+/Safari 13.4+ 上给出**旋转后**尺寸；`createImageBitmap(file)`（`services/filmWorker.ts:352/496/538/576/679/871/919/952`）在 Chrome/Firefox 上同样应用 EXIF，但 **Safari（Blob 源、约 < 16.4）不应用**。两者宽高比不同会让裁切/角度整体错位。项目把 iPhone Safari 列为必过真机项（`README.md:205`），因此不能忽略。
   - **确定结论**：不是"可能不一致"，而是"Safari 旧版必然不一致，其余一致"。
   - 处理选项见 §1.4；**仅传 `{ imageOrientation: 'from-image' }` 不够且不安全**（旧引擎抛 TypeError）。
2. **方向标记照片的验收证据缺口。** 仓内文档已自认此点："EXIF orientation 是否已被 `Image` / `createImageBitmap` 统一处理依赖浏览器，需要目标浏览器实测。"（`docs/project/rendering.md:130`）。在未确认前，**不得声称支持带方向标记的照片**（PRD Risks 已列）。
3. **HEIC 路径的【未核实推断】**：`services/heicConversion.ts:36-40` 用 `heic-to` 把 HEIC 重新编码为 JPEG。转换后的 JPEG **是否携带原方向标记未知**。两条渲染路径都读这个转换后的 JPEG，因此大概率彼此一致；但若转换丢失方向信息，用户会看到"照片没被摆正"。建议单独核实（不在本任务核心范围）。
4. **Render key 必须纳入新角度字段。** `createRenderTransformKey`（`services/renderTransform.ts:42`）目前只序列化 focusX/focusY/zoom/quarterTurns；新增旋正角若不进 key，改角度不会触发重渲（PRD R6/R7 已列为要求）。`quantize` 当前精度为 1e-4（`services/renderTransform.ts:22`），满足 0.01° 需求，无需改动。

### (b) 推荐的算法与参数

- **两级方案**：粗筛 = 幅值加权梯度方向直方图（0.5°–1° 分箱，方向折叠到 [0°,90°)）；细化 = 在 ±3° 窗口内用 Hough/投影剖面方差以 0.05°–0.1° 步长 + 二次插值。
- **搜索范围**：只需 ±45°（与产品角度范围对齐）；**不做**水平+竖直同时校正。
- **置信度**：峰值显著度（峰/均值或峰/次峰）+ 有效边缘能量占比 + 粗细结果一致性；阈值先用合成夹具标定。
- **无建议条件**：见 §2.2 的 1–5 条。
- **不引入依赖**：全部基于 `ImageData` + 类型化数组实现；`resizeWidth/resizeHeight`（Chrome 54+/FF 98+/Safari 15+）可用于下采样，但也可直接在 Canvas 上 `drawImage` 缩放。

### (c) 建议保留 / 省略的界面控件

| Lightroom 控件 | FilmFrame 建议 | 理由 |
|---|---|---|
| Angle 滑杆 + 数值输入（±45°） | **保留** | 与 PRD R1/R4 完全一致 |
| Auto（一键检测） | **保留** | PRD R3 核心 |
| Reset | **保留** | 与现有"重置"合并，口径需在 design.md 明确（PRD R4） |
| 90° 旋转（R/X 式） | **保留** | 现有 `quarterTurns` 已实现 |
| Angle 拉直标尺（沿线拖拽） | **可省略** | 需要额外命中测试与直线拾取 UI；产品核心诉求是"自动 + 滑杆微调"（PRD Confirmed Decisions）。若省略，Auto + 滑杆已覆盖 |
| Aspect Ratio 下拉（Original/自定义/固定） | **省略** | 成片比例固定为 135 片门（PRD Confirmed Decisions：不提供自由比例成片） |
| Lock 图标 | **省略** | 比例锁定在固定成片比例下无意义；"Lock 只管形状比例"这一语义在无自由比例时不适用 |
| Constrain to Image | **省略并恒成立** | PRD 已规定"旋正空角自动放大补满、裁切框恒在画面内"——等价于 Constrain 恒开，无需暴露 |
| 三分线 / 旋转细网格叠层 | **保留三分线** | 现有 `CropEditor.tsx:263-267` 已有三分线；旋转细网格可作为可选增强，非必需 |
| 影像限制的语义 | 在 FilmFrame 里退化为"恒真" | 见上，无需独立控件 |

---

## 附：仓内相关文件（已核对）

| 文件:行 | 作用 |
|---|---|
| `components/CropEditor.tsx:241-262` | `<img src={sourceUrl}>` + `naturalWidth/naturalHeight` → `imageSize`（**旋转后**尺寸） |
| `App.tsx:190` | `readImageSize` 用 `<img>.naturalWidth/naturalHeight`（**旋转后**） |
| `services/uploadFiles.ts:1,12-32` | 已依赖 `exif-js`，但**只读 DateTimeOriginal，未读 Orientation** |
| `services/uploadFiles.ts:47,109-117` | `sourceWidth/sourceHeight` 来自 `readImageSize` |
| `services/filmWorker.ts:352,496,538,576,679,871,919,952` | `createImageBitmap(file)` 不传 options → 得到另一套 `img.width/height` |
| `services/heicConversion.ts:36-40` | HEIC→JPEG 重新编码（方向标记是否保留**未核实**） |
| `services/renderTransform.ts:5,24,42` | `DEFAULT_RENDER_TRANSFORM` / `normalizeRenderTransform` / `createRenderTransformKey`（新角度字段必须进 key） |
| `services/filmGeometry.ts:192` | `drawImageCoverWithTransform`（只支持 90° 步进） |
| `docs/project/rendering.md:130` | 仓内已声明 EXIF 一致性"依赖浏览器，需实测" |
| `README.md:202-206` | 目标浏览器：Chromium 全量、Firefox/桌面 WebKit 聚焦、iPhone Safari 真机必过 |

## 参考链接汇总

**EXIF Orientation**
- WHATWG HTML（ImageBitmapOptions 默认 `from-image`；`none` 改名注记）—— <https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html>
- MDN `createImageBitmap()` —— <https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap>
- MDN `image-orientation`（初始值 `from-image`）—— <https://developer.mozilla.org/en-US/docs/Web/CSS/image-orientation>
- CSS Images Module Level 3 —— <https://drafts.csswg.org/css-images-3/#the-image-orientation>
- caniuse：`css-image-orientation` —— <https://caniuse.com/css-image-orientation>
- caniuse：`createImageBitmap` 的 `from-image` 值 —— <https://caniuse.com/mdn-api_createimagebitmap_options_imageorientation_parameter_from-image>
- caniuse：`createImageBitmap` 的 `resizeWidth` —— <https://caniuse.com/mdn-api_createimagebitmap_options_resizewidth_parameter>
- WHATWG PR #5358（naturalWidth/Height 受方向元数据影响）—— <https://github.com/whatwg/html/pull/5358>
- Bugzilla 1566316（Firefox naturalWidth 方向，77 修复）—— <https://bugzilla.mozilla.org/show_bug.cgi?id=1566316>
- WHATWG issue #8085（`none`→`from-image` 改名）—— <https://github.com/whatwg/html/issues/8085>
- WHATWG issue #7210（heycam 实测 Chrome/FF 应用、Safari 忽略）—— <https://github.com/whatwg/html/issues/7210>
- WHATWG issue #4495（Chrome 默认 `from-image`，canvas 也应用方向）—— <https://github.com/whatwg/html/issues/4495>
- WebKit 231063（ImageBitmap 应遵循 EXIF；Safari 15.2）—— <https://bugs.webkit.org/show_bug.cgi?id=231063>
- WebKit 237895（Blob 源丢失 EXIF，仍未修）—— <https://bugs.webkit.org/show_bug.cgi?id=237895>
- WebKit 242137 —— <https://bugs.webkit.org/show_bug.cgi?id=242137>
- WebKit 250476（值名改名）—— <https://bugs.webkit.org/show_bug.cgi?id=250476>
- Chromium 源码 `image_bitmap_factories.cc`（Blob 源读解码器方向）—— <https://chromium.googlesource.com/chromium/src/+/6839fd62db0e0a3b7b0434e907626da7116c3895/third_party/blink/renderer/modules/canvas/imagebitmap/image_bitmap_factories.cc>
- TimonVS 最小复现（Safari 16.1 坏 / STP156 好 / FF105 好）—— <https://github.com/TimonVS/image-bitmap-reproduction>
- WPT `createImageBitmap-exif-orientation.html`（仅 Image 元素源）—— <https://raw.githubusercontent.com/web-platform-tests/wpt/master/html/canvas/element/manual/imagebitmap/createImageBitmap-exif-orientation.html>
- WebIDL 枚举转换抛 TypeError —— <https://webidl.spec.whatwg.org/#es-enumeration>；澄清 <https://www.w3.org/Bugs/Public/show_bug.cgi?id=26767>；Chromium 实现 <https://codereview.chromium.org/561633003/>

**歪斜/水平线检测**
- Leptonica《Analysis of Document Skew》（Bloomberg）—— <http://www.leptonica.org/papers/docskew.pdf>
- 文档歪斜方法综述（Rehman & Saba 2011）—— <https://www.tandfonline.com/doi/full/10.1080/08839514.2011.607009>
- 歪斜检测综述 PDF —— <http://www.rebe.rau.ro/RePEc/rau/jisomg/WI15/JISOM-WI15-A10.pdf>
- Fischer/Dosovitskiy/Brox 2015（Hough-var/Hough-pow 基线，0.5° 分箱，折叠到 90°）—— <https://lmb.informatik.uni-freiburg.de/Publications/2015/FDB15/image_orientation.pdf>
- Koo & Cho 2013（显著直线检测 + PPHT + 加权投票，面向自然图像）—— <https://doi.org/10.1117/1.jei.22.1.013020>
- Shen 等 2012（层级地平线检测：粗 + 细）—— <https://doi.org/10.1109/lgrs.2012.2194473>
- US20190260939A1（自动透视/水平线校正；最长线段启发式的失败）—— <https://patents.google.com/patent/US20190260939A1/en>
- apsai/horizon-detection（水天边界、逆光为主要失败场景）—— <https://github.com/apsai/horizon-detection>
- Lee 等（Automatic Upright Adjustment；亚特兰大世界假设失效）—— <https://cg.postech.ac.kr/papers/06_Automatic-Upright-Adjustment-of-Photographs-with-Robust-Camera-Calibration.pdf>

**Lightroom Classic**
- Crop and Straighten photos（官方帮助）—— <https://helpx.adobe.com/lightroom-classic/desktop/help/crop-rotate-straighten.html>
- Adobe Learn：Crop and straighten your photos —— <https://www.adobe.com/learn/lightroom-classic/web/crop-straighten-photo>
- 键盘快捷键 —— <https://helpx.adobe.com/au/lightroom-classic/help/keyboard-shortcuts.html>
- 法语帮助页（旋转轴/网格）—— <https://helpx.adobe.com/fr/lightroom-classic/help/retouch-photos.html>
- Photo.SE：Angle 范围 ±45° —— <https://photo.stackexchange.com/questions/21994/why-are-there-two-rotation-controls-in-lightroom-and-how-do-they-differ>
- Adobe 社区：比例锁定语义 + 旋转自动缩小裁切 —— <https://community.adobe.com/t5/lightroom-classic-discussions/changing-the-angle-in-the-crop-tool-does-not-keep-quot-locked-quot-aspect-ratio/m-p/14186729>
