import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectOnce } from "./observe-core.mjs";
import { renderCLI } from "./observe-core.mjs";
export async function createDemo(root) {
  await fs.mkdir(root, { recursive: true });
  if ((await fs.readdir(root)).length) {
    throw Error(
      "Refusing to overwrite an existing workspace; use a fresh demo directory",
    );
  }
  await fs.mkdir(path.join(root, "handoffs"), { recursive: true });
  await fs.mkdir(path.join(root, "evidence"), { recursive: true });
  const now = new Date().toISOString();
  const registry = { schemaVersion: 1, tasks: [], workers: [], decisions: [] };
  const cases = [
    [
      "DEMO-1",
      "Implement input validation",
      "developer",
      "implementing",
      "running",
      "Add empty-request validation.",
      "Run focused tests.",
    ],
    [
      "DEMO-2",
      "Review error handling",
      "reviewer",
      "reviewing",
      "running",
      "Check the patch against acceptance criteria.",
      "Record actionable findings.",
    ],
    [
      "DEMO-3",
      "Choose an API response",
      "designer",
      "awaiting_decision",
      "blocked",
      "Two options are ready.",
      "Ask the engineer to choose.",
    ],
  ];
  for (const [id, title, worker, status, reportStatus, action, next] of cases) {
    registry.tasks.push({
      id,
      title,
      status,
      ownerWorkerId: worker,
      currentRevision: "synthetic-v1",
      nextAction: next,
      stageAcceptance: [
        {
          stage: "requirements",
          scope: "task",
          acceptedAt: now,
          evidence: "evidence/acceptance.md",
        },
      ],
    });
    registry.workers.push({
      id: worker,
      role: worker,
      activeTaskId: id,
      requestedModel: "synthetic-model-tier",
      handoffPath: "handoffs/" + worker + ".json",
    });
    await fs.writeFile(
      path.join(root, "handoffs", worker + ".json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          workerId: worker,
          taskId: id,
          updatedAt: now,
          status: reportStatus,
          currentAction: action,
          nextAction: next,
          revision: "synthetic-v1",
          outputs: [
            {
              kind: "note",
              path: "evidence/acceptance.md",
              summary: "Synthetic acceptance note",
            },
          ],
          tests: [],
          blockers:
            reportStatus === "blocked" ? ["Engineer decision required"] : [],
        },
        null,
        2,
      ),
    );
  }
  registry.decisions.push({
    id: "DEMO-D1",
    taskId: "DEMO-3",
    status: "pending",
    question: "Choose the response format.",
  });
  await fs.writeFile(
    path.join(root, "tasks.json"),
    JSON.stringify(registry, null, 2),
  );
  await fs.writeFile(
    path.join(root, "evidence", "acceptance.md"),
    "# Synthetic evidence\nRequirements accepted for demonstration only. No real task or measured result.\n",
  );
  return collectOnce(root, { includeNative: false });
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const base = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../.runtime/demo",
  );
  await fs.mkdir(base, { recursive: true });
  const root = await fs.mkdtemp(path.join(base, "run-"));
  const snapshot = await createDemo(root);
  console.log(
    "ILLUSTRATIVE DEMO — SYNTHETIC DATA. Native session reading is disabled.",
  );
  console.log(renderCLI(snapshot));
  console.log("Offline dashboard: " + path.join(root, "DASHBOARD.html"));
}
