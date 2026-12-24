import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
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
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "manager-team-"));
  await initWorkspace(root);
  await addTask(root, {
    id: "T-1",
    title: "Write a reviewed draft",
    acceptanceCriteria: ["Reviewed output"],
    currentRevision: "v1",
  });
  await registerWorker(root, { id: "W-1", role: "writer", status: "idle" });
  return root;
}
async function clean(root) {
  assert.ok(root.startsWith(path.join(os.tmpdir(), "manager-team-")));
  await fs.rm(root, { recursive: true, force: true });
}
test("initialization never overwrites an existing registry", async () => {
  const root = await fixture();
  try {
    const before = await fs.readFile(path.join(root, "tasks.json"), "utf8");
    await assert.rejects(() => initWorkspace(root), /exists/i);
    assert.equal(
      await fs.readFile(path.join(root, "tasks.json"), "utf8"),
      before,
    );
  } finally {
    await clean(root);
  }
});
test("assignment is explicit and does not claim host execution", async () => {
  const root = await fixture();
  try {
    await assignTask(root, { taskId: "T-1", workerId: "W-1" });
    const d = await inspectRegistry(root);
    assert.equal(d.tasks[0].ownerWorkerId, "W-1");
    assert.equal(d.workers[0].activeTaskId, "T-1");
    assert.equal(d.tasks[0].status, "queued");
    assert.equal(d.workers[0].status, "reserved");
  } finally {
    await clean(root);
  }
});
test("a worker cannot own two active tasks", async () => {
  const root = await fixture();
  try {
    await addTask(root, {
      id: "T-2",
      title: "Another task",
      acceptanceCriteria: ["Reviewed"],
    });
    await assignTask(root, { taskId: "T-1", workerId: "W-1" });
    await assert.rejects(
      () => assignTask(root, { taskId: "T-2", workerId: "W-1" }),
      /active|busy/i,
    );
  } finally {
    await clean(root);
  }
});
test("unaccepted dependencies and stale session availability prevent reuse", async () => {
  const root = await fixture();
  try {
    await addTask(root, {
      id: "T-2",
      title: "Dependent task",
      acceptanceCriteria: ["Reviewed"],
      dependsOn: ["T-1"],
    });
    await assert.rejects(
      () => assignTask(root, { taskId: "T-2", workerId: "W-1" }),
      /depend/i,
    );
    await registerWorker(root, {
      id: "W-1",
      role: "writer",
      status: "idle",
      sessionId: "synthetic-session",
      observedAt: "2000-01-01T00:00:00Z",
    });
    await assert.rejects(
      () => assignTask(root, { taskId: "T-1", workerId: "W-1" }),
      /fresh|stale/i,
    );
  } finally {
    await clean(root);
  }
});
test("handoff validates ownership and remains a self-report until acceptance", async () => {
  const root = await fixture();
  try {
    await assignTask(root, { taskId: "T-1", workerId: "W-1" });
    await assert.rejects(
      () =>
        writeHandoff(root, {
          taskId: "T-1",
          workerId: "wrong",
          updatedAt: new Date().toISOString(),
          status: "completed",
        }),
      /worker|owner/i,
    );
    await writeHandoff(root, {
      taskId: "T-1",
      workerId: "W-1",
      updatedAt: new Date().toISOString(),
      status: "completed",
      revision: "v1",
      outputs: [],
      tests: [],
      blockers: [],
    });
    assert.notEqual((await inspectRegistry(root)).tasks[0].status, "completed");
    await assert.rejects(
      () => completeTask(root, { taskId: "T-1" }),
      /accept|evidence/i,
    );
  } finally {
    await clean(root);
  }
});
test("acceptance rejects missing, escaping and stale evidence", async () => {
  const root = await fixture();
  try {
    await fs.writeFile(path.join(root, "review.md"), "Reviewed");
    await assert.rejects(
      () =>
        acceptStage(root, {
          taskId: "T-1",
          stage: "review",
          revision: "old",
          evidence: "review.md",
        }),
      /revision/i,
    );
    await assert.rejects(
      () =>
        acceptStage(root, {
          taskId: "T-1",
          stage: "review",
          revision: "v1",
          evidence: "missing.md",
        }),
      /evidence|ENOENT/i,
    );
    await assert.rejects(
      () =>
        acceptStage(root, {
          taskId: "T-1",
          stage: "review",
          revision: "v1",
          evidence: "../review.md",
        }),
      /outside|relative/i,
    );
  } finally {
    await clean(root);
  }
});
async function ready(root) {
  await assignTask(root, { taskId: "T-1", workerId: "W-1" });
  await fs.writeFile(
    path.join(root, "review.md"),
    "Synthetic acceptance evidence",
  );
  await writeHandoff(root, {
    taskId: "T-1",
    workerId: "W-1",
    updatedAt: new Date().toISOString(),
    status: "completed",
    revision: "v1",
    outputs: [],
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
      taskId: "T-1",
      stage,
      revision: "v1",
      evidence: "review.md",
    });
}
test("modified acceptance artifacts invalidate completion and observer progress", async () => {
  const root = await fixture();
  try {
    await ready(root);
    const before = await inspectRegistry(root);
    assert.ok(
      before.tasks[0].stageAcceptance.every((r) =>
        /^[a-f0-9]{64}$/.test(r.evidenceSha256),
      ),
    );
    await fs.writeFile(
      path.join(root, "review.md"),
      "Changed after acceptance",
    );
    await assert.rejects(
      () => completeTask(root, { taskId: "T-1" }),
      /evidence missing or changed/,
    );
    const { collectOnce } = await import("./observe-core.mjs");
    const snapshot = await collectOnce(root);
    assert.ok(
      snapshot.rows[0].phaseChecks.every((p) => p.state !== "accepted"),
    );
    assert.ok(
      snapshot.rows[0].anomalies.some(
        (a) => a.code === "acceptance_evidence_changed",
      ),
    );
    for (const stage of [
      "requirements",
      "plan",
      "development",
      "review",
      "acceptance",
    ])
      await acceptStage(root, {
        taskId: "T-1",
        stage,
        revision: "v1",
        evidence: "review.md",
      });
    await completeTask(root, { taskId: "T-1" });
    assert.equal((await inspectRegistry(root)).tasks[0].status, "completed");
    const refreshed = await collectOnce(root);
    assert.ok(
      refreshed.rows[0].phaseChecks.every((p) => p.state === "accepted"),
    );
    assert.ok(
      !refreshed.rows[0].anomalies.some(
        (a) => a.code === "acceptance_evidence_changed",
      ),
    );
  } finally {
    await clean(root);
  }
});
test("invalid acceptance times cannot verify a stage and renewed acceptance recovers it", async () => {
  for (const timestamp of [
    "invalid",
    new Date(Date.now() + 3600000).toISOString(),
  ]) {
    const root = await fixture();
    try {
      await ready(root);
      const file = path.join(root, "tasks.json");
      const data = JSON.parse(await fs.readFile(file, "utf8"));
      data.tasks[0].stageAcceptance.find(
        (r) => r.stage === "review",
      ).acceptedAt = timestamp;
      await fs.writeFile(file, JSON.stringify(data));
      const { collectOnce } = await import("./observe-core.mjs");
      const snapshot = await collectOnce(root);
      assert.notEqual(
        snapshot.rows[0].phaseChecks.find((p) => p.name === "review").state,
        "accepted",
      );
      assert.ok(
        snapshot.rows[0].anomalies.some(
          (a) => a.code === "acceptance_time_invalid",
        ),
      );
      await assert.rejects(() => completeTask(root, { taskId: "T-1" }));
      await acceptStage(root, {
        taskId: "T-1",
        stage: "review",
        revision: "v1",
        evidence: "review.md",
      });
      await completeTask(root, { taskId: "T-1" });
      const restored = await collectOnce(root);
      assert.equal(
        restored.rows[0].phaseChecks.find((p) => p.name === "review").state,
        "accepted",
      );
      assert.ok(
        !restored.rows[0].anomalies.some(
          (a) => a.code === "acceptance_time_invalid",
        ),
      );
    } finally {
      await clean(root);
    }
  }
});
test("legacy acceptance records require renewed content evidence before completion", async () => {
  const root = await fixture();
  try {
    await ready(root);
    const file = path.join(root, "tasks.json");
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    for (const r of data.tasks[0].stageAcceptance) delete r.evidenceSha256;
    await fs.writeFile(file, JSON.stringify(data));
    await assert.rejects(
      () => completeTask(root, { taskId: "T-1" }),
      /evidence missing or changed/,
    );
    assert.notEqual((await inspectRegistry(root)).tasks[0].status, "completed");
  } finally {
    await clean(root);
  }
});
test("completion requires current evidence and releases only the recorded assignment", async () => {
  const root = await fixture();
  try {
    await ready(root);
    await completeTask(root, { taskId: "T-1" });
    const d = await inspectRegistry(root);
    assert.equal(d.tasks[0].status, "completed");
    assert.equal(d.workers[0].activeTaskId, null);
    assert.equal(d.workers[0].status, "idle");
  } finally {
    await clean(root);
  }
});
test("failed tests and unresolved decisions prevent closure", async () => {
  const root = await fixture();
  try {
    await ready(root);
    await writeHandoff(root, {
      taskId: "T-1",
      workerId: "W-1",
      updatedAt: new Date().toISOString(),
      status: "completed",
      revision: "v1",
      outputs: [],
      tests: [{ result: "failed", exitCode: 1 }],
      blockers: [],
    });
    await assert.rejects(() => completeTask(root, { taskId: "T-1" }), /test/i);
  } finally {
    await clean(root);
  }
});
test("changing a revision invalidates previously accepted implementation stages", async () => {
  const root = await fixture();
  try {
    await ready(root);
    const file = path.join(root, "tasks.json");
    const d = JSON.parse(await fs.readFile(file, "utf8"));
    d.tasks[0].currentRevision = "v2";
    await fs.writeFile(file, JSON.stringify(d));
    await assert.rejects(
      () => completeTask(root, { taskId: "T-1" }),
      /revision|accept/i,
    );
  } finally {
    await clean(root);
  }
});
test("malformed IDs and cyclic dependencies are rejected", async () => {
  const root = await fixture();
  try {
    await registerWorker(root, { id: "W-2", role: "reviewer", status: "idle" });
    await assert.rejects(
      () =>
        addTask(root, {
          id: "../bad",
          title: "Bad",
          acceptanceCriteria: ["Review"],
        }),
      /ID/i,
    );
    const file = path.join(root, "tasks.json");
    const d = JSON.parse(await fs.readFile(file, "utf8"));
    d.tasks[0].dependsOn = ["T-1"];
    await fs.writeFile(file, JSON.stringify(d));
    await assert.rejects(() => inspectRegistry(root), /cycle/i);
  } finally {
    await clean(root);
  }
});

