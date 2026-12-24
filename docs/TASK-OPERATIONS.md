# Task operations

`scripts/team.mjs` maintains a local team ledger. It records tasks, workers, assignments, handoffs, and stage acceptance. The manager runs these commands; a host agent environment performs actual communication and execution.

## Commands

```sh
node scripts/team.mjs init --root .runtime/team
node scripts/team.mjs add --root .runtime/team --input .runtime/inputs/task.json
node scripts/team.mjs worker --root .runtime/team --input .runtime/inputs/worker.json
node scripts/team.mjs assign --root .runtime/team --input .runtime/inputs/assignment.json
node scripts/team.mjs handoff --root .runtime/team --input .runtime/inputs/handoff.json
node scripts/team.mjs accept --root .runtime/team --input .runtime/inputs/acceptance.json
node scripts/team.mjs complete --root .runtime/team --input .runtime/inputs/completion.json
node scripts/team.mjs status --root .runtime/team
node scripts/team.mjs check --root .runtime/team
```

The default root is `.runtime/team`. The Manager prepares the JSON files under `.runtime/inputs/` before running input commands; their formats are illustrated below. Inputs make records inspectable before mutation. Keep private inputs and workspaces under `.runtime/` or outside the checkout. The public source audit deliberately rejects unexpected top-level entries.

| Operation  | Input                                                                                                                  | Effect                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `init`     | No JSON input                                                                                                          | Initialize the team workspace                                                   |
| `add`      | `id`, `title`, `acceptanceCriteria`; optional `dependsOn`, `workspace`, `currentRevision`                              | Register a task                                                                 |
| `worker`   | `id`, `role`, `status: "idle"`; optional `sessionId`, `sessionKind`, `observedAt`                                      | Register a worker                                                               |
| `assign`   | `taskId`, `workerId`                                                                                                   | Check completed dependencies and exclusive primary ownership; record assignment |
| `handoff`  | `taskId`, `workerId`, `updatedAt`, `status`, `currentAction`, `nextAction`, `revision`, `outputs`, `tests`, `blockers` | Write `handoffs/<workerId>.json`                                                |
| `accept`   | `taskId`, `stage`, `evidence`; optional `scope`, `revision`, `acceptedAt`                                              | Record acceptance after evidence and revision checks                            |
| `complete` | `taskId`                                                                                                               | Check completion requirements and release the recorded owner                    |
| `status`   | No JSON input                                                                                                          | Display ledger state                                                            |
| `check`    | No JSON input                                                                                                          | Check ledger structure and consistency                                          |

`assign` does not dispatch work. It reserves an idle worker and checks that any registered session has an idle observation from the last 15 minutes. It also rejects a project mismatch when both records specify a project. `status` and `check` return the validated registry as JSON; they do not launch models or validate the substance of artifacts. Keep a single manager writer for each workspace.

## Minimal input examples

Task input:

```json
{
  "id": "draft-guide",
  "title": "Write a getting-started guide",
  "acceptanceCriteria": ["Commands run in a clean local workspace"],
  "dependsOn": [],
  "currentRevision": "demo-v1"
}
```

Worker and assignment inputs:

```json
{ "id": "writer", "role": "documentation", "status": "idle" }
```

```json
{ "taskId": "draft-guide", "workerId": "writer" }
```

Acceptance input:

```json
{
  "taskId": "draft-guide",
  "stage": "review",
  "revision": "demo-v1",
  "evidence": "evidence/guide-review.md"
}
```

This example omits `workspace` and uses an explicit synthetic revision. Evidence paths then resolve under the manager root selected by `--root`. If a task has `workspace`, evidence resolves under that task workspace. For a real Git workspace, use its actual current commit in acceptance and handoff records: Git HEAD takes precedence over `currentRevision`. Evidence must be an existing file within that base directory. Review the artifact before accepting it.

## Completion contract

Five stages are supported: `requirements`, `plan`, `development`, `review`, and `acceptance`. Acceptance normally applies to the current revision. Requirements and plan may use `scope: "task"` when their evidence remains applicable across revisions. Changes invalidate affected revision-specific evidence. Each new acceptance record stores the SHA-256 of its evidence file. Completion rechecks those bytes; modified evidence requires renewed review and acceptance, even if the declared revision stays the same.

Older acceptance records without content hashes may still appear as historical accepted stages in observations. They must be renewed with `accept` before a new `complete` operation. When hashed records exist for a stage, the observer checks them instead of falling back to older records without hashes. A matching hash identifies unchanged content; the Manager still assesses whether the evidence is sufficient.

Keep evidence for each stage in separate immutable files. Appending to a shared report changes its hash and requires renewed acceptance for every stage that references it.

Invalid timestamps or acceptance times more than five minutes ahead of the observation time do not establish current stage acceptance. Renew the affected stage with `accept`; a valid current record can supersede invalid historical entries without deleting them.

Completion requires all five stages accepted, a matching completed worker handoff at the current revision, no blockers, and no open decisions. Each reported test must have `result: "passed"`, `exitCode: 0`, a current `revision`, and an existing `artifactPath`. A completion claim alone does not meet these requirements. `complete` updates local records; it does not merge, publish, deploy, archive, or stop a session.

## Demonstration and observation

```sh
npm run team:demo
npm run site
```

The team demo uses synthetic tasks and evidence to exercise splitting, assignment, handoff, and acceptance. Each command run creates a fresh workspace and prints its `Workspace:` and `Dashboard:` paths. Use the printed workspace as `--root` for subsequent `team.mjs status` or `observe.mjs status` commands. Old runs are preserved.

The site command generates `site/HANDBOOK.html` and `site/AI-TEAM-WORKFLOW.html`. These are portable explanations, not live control interfaces.

Use `scripts/observe.mjs` to inspect ledger and handoff signals separately. The observer's periodic collection interval controls observation, not task scheduling.

Handoffs are fixed to the dedicated `handoffs/<workerId>.json` file; custom paths cannot overwrite a registry, lock, or another worker report. A worker can report an operational stage, but cannot pause, cancel, or complete the manager task through a handoff. The Manager records final acceptance explicitly.

Older handoffs cannot replace newer reports for the same task and worker. Resolve a paused, blocked, or pending-decision manager state explicitly before calling `complete`.
