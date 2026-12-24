# Agent Team Manager

[English](README.md) | **简体中文**

早期版本（0.1.0）。任务记录和模拟示例已实现；真实 Agent 执行依赖宿主提供的工具。

和你自己的 AI Agent 对话，让它组织多个专注于不同任务的 Agent，并向你汇报结果。

这套工作流可用于软件开发、研究和写作。你设定目标、做关键决策；Manager 协调 Worker、检查证据，保存交接记录，让下一次会话能够继续。

![你、Manager 和 Worker 如何协作](docs/images/overview.svg)

## 项目提供什么

| 组成       | 用途                                                       |
| ---------- | ---------------------------------------------------------- |
| 协作 Skill | 指导任务拆分、Worker 选择、会话复用、独立审查和恢复。      |
| 任务脚本   | 检查依赖和独占分派，记录交接，并按当前版本验收。           |
| 本地观察器 | 在 CLI 和 HTML 中展示任务汇报，以及可选的 Codex 会话活动。 |
| 离线指南   | 用交互式流程图解释协作方法。                               |

启动 Agent 和发送消息依赖 Codex 等宿主提供的工具。本项目提供协作指令和任务记录脚本，目前没有独立运行的自动调度器或模型切换功能。

## 团队如何推进工作

分派前明确验收标准。Worker 返回产出和交接记录，Manager 检查证据、要求修复，并记录验收结果。

![分派、审查、修复和验收流程](docs/images/work-loop.svg)

例如，你要求 Agent 编写指南并验证示例。Manager 将写作和审查交给不同的 Worker，核对结果，把需要你决定的问题带回来。你不必分别维护每个 Worker 的对话。

## 运行模拟团队示例

需要 **Node.js 24 或更新版本**，没有运行时 npm 包依赖。

```sh
git clone https://github.com/jialeiliu-research/agent-team-manager.git
cd agent-team-manager
npm run team:demo
npm run site
```

示例记录一个已验收的写作任务和一个审查任务，不调用模型。每次运行创建新的工作区，并保留旧记录。打开命令输出的 `Dashboard:` 路径查看状态，目录位于 `.runtime/team-demo/run-*/`。

![模拟任务和交接看板](docs/images/team-demo.svg)

_图片来自全新生成的模拟数据，并非真实会话截图，也不代表已验证的效率提升。图片标签使用英文。_

## 交给你自己的 Agent 使用

把仓库链接或本地路径交给你的 Agent，再复制下面的指令。你继续和这个 Agent 对话，由它协调 Worker 并向你汇报。

<details>
<summary>展开并复制给你的 Agent</summary>

```text
请使用 Agent Team Manager：
https://github.com/jialeiliu-research/agent-team-manager

阅读 skills/agent-team-manager/SKILL.md 和 docs/TASK-OPERATIONS.md。
担任我的 Manager。我只和你对话，由你协调 Worker，汇报结果、阻塞和决策。

先检查宿主实际提供哪些 Agent 和消息工具。
如果无法访问仓库，请向我索取本地副本路径。
如果没有 Worker 工具，请先说明限制。

明确目标和验收标准，拆分任务，决定复用现有 Worker 还是新建 Agent。
用仓库脚本记录分派和交接，用宿主工具向 Agent 发送任务。
检查证据，在适当情况下安排独立审查，要求修复后再记录验收。
向我汇报阻塞和需要决策的问题，保存交接记录，便于其他会话恢复。
不要把真实会话数据或凭据放入公开示例。

我的任务：[描述任务]
本地仓库路径：[填写路径]
```

</details>

[Skill](skills/agent-team-manager/SKILL.md) 指导协作，宿主提供 Agent 执行和消息工具。加载 Skill 不会自动授予工具或仓库访问权限。

<details>
<summary>技术参考：任务管理命令</summary>

Manager 先在 `.runtime/inputs/` 准备 JSON 输入，再在仓库目录执行这些命令。JSON 文件描述任务、Worker 和分派关系，格式见[任务操作文档](docs/TASK-OPERATIONS.md)。工作区和输入文件应放在 `.runtime/` 或仓库之外，与发布源码分开。

```sh
node scripts/team.mjs init --root .runtime/my-team
node scripts/team.mjs add --root .runtime/my-team --input .runtime/inputs/task.json
node scripts/team.mjs worker --root .runtime/my-team --input .runtime/inputs/worker.json
node scripts/team.mjs assign --root .runtime/my-team --input .runtime/inputs/assignment.json
node scripts/team.mjs check --root .runtime/my-team
```

每个 Worker 同时只有一个主要分派。任务完成需要当前版本的证据和完整交接记录。脚本维护记录，不会停止会话、合并代码或部署应用。

验收会保存证据文件的内容哈希。证据被改写后，需重新审查并验收才能完成任务。旧的无哈希验收记录也需更新后才能使用当前完成命令。

</details>

<details>
<summary>技术参考：观察任务和会话活动</summary>

```sh
node scripts/observe.mjs scan --root .runtime/my-team
node scripts/observe.mjs status --root .runtime/my-team
node scripts/observe.mjs watch --root .runtime/my-team --interval 180
```

加上 `--native` 可选择读取本机 Codex SQLite 状态和会话事件。生成的观察数据应保持私有。会话活动、Worker 自报和已验收结果是不同信号；一次对话结束不等于任务完成。

</details>

## 了解协作方法

- [协作模式](docs/COLLABORATION.md)：开发、研究、写作和独立专家讨论。
- [架构](docs/ARCHITECTURE.md)：Skill、宿主工具、台账、交接和观察。
- [工作流页面](site/AI-TEAM-WORKFLOW.html)和[操作手册](site/HANDBOOK.html)：下载或克隆后，在本地浏览器打开。
- [个人发布规则](docs/PERSONAL-GITHUB-POLICY.md)：账号隔离和内容审查。

详细文档和 HTML 指南目前使用英文。

## 开发

```sh
npm test
npm run site
npm run readme:images
npm run provenance
npm run audit:public
npm run package:public
```

图片是由代码和模拟数据生成的静态 SVG。运行日志、真实会话记录、凭据、头脑风暴和阶段性测试报告不进入源码发布包；有意义的回归测试源码保留。

作者：**Jialei Liu**。

CI 工作流在 Windows、macOS 和 Linux 上运行模拟测试、源码审计，并检查指南和图片能否一致地重新生成。它只有仓库只读权限，不上传运行产物。跨平台支持以实际 CI 结果为准，配置本身不代表已验证通过。

修改源码后，先重新生成指南和图片，再运行 `npm run provenance` 更新规范化源码哈希。审查并提交变更后再打包。`npm run provenance:check` 和打包命令会拒绝过期清单。清单保留已审查的来源说明；哈希不代表权属或发布权限认定。

## 许可证

本项目采用 [MIT License](LICENSE)。