test("invalid or future imported session observations cannot reserve a worker", async () => {
  const root = await fixture();
  try {
    const file = path.join(root, "tasks.json");
    for (const timestamp of [
      "invalid",
      new Date(Date.now() + 3600000).toISOString(),
    ]) {
      const data = JSON.parse(await fs.readFile(file, "utf8"));
      const worker = data.workers.find((w) => w.id === "W-1");
      worker.sessionId = "synthetic-session";
      worker.observedAt = timestamp;
      await fs.writeFile(file, JSON.stringify(data));
      await assert.rejects(
        () => assignTask(root, { taskId: "T-1", workerId: "W-1" }),
        /fresh idle observation/,
      );
      const after = JSON.parse(await fs.readFile(file, "utf8"));
      assert.ok(!after.tasks.find((t) => t.id === "T-1").ownerWorkerId);
    }
  } finally {
    await clean(root);
  }
});
test("fresh demo runs preserve old reports and avoid inherited stale warnings", async () => {
  const { createFreshTeamDemo } = await import("./team-demo.mjs");
  const base = await fs.mkdtemp(
    path.join(os.tmpdir(), "manager-team-fresh-demo-"),
  );
  try {
    const first = await createFreshTeamDemo(base);
    const reportPath = path.join(first.root, "handoffs/reviewer.json");
    const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
    report.updatedAt = "2000-01-01T00:00:00Z";
    const old = JSON.stringify(report);
    await fs.writeFile(reportPath, old);
    const second = await createFreshTeamDemo(base);
    assert.notEqual(first.root, second.root);
    assert.equal(await fs.readFile(reportPath, "utf8"), old);
    assert.ok(
      second.snapshot.rows.every(
        (r) => !r.anomalies.some((a) => a.code === "stale_update"),
      ),
    );
    assert.equal(second.snapshot.nativeSessions, null);
  } finally {
    await clean(base);
  }
});
test("team demo exercises ownership, acceptance and dependency release without dispatch", async () => {
  const { createTeamDemo } = await import("./team-demo.mjs");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "manager-team-"));
  try {
    const s = await createTeamDemo(root);
    assert.equal(s.nativeSessions, null);
    assert.equal(
      s.rows.find((r) => r.taskId === "DEMO-WRITE").stage,
      "completed",
    );
    assert.equal(
      s.rows.find((r) => r.taskId === "DEMO-REVIEW").workerId,
      "reviewer",
    );
    const d = await inspectRegistry(root);
    assert.equal(d.workers.find((w) => w.id === "writer").activeTaskId, null);
    await createTeamDemo(root);
  } finally {
    await clean(root);
  }
});

