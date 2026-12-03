<!-- TRELLIS:START -->
# Trellis Instructions

These instructions are for AI assistants working in this project.

This project is managed by Trellis. The working knowledge you need lives under `.trellis/`:

- `.trellis/workflow.md` — development phases, when to create tasks, skill routing
- `.trellis/spec/` — package- and layer-scoped coding guidelines (read before writing code in a given layer)
- `.trellis/workspace/` — per-developer journals and session traces
- `.trellis/tasks/` — active and archived tasks (PRDs, research, jsonl context)

If a Trellis command is available on your platform (e.g. `/trellis:finish-work`, `/trellis:continue`), prefer it over manual steps. Not every platform exposes every command.

If you're using Codex or another agent-capable tool, additional project-scoped helpers may live in:
- `.agents/skills/` — reusable Trellis skills
- `.codex/agents/` — optional custom subagents

Managed by Trellis. Edits outside this block are preserved; edits inside may be overwritten by a future `trellis update`.

<!-- TRELLIS:END -->

## 开发分工

按架构设计、代码实施、测试验收的顺序交接。

- 架构设计由 `gpt-6.2-sol`（`high`）负责，明确方案、影响范围、实施步骤和验收标准，再交给实施代理。
- 代码实施由 `gpt-6.2-sol`（`medium`）负责，按架构方案修改代码及相关测试代码，完成后将改动和验收范围交给测试代理。
- 所有测试执行与验收由 `gpt-6.1-terra`（`high`）负责，包括定向测试、全量测试、构建、其他自动化检查，以及浏览器访问、交互和页面验证。

派发前核对工具是否支持所需的模型、思考度和能力。存在缺口时，说明具体缺口，并按用户指示安排替代。用户在本轮明确指定其他模型或分工时，以本轮指示为准。

## 浏览器规则

- 浏览器操作优先使用隔离的云端浏览器页面或独立的无头浏览器环境。
- 严禁占用用户的本地前台窗口、现有标签页、键盘、鼠标或对话框。
- 缺少可用的后台浏览器方式时，报告具体限制及受影响的操作。
