# Resume project descriptions

Author: Jialei Liu. These descriptions cover implemented capabilities. Use public verification results separately when they have been recorded; no time-saving or productivity percentage is claimed.

## English

**Agent Team Manager — Creator and Lead Implementer**

Designed and implemented a manager-led multi-agent collaboration toolkit with a reusable operating skill, deterministic task-allocation commands, and local observability, using Node.js built-ins with no runtime package dependencies. Built a task registry, structured JSON handoffs, CLI status views, and a static HTML dashboard to support manager-led coordination and recovery of work context.

- Implemented dependency-aware assignments and dedicated handoff files; kept host execution separate from recorded task state.
- Linked task ownership and worker assignments; surfaced stale reports, blockers, duplicate assignments, and incomplete evidence.
- Added revision and artifact checks to distinguish worker completion reports from manager acceptance, with revision-aware stage acceptance records.
- Implemented an optional read-only adapter for local Codex session state and logs, keeping requested models separate from observed models.
- Prepared synthetic demonstrations, collector tests, and public-distribution audit tooling while separating generated runtime data from source.

**Compact version:** Created Agent Team Manager, a Node.js toolkit for multi-agent task tracking, structured handoffs, and local session observability. Implemented CLI/HTML views and revision-aware evidence checks to support manager-led coordination and review.

## 中文

**Agent Team Manager — 项目主导与核心实现（Jialei Liu）**

设计并实现以 Manager 为统一入口的多 Agent 协作工具包，包含可复用 Skill、任务分配脚本及本地观察，基于 Node.js 原生模块，无运行时包依赖。构建任务台账、结构化 JSON 交接、CLI 状态视图与 HTML 看板，支持 Manager 统一协调与工作上下文恢复。

- 实现依赖检查、独占分配和专属交接文件，将宿主执行与台账状态分开记录。
- 建立任务归属与 Worker 活动任务的关联检查，呈现交接过期、阻塞、重复分派和证据缺失。
- 实现版本与产物检查，以及关联当前版本的阶段验收记录，区分 Worker 自报完成与 Manager 验收。
- 实现显式启用的本地 Codex 会话状态与日志只读适配器，区分请求模型和实际观察到的模型。
- 配套合成演示、采集器测试与公开分发审计工具，将生成的运行数据与公开源码分离。

**精简版本：** 主导实现 Agent Team Manager，以 Node.js 构建多 Agent 任务台账、结构化交接和本地会话观察工具；通过 CLI/HTML 看板及关联版本的证据检查，支持 Manager 统一协调与验收。

## Claim boundaries

The repository does not independently spawn or message agents; those actions belong to the surrounding agent environment. Do not describe it as implementing automatic scheduling, model routing, autonomous repair or reassignment, or proven productivity improvements. Local observations and existing evidence files support review without independently proving task correctness.