test("handoff destinations cannot overwrite registry, locks or another worker report", async () => {
  const root = await fixture();
  try {
    for (const handoffPath of [
      "tasks.json",
      "manager.lock",
      "linked/new-dir/W-1.json",
      "handoffs/another.json",
    ])
      await assert.rejects(
        () =>
          registerWorker(root, {
            id: "W-1",
            role: "writer",
            status: "idle",
            handoffPath,
          }),
        /dedicated|handoff/i,
      );
  } finally {
    await clean(root);
  }
});
test("external handoff directory junction is rejected without writing outside", async () => {
  const root = await fixture();
  const outside = await fs.mkdtemp(
    path.join(os.tmpdir(), "manager-team-outside-"),
  );
  let linked = false;
  try {
    await fs.rmdir(path.join(root, "handoffs"));
    await fs.symlink(outside, path.join(root, "handoffs"), "junction");
    linked = true;
    await assignTask(root, { taskId: "T-1", workerId: "W-1" });
    await assert.rejects(
      () =>
        writeHandoff(root, {
          taskId: "T-1",
          workerId: "W-1",
          updatedAt: new Date().toISOString(),
          status: "running",
          revision: "v1",
        }),
      /outside/i,
    );
    assert.deepEqual(await fs.readdir(outside), []);
  } finally {
    if (linked) await fs.unlink(path.join(root, "handoffs"));
    await clean(root);
    await clean(outside);
  }
});

