# Collaboration through one manager

The user communicates with one manager. The manager turns the requested outcome into tasks, assigns workers, checks evidence, resolves disagreements, and brings back results and decisions. Workers send progress and questions back to the Manager, who keeps the user conversation in one place. Workers contribute focused development, research, or writing work. Observation helps this collaboration by exposing stale reports and inconsistent records.

## Working loop

1. Define the outcome, scope, acceptance criteria, dependencies, and applicable authorization.
2. Register suitable workers and tasks. Verify capacity and session state before reuse.
3. Record an assignment, then dispatch it through an available host tool.
4. Collect a handoff with outputs, revision, tests, blockers, and next action.
5. Inspect the artifacts and accept the required stages. Resolve decisions and request focused repair where needed.
6. Complete the task after evidence meets the criteria, then report the result to the user.

The repository skill at [skills/agent-team-manager/SKILL.md](../skills/agent-team-manager/SKILL.md) teaches this loop. It is shipped as source and is not automatically installed over a user's global skills. A compatible host can load or install it using that host's supported mechanism.

## Three useful patterns

| Work        | Worker contributions                                       | Manager acceptance                                                       |
| ----------- | ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| Development | Investigation, implementation, independent review          | Current changes and tests satisfy the requested behavior                 |
| Research    | Source collection, competing hypotheses, experiment design | Claims are supported, uncertainty is clear, experiments are reproducible |
| Writing     | Outline, draft, factual review, editing                    | Audience and structure fit; factual statements match sources             |

For an expert discussion, obtain independent first opinions from the same evidence, then examine disagreements. Verify available models, provider access, data authorization, and budget before using them. The manager makes an evidence-based decision and records material dissent. The toolkit does not select models or bill providers.

## Execution boundary

The host may provide thread messaging or conversation-agent tools. Discover their schemas and permissions before use. Thread IDs and subagent IDs are different identities. Recording `assign` in the ledger does not send a prompt or start execution. If no host tool is available, preserve a brief and handoff file and report the unstarted work clearly.

Use independent workspaces for concurrent code writers. Keep one primary task per worker and one primary owner per task. A quiet session is not necessarily idle. A completed ledger task does not stop a live session.

The user's authorization remains attached to the task scope. Local preparation does not authorize publication, deployment, merging, or unrelated external communication. A stage acceptance records an evidence decision; it does not grant future remote permissions.

## Recovery and evidence

Handoffs preserve the current action, next action, outputs, tests, revision, and blockers. After interruption, the manager checks these records against current artifacts and available session observations. This allows work to resume with a concrete checkpoint. It does not reconstruct live agent memory.

The synthetic team demo illustrates a complete assignment and acceptance chain. Its timings and outcomes are examples, not measurements of productivity. See [task operations](TASK-OPERATIONS.md) for the executable ledger contract.
