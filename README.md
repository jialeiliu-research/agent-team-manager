# Agent Team Manager

**English** | [简体中文](README.zh-CN.md)

Early version (0.1.0). Task records and synthetic examples are implemented; real agent execution depends on your host tools.

Talk to your own AI agent. It organizes work across a team of focused agents and brings the results back to you.

Use the workflow for software development, research, or writing. You set the goal and make key decisions; the Manager coordinates workers, checks evidence, and preserves a handoff for the next session.

![How a person works with a manager and focused AI workers](docs/images/overview.svg)

## What this project gives you

| Part                   | What it does                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| **Coordination skill** | Guides task splitting, worker selection, session reuse, independent review, and recovery.  |
| **Task scripts**       | Check dependencies and exclusive ownership; record handoffs and revision-aware acceptance. |
| **Local observer**     | Shows task reports and optional Codex session activity in CLI and HTML views.              |
| **Offline guides**     | Explain the collaboration method with interactive workflow diagrams.                       |

Agent execution and messaging come from the tools available in your host, such as Codex. The repository provides the coordination instructions and record-keeping scripts; it does not independently run an autonomous scheduler or switch models.

## How work moves through the team

Agree on acceptance criteria before assigning work. Workers return artifacts and a handoff. The Manager checks the evidence, requests repairs when needed, and records acceptance.

![Assignment, review, repair and acceptance workflow](docs/images/work-loop.svg)

For example, you can ask your agent to draft a guide and verify its examples. The Manager assigns drafting and review to separate workers, compares their results, and brings unresolved decisions back to you. You do not need to manage every worker conversation yourself.

## Try the synthetic team demo

Requires **Node.js 24 or newer**. There are no runtime package dependencies.

```sh
git clone https://github.com/jialeiliu-research/agent-team-manager.git
cd agent-team-manager
npm run team:demo
npm run site
```

The demo records one accepted drafting task and one review task, without calling a model. Each run creates a fresh workspace and preserves previous runs. Open the `Dashboard:` path printed by the command (under `.runtime/team-demo/run-*/`) to inspect the generated state.

![Synthetic task and handoff preview](docs/images/team-demo.svg)

_This preview is generated from a fresh synthetic demo. It is not a live session capture or evidence of productivity gains._

## Use it with your own agent

Give your agent the repository link or local checkout path, then copy the instructions below. Keep talking to that agent while it coordinates the workers and reports back to you.

<details>
<summary>Copy these instructions to your agent</summary>

```text
Use Agent Team Manager from:
https://github.com/jialeiliu-research/agent-team-manager

Read skills/agent-team-manager/SKILL.md and docs/TASK-OPERATIONS.md.
Act as my Manager. I want to communicate with you while you coordinate
workers and bring back results, blockers, and decisions.

Check which agent and messaging tools your host actually provides.
If you cannot access the repository, ask for my local checkout.
If worker tools are unavailable, explain the limitation before proceeding.

Clarify my goal and acceptance criteria, split the work, and decide
whether to reuse an available worker or start a new one.
Use the repository scripts to record assignments and handoffs.
Use the host tools to send work to the agents.
Check evidence, arrange independent review where useful, and request
repairs before recording acceptance. Report blockers and decisions
to me, and preserve a handoff so another session can resume.
Keep real session data and credentials out of published examples.

My task: [describe your task here]
Local repository path: [your checkout path]
```

</details>

The [skill](skills/agent-team-manager/SKILL.md) guides coordination; your host supplies agent execution and messaging. Loading the skill does not grant tools or repository access.

<details>
<summary>Technical reference: task-management commands</summary>

The Manager prepares the JSON input files under `.runtime/inputs/`, then runs these commands from the checkout. The files describe the task, worker, and assignment. Keep local workspaces and inputs under `.runtime/` or outside the checkout so they stay separate from publication sources.

```sh
node scripts/team.mjs init --root .runtime/my-team
node scripts/team.mjs add --root .runtime/my-team --input .runtime/inputs/task.json
node scripts/team.mjs worker --root .runtime/my-team --input .runtime/inputs/worker.json
node scripts/team.mjs assign --root .runtime/my-team --input .runtime/inputs/assignment.json
node scripts/team.mjs check --root .runtime/my-team
```

See [task commands and JSON inputs](docs/TASK-OPERATIONS.md) for handoffs, acceptance, and completion. Each worker has one primary assignment. Completion requires current evidence and a completed handoff; it does not stop a live session, merge code, or deploy an application.

Acceptance stores an evidence content hash. Changed evidence must be reviewed and accepted again before completion. Renew older acceptance records without hashes before using the current completion command.

</details>

<details>
<summary>Technical reference: observe tasks and session activity</summary>

```sh
node scripts/observe.mjs scan --root .runtime/my-team
node scripts/observe.mjs status --root .runtime/my-team
node scripts/observe.mjs watch --root .runtime/my-team --interval 180
```

Native Codex reading is optional: add `--native` to read local SQLite state and session events. Keep those generated observations private. Recorded activity, worker reports, and accepted results are separate signals; a finished turn does not prove a finished task.

</details>

## Explore the method

- [Collaboration patterns](docs/COLLABORATION.md): development, research, writing, and independent expert discussion.
- [Architecture](docs/ARCHITECTURE.md): skills, host tools, ledger, handoffs, and observation.
- [Workflow page](site/AI-TEAM-WORKFLOW.html) and [operating handbook](site/HANDBOOK.html): download or clone, then open locally in a browser.
- [Personal publication rules](docs/PERSONAL-GITHUB-POLICY.md): account separation and content review.

## Development

```sh
npm test
npm run site
npm run readme:images
npm run provenance
npm run audit:public
npm run package:public
```

Images are maintained as static SVGs generated from code and synthetic data. Runtime logs, real session records, credentials, brainstorming notes, and intermediate test reports stay outside the source distribution. Meaningful regression test source is included.

The CI workflow runs synthetic tests and source audits on Windows, macOS, and Linux, and checks that generated guides and illustrations are current. It has read-only repository permissions and does not upload runtime artifacts. Cross-platform support is established by actual CI results, not by the workflow configuration alone.

After source edits, regenerate the guides and images, then run `npm run provenance` to refresh the normalized source hashes. Review and commit those changes before packaging. `npm run provenance:check` and packaging reject a stale inventory. The inventory preserves reviewed origin notes; hashes do not determine ownership or publication rights.

Created by **Jialei Liu**.

## License

Licensed under the [MIT License](LICENSE).