test("a worker handoff cannot pause or close the manager task", async () => {
  const root = await fixture();
  try {
    await assignTask(root, { taskId: "T-1", workerId: "W-1" });
    for (const stage of ["paused", "cancelled", "completed"])
      await assert.rejects(
        () =>
          writeHandoff(root, {
            taskId: "T-1",
            workerId: "W-1",
            updatedAt: new Date().toISOString(),
            status: "completed",
            stage,
          }),
        /manager-only/i,
      );
  } finally {
    await clean(root);
  }
});
test("unresolved manager decisions prevent acceptance closure", async () => {
  const root = await fixture();
  try {
    await ready(root);
    const p = path.join(root, "tasks.json");
    const d = JSON.parse(await fs.readFile(p, "utf8"));
    d.decisions.push({ id: "D-1", taskId: "T-1", status: "pending" });
    await fs.writeFile(p, JSON.stringify(d));
    await assert.rejects(
      () => completeTask(root, { taskId: "T-1" }),
      /decisions/i,
    );
  } finally {
    await clean(root);
  }
});

test("paused and blocked manager tasks cannot close without resolving their state", async () => {
  const root = await fixture();
  try {
    await ready(root);
    const p = path.join(root, "tasks.json");
    const d = JSON.parse(await fs.readFile(p, "utf8"));
    for (const state of ["paused", "blocked", "awaiting_decision"]) {
      d.tasks[0].status = state;
      await fs.writeFile(p, JSON.stringify(d));
      await assert.rejects(
        () => completeTask(root, { taskId: "T-1" }),
        /state|blocked|decision/i,
      );
    }
  } finally {
    await clean(root);
  }
});
test("an older handoff cannot overwrite a newer report for the same assignment", async () => {
  const root = await fixture();
  try {
    await assignTask(root, { taskId: "T-1", workerId: "W-1" });
    const report = {
      taskId: "T-1",
      workerId: "W-1",
      updatedAt: new Date().toISOString(),
      status: "running",
      currentAction: "Latest action",
      revision: "v1",
    };
    await writeHandoff(root, report);
    const file = path.join(root, "handoffs/W-1.json");
    const before = await fs.readFile(file, "utf8");
    await assert.rejects(
      () =>
        writeHandoff(root, {
          ...report,
          updatedAt: "2000-01-01T00:00:00Z",
          currentAction: "Old action",
        }),
      /older|timestamp/i,
    );
    assert.equal(await fs.readFile(file, "utf8"), before);
  } finally {
    await clean(root);
  }
});
