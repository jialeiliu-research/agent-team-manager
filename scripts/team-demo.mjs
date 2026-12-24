import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  initWorkspace,
  addTask,
  registerWorker,
  assignTask,
  writeHandoff,
  acceptStage,
  completeTask,
  inspectRegistry,
} from "./team-core.mjs";
import { collectOnce, renderCLI, atomicJSON } from "./observe-core.mjs";
export async function createTeamDemo(root) {
  await fs.mkdir(root, { recursive: true });
  const marker = path.join(root, "synthetic-demo.json");
  let existing = null;
  try {
    existing = JSON.parse(
      await fs.readFile(path.join(root, "tasks.json"), "utf8"),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (existing) {
    let tag;
    try {
      tag = JSON.parse(await fs.readFile(marker, "utf8"));
    } catch {
      throw Error("Refusing to overwrite an existing non-demo workspace");
    }
    if (
      tag.kind !== "agent-manager-team-demo" ||
      existing.tasks.some((t) => !t.id.startsWith("DEMO-"))
    )
      throw Error("Not a synthetic demo workspace");
    return collectOnce(root, { includeNative: false });
  }
  await initWorkspace(root);
  await atomicJSON(marker, {
    kind: "agent-manager-team-demo",
    synthetic: true,
  });
  await fs.mkdir(path.join(root, "evidence"), { recursive: true });
  await fs.writeFile(
    path.join(root, "evidence/draft.md"),
    "# Synthetic reviewed draft\nThis artifact demonstrates the record contract; it is not a model-generated or independently validated result.\n",
  );
  await addTask(root, {
    id: "DEMO-WRITE",
    title: "Prepare a reviewed draft",
    acceptanceCriteria: ["Readable draft and review record"],
    currentRevision: "synthetic-v1",
  });
  await addTask(root, {
    id: "DEMO-REVIEW",
    title: "Review the accepted draft",
    acceptanceCriteria: ["Actionable findings or reasoned approval"],
    currentRevision: "synthetic-v1",
    dependsOn: ["DEMO-WRITE"],
  });
  await registerWorker(root, {
    id: "writer",
    role: "Writing worker",
    status: "idle",
  });
  await registerWorker(root, {
    id: "reviewer",
    role: "Independent reviewer",
    status: "idle",
  });
  await assignTask(root, { taskId: "DEMO-WRITE", workerId: "writer" });
  await writeHandoff(root, {
    taskId: "DEMO-WRITE",
    workerId: "writer",
    updatedAt: new Date().toISOString(),
    status: "completed",
    stage: "implementing",
    currentAction: "Synthetic draft is ready for acceptance.",
    nextAction: "Manager checks acceptance evidence.",
    revision: "synthetic-v1",
    outputs: [
      { kind: "draft", path: "evidence/draft.md", summary: "Synthetic draft" },
    ],
    tests: [],
    blockers: [],
  });
  for (const stage of [
    "requirements",
    "plan",
    "development",
    "review",
    "acceptance",
  ])
    await acceptStage(root, {
      taskId: "DEMO-WRITE",
      stage,
      revision: "synthetic-v1",
      evidence: "evidence/draft.md",
    });
  await completeTask(root, { taskId: "DEMO-WRITE" });
  await assignTask(root, { taskId: "DEMO-REVIEW", workerId: "reviewer" });
  await writeHandoff(root, {
    taskId: "DEMO-REVIEW",
    workerId: "reviewer",
    updatedAt: new Date().toISOString(),
    status: "running",
    stage: "reviewing",
    currentAction: "Inspect the synthetic draft.",
    nextAction: "Return findings to the Manager.",
    revision: "synthetic-v1",
    outputs: [],
    tests: [],
    blockers: [],
  });
  await inspectRegistry(root);
  return collectOnce(root, { includeNative: false });
}
export async function createFreshTeamDemo(base) {
  await fs.mkdir(base, { recursive: true });
  const root = await fs.mkdtemp(path.join(base, "run-"));
  return { root, snapshot: await createTeamDemo(root) };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../.runtime/team-demo",
  );
  const { root: runRoot, snapshot } = await createFreshTeamDemo(root);
  console.log(
    "SYNTHETIC COLLABORATION DEMO — no host dispatch or model calls. Reports and acceptance records are illustrative.",
  );
  console.log(renderCLI(snapshot));
  console.log("Fresh synthetic run; previous demo records are preserved.");
  console.log("Workspace: " + runRoot);
  console.log("Dashboard: " + path.join(runRoot, "DASHBOARD.html"));
}
