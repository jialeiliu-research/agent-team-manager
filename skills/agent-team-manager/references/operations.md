# Team operations

## State and execution

Use the repository's `scripts/team.mjs` for ledger operations. Read [TASK-OPERATIONS.md](../../../docs/TASK-OPERATIONS.md) for commands and input contracts. It defaults to `.runtime/team`. Use an explicit `--root` for a different workspace. The manager owns registry updates; workers return structured handoffs for the manager to record and inspect. Run only one registry writer at a time.

`assign` checks completed dependencies and exclusive primary ownership. It records an assignment and does not dispatch a model. Discover the host's tools before actual dispatch, inspect their permission requirements, and record verified session IDs rather than guessed ones.

An assignment message should include the task ID, objective, allowed scope, workspace, source artifacts, expected outputs, acceptance criteria, handoff path, and next checkpoint. Keep prompts within the discovered tool's actual limits. A path written in a prompt does not attach a worktree; verify the worker's checkout before edits.

If the host lacks dispatch tools, create a brief and handoff destination, keep execution status explicit, and give the user a concrete next action. Local ledger writes are not evidence of a running worker.

## Allocation and checkpoints

Choose workers by role, context, access, current assignment, and verified capacity. Queue work that exceeds the available concurrency or user budget. Dependencies block assignment until complete, while unrelated preparation can continue as separate authorized tasks. Priority alone does not authorize interrupting active work.

Before reusing an active worker, obtain a handoff and verify that its current writes have stopped using available host tools. Silence, stale reports, or archiving a conversation do not prove execution stopped. Preserve unresolved state if a stop capability is unavailable.

For code, isolate concurrent writers and record revisions. For research, distinguish source findings, hypotheses, and untested novelty claims. For writing, agree on audience, factual sources, structure, and review criteria. All modes use artifact-based handoffs.

## Models and expert discussion

Model selection requires a discovered capability and applicable authorization. Record requested and observed models separately when those observations exist. Use the inherited working model if selection is unavailable and explain the limitation. Never infer billed cost, savings, or provider diversity from a role name.

Set panel size, rounds, and cost limits within the user's task budget. Experts first analyze common sources independently; a later round addresses disagreements. The manager decides using evidence, risk, and experiments, preserving meaningful dissent. If external-provider access or data transmission is unavailable, state the gap; do not claim an integration.

Diagnose repeated failures, preserve evidence, and bound repair attempts according to task risk and budget. Escalate a broken assumption or exhausted budget with a recommendation. Continue independent authorized work without marking blocked work complete.

## Evidence and recovery

Record commands, results, environment, observation time, and revision in evidence artifacts. `accept` checks evidence references and revision rules; the manager still judges whether the evidence meets the criteria. Substantive changes require renewed affected review and validation.

`complete` requires all five accepted stages, a completed handoff, no blockers, and no open decisions. It releases the recorded owner. It does not stop a host session, publish outputs, or archive a conversation.

On recovery, read the registry and handoffs, verify artifacts and revision, refresh relevant host sessions, resolve inconsistent ownership, and resume the authorized next action. Keep original evidence available; history is context rather than proof of current behavior.

Public demonstrations must use synthetic inputs and portable paths. Keep actual workspaces, session logs, credentials, private source material, and intermediate runtime evidence local.
