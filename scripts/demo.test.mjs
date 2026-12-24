import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDemo } from "./demo.mjs";
test("observation demo refuses to overwrite an existing workspace", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-demo-"));
  try {
    const registry = JSON.stringify({ tasks: [{ id: "REAL-TASK" }] });
    await fs.writeFile(path.join(root, "tasks.json"), registry);
    await assert.rejects(() => createDemo(root), /Refusing to overwrite/);
    assert.equal(
      await fs.readFile(path.join(root, "tasks.json"), "utf8"),
      registry,
    );
    assert.deepEqual(await fs.readdir(root), ["tasks.json"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("demo surfaces accepted evidence and pending decisions without native data", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-demo-"));
  try {
    const snapshot = await createDemo(root);
    assert.equal(snapshot.rows.length, 3);
    assert.equal(snapshot.nativeSessions, null);
    assert.ok(snapshot.rows.every((r) => r.taskId.startsWith("DEMO-")));
    assert.ok(
      snapshot.rows.every(
        (r) =>
          r.phaseChecks.find((s) => s.name === "requirements").state ===
          "accepted",
      ),
    );
    assert.ok(
      snapshot.rows
        .find((r) => r.taskId === "DEMO-3")
        .anomalies.some((a) => a.code === "awaiting_approval"),
    );
    assert.ok(
      (await fs.readFile(path.join(root, "DASHBOARD.html"), "utf8")).includes(
        "DEMO-3",
      ),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
