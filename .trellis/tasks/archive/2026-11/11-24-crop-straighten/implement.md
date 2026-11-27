# 执行计划：父任务

父任务只做编排与集成评审，不直接实施，不 `task.py start`。

## 归属与顺序

| 阶段 | 归属 | 内容 | 门禁 |
| --- | --- | --- | --- |
| 1 契约 | 子 A | `angleDeg` 类型、归一化、render key、placement 通用化、守卫删除与 0 归一化、反解加 bias | CA1（placement 层逐位相等） |
| 2 绘制 | 子 A | 片门中心的旋转绘制，主线程与 Worker 同步 | CA2 / CA3（8×8 块对比） |
| 3 界面 | 子 A | 角度滑杆 + 数值输入 + 重置 + 有效缩放读出；matrix 预览同源 | 390px 与既有 E2E 契约不破 |
| 4 交互换算 | 子 A | 拖拽 / 方向键 / 滚轮 / canPan 的 −θ 换算 | θ≠0 的跟手与锚点单测 |
| — | — | **子 A 收尾并通过 CA1–CA5 后，子 B 才开工** | — |
| 5 自动检测 | 子 B | `services/autoStraighten.ts`、坐标系对齐、状态机、夹具标定 | 真实照片误差分布 + 假阳性为 0 |
| 6 集成 | 父任务 | 合并后全量验证、文档清单核对、CA6–CA8 | 全绿 |

子 B 的 `implement.md` 里必须重新声明"依赖子 A 完成"这条顺序，不能靠树位置隐含。

## 门禁定义

- **CA1 是硬门**：θ=0 时 `scale / offsetX / offsetY / drawWidth / drawHeight` 与旧公式逐位相等。这是唯一"逐位"级别的门槛，因为它真能达成（`cos 0 = 1`、`sin 0 = 0`、`bias = +0`）。
- **CA2 / CA3 用块对比**，不要求逐像素：同路径、`grainIntensity = 0`、解码后像素、8×8 块均值、`maxAbs < 4`，复用 `tests/e2e/routeComparison.ts` 的既有口径。颗粒使用未播种的 `Math.random()`（`services/filmTexture.ts:28,63,80-85`），逐像素不可复现。
- **CA4** 用旋转后的局部坐标验证片窗四角被覆盖，不得沿用 θ=0 的 `offset ≤ 0` 不等式。

## 回滚

`类型 + normalize + render key + 全部字面量与测试 + 绘制 + 交互换算` **整体进退**。禁止只退一半：若 `angleDeg` 仍进 key 而绘制忽略角度，用户设过的角度会被静默丢弃，且过期判定不报错。回滚后必须重跑 CA1 与 CA5。

## 文档同步

按 `design.md` 第 7 节的显式清单逐项处理（`docs/project/rendering.md`、`docs/project/product-workflows.md`、`docs/project/file-map.md`、`README.md`、`PRODUCT.md`、三份 `.trellis/spec/frontend/*.md`）。无需改动的项要在结论里明说，不要用"若行为变化则更新"的模糊措辞代替。

## 集成评审（父任务持有）

- [x] 子 A 与子 B 都已完成后，合并结果上跑 `npm run check`、`npm run test:e2e`、`git diff --check`。
- [x] CA1–CA8 逐条对证据；未执行或未通过的项标为未验证，不计入通过。
- [x] 全页面只有一处 `NNN%` 文本节点（既有 `frontend-redesign.spec.ts:784-786` 是唯一可见性断言）。
- [x] 390px：`frontend-redesign.spec.ts:797-826` 的 stage/controls 断言与「完成」可达性仍成立。
- [x] 文档清单逐项核对完毕。
- [x] 明确记录不可验证项：真实 GPU、真机 iOS Safari、Safari <16.4、生产环境。

## 最终验收

| 门槛 | 复验证据 |
| --- | --- |
| CA1 | `renderTransform.test.ts` 验证旧放置公式逐位相等，覆盖无溢出和零焦点。 |
| CA2、CA3 | [渲染像素比对](evidence/render-pixel-parity.md) 八项均通过。 |
| CA4、CA5 | 单测验证旋转后片窗四角覆盖，以及单张与长条结果键随角度变化。 |
| CA6 | Chromium 裁切用例确认构图控件名称为「角度」，物理 135 设置的「拉直」经源码核对仍独立。物理栅格单测验证 3° 与 12° 合成 15°。 |
| CA7 | 核对渲染、产品流程、文件映射、README、PRODUCT 和三份 frontend spec。同步检测方法及物理拉直交互，其余条目已有对应说明。 |
| CA8 | `npm run check` 通过，包括 437 项单测、光谱一致性、类型检查和构建。Terra 在 Chromium、Firefox 和 WebKit 跑完配置的 152 项 E2E，147 通过、0 失败、5 项按硬件 WebGL2 能力跳过（32.1 分钟）。`git diff --check` 通过。Chromium 构图用例覆盖唯一缩放文本、390px 「完成」、异步取消及方向键平移。 |

[自动旋正验收](../11-24-crop-straighten-auto-level/evidence.md)覆盖 6 张人工标注照片，中位误差 0.254°、P90 1.918°，7 个失败场景零误报。真实 GPU、iPhone Safari 真机、Safari <16.4、生产环境未验证。
