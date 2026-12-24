import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  collectOnce,
  renderCLI,
  renderDashboard,
  replaceFile,
  acquireLock,
  snapshotView,
  publishFailure,
} from "./observe-core.mjs";
const exec = promisify(execFile);
const NOW = "2026-12-16T10:00:00.000Z";
test("CLI strips terminal commands from all worker-controlled output fields", () => {
  const attack = "\x1b[2J\x1b]0;injected-title\x07next\nforged row";
  const snapshot = {
    observedAt: NOW,
    scanStatus: "ok",
    intervalSeconds: 180,
    rows: [
      {
        taskId: "T-1",
        workerId: "W-1",
        stage: "reviewing",
        currentAction: "Review",
        nextAction: attack,
        reportedAt: NOW,
        anomalies: [{ code: "blocked", message: attack }],
        phaseChecks: [],
      },
    ],
  };
  const text = renderCLI(snapshot, { now: NOW });
  assert.doesNotMatch(text, /[\x1b\x07]/);
  assert.ok(!text.includes("injected-title"));
  assert.ok(!text.includes("\nforged row"));
  assert.ok(text.includes("next forged row"));
});
async function fixture() {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "manager-observe-test-"),
  );
  await fs.mkdir(path.join(root, "handoffs"));
  const registry = {
    tasks: [
      {
        id: "T-1",
        title: "Task",
        status: "implementing",
        ownerWorkerId: "W-1",
        workspace: root,
        currentRevision: "abc",
        nextAction: "Review",
      },
    ],
    workers: [
      {
        id: "W-1",
        role: "Developer",
        activeTaskId: "T-1",
        requestedModel: "candidate",
      },
    ],
    decisions: [],
  };
  const handoff = {
    schemaVersion: 1,
    workerId: "W-1",
    taskId: "T-1",
    updatedAt: "2026-12-16T09:59:30.000Z",
    status: "running",
    currentAction: "Implement validation",
    nextAction: "Run tests",
    revision: "abc",
    outputs: [],
    tests: [],
    blockers: [],
  };
  await fs.writeFile(path.join(root, "tasks.json"), JSON.stringify(registry));
  await fs.writeFile(
    path.join(root, "handoffs/W-1.json"),
    JSON.stringify(handoff),
  );
  return {
    root,
    registry,
    handoff,
    save: async () => {
      await fs.writeFile(
        path.join(root, "tasks.json"),
        JSON.stringify(registry),
      );
      await fs.writeFile(
        path.join(root, "handoffs/W-1.json"),
        JSON.stringify(handoff),
      );
    },
  };
}
test("collects self-report without changing the manager registry", async () => {
  const f = await fixture(),
    before = await fs.readFile(path.join(f.root, "tasks.json"), "utf8");
  const s = await collectOnce(f.root, { now: NOW });
  assert.equal(s.rows[0].currentAction, "Implement validation");
  assert.equal(s.rows[0].informationSource, "worker_self_report");
  assert.equal(s.rows[0].observedModel, null);
  assert.equal(
    await fs.readFile(path.join(f.root, "tasks.json"), "utf8"),
    before,
  );
  assert.ok(renderCLI(s).includes("自报"));
});
test("unchanged scan has no new history or notifications", async () => {
  const f = await fixture();
  await collectOnce(f.root, { now: NOW });
  const before = await fs.readFile(
    path.join(f.root, "observability/history.jsonl"),
    "utf8",
  );
  const s = await collectOnce(f.root, { now: "2026-12-16T10:03:00.000Z" });
  assert.equal(s.events.length, 0);
  assert.equal(
    await fs.readFile(path.join(f.root, "observability/history.jsonl"), "utf8"),
    before,
  );
  assert.equal(s.rows[0].reportedAt, f.handoff.updatedAt);
});
test("failed handoff preserves previous successful record and marks unknown", async () => {
  const f = await fixture();
  const first = await collectOnce(f.root, { now: NOW });
  await fs.writeFile(path.join(f.root, "handoffs/W-1.json"), "{bad");
  const s = await collectOnce(f.root, { now: "2026-12-16T10:03:00.000Z" });
  assert.equal(s.rows[0].statusQuality, "unknown");
  assert.equal(s.rows[0].lastSuccessfulAt, first.rows[0].lastSuccessfulAt);
  assert.equal(s.rows[0].currentAction, "Implement validation");
  assert.ok(s.rows[0].anomalies.some((a) => a.code === "collection_failed"));
});
test("failed registry preserves rows and last successful scan time", async () => {
  const f = await fixture();
  const first = await collectOnce(f.root, { now: NOW });
  await fs.writeFile(path.join(f.root, "tasks.json"), "{bad");
  const s = await collectOnce(f.root, { now: "2026-12-16T10:03:00.000Z" });
  assert.equal(s.scanStatus, "unknown");
  assert.equal(s.lastSuccessfulScanAt, first.lastSuccessfulScanAt);
  assert.equal(s.rows[0].statusQuality, "unknown");
});
test("stale report is not interpreted as stopped; pending decisions are visible", async () => {
  const f = await fixture();
  f.handoff.updatedAt = "2026-12-16T09:30:00.000Z";
  f.registry.tasks[0].status = "awaiting_decision";
  f.registry.decisions = [
    {
      id: "D-1",
      taskId: "T-1",
      status: "pending",
      question: "Choose interface",
    },
  ];
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  assert.ok(s.rows[0].anomalies.some((a) => a.code === "stale_update"));
  assert.ok(s.rows[0].anomalies.some((a) => a.code === "awaiting_approval"));
  assert.equal(s.rows[0].workerStatus, "running");
  assert.ok(s.events.some((e) => e.notify));
});
test("detects same worker assigned to two active tasks and mismatched ownership", async () => {
  const f = await fixture();
  f.registry.tasks.push({ ...f.registry.tasks[0], id: "T-2" });
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  assert.ok(
    s.rows.every((r) =>
      r.anomalies.some((a) => a.code === "duplicate_assignment"),
    ),
  );
  assert.equal(s.rows[1].statusQuality, "unknown");
});
test("test failure is distinct from artifact verification and acceptance", async () => {
  const f = await fixture();
  await fs.writeFile(path.join(f.root, "test-results.txt"), "FAIL");
  f.handoff.tests = [
    {
      result: "failed",
      exitCode: 1,
      revision: "abc",
      artifactPath: "test-results.txt",
      command: "node --test",
    },
  ];
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  assert.ok(s.rows[0].anomalies.some((a) => a.code === "tests_failed"));
  assert.equal(s.rows[0].tests[0].artifactExists, true);
  assert.equal(s.rows[0].tests[0].source, "worker_report_with_artifact");
  assert.ok(s.rows[0].phaseChecks.every((p) => p.state !== "accepted"));
});
test("accepted stages require manager record, evidence and current revision", async () => {
  const f = await fixture();
  await fs.writeFile(path.join(f.root, "approval.md"), "Approved");
  f.registry.tasks[0].stageAcceptance = [
    {
      stage: "requirements",
      scope: "task",
      acceptedAt: NOW,
      evidence: "approval.md",
    },
    {
      stage: "development",
      scope: "task",
      revision: "old",
      acceptedAt: NOW,
      evidence: "approval.md",
    },
  ];
  f.handoff.progress = 99;
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  assert.equal(
    s.rows[0].phaseChecks.find((p) => p.name === "requirements").state,
    "accepted",
  );
  assert.equal(
    s.rows[0].phaseChecks.find((p) => p.name === "development").state,
    "in_progress",
  );
  assert.ok(!renderCLI(s).includes("99%"));
});
test("rejects unsafe handoff paths and out-of-workspace artifacts", async () => {
  const f = await fixture();
  f.registry.workers[0].handoffPath = "../outside.json";
  f.handoff.outputs = [{ path: "../outside.txt" }];
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  assert.equal(s.rows[0].statusQuality, "unknown");
  assert.ok(s.rows[0].anomalies.some((a) => a.code === "collection_failed"));
});
test("HTML escapes worker text and uses the same rows as CLI", async () => {
  const f = await fixture();
  f.handoff.currentAction = "<script>alert(1)</script>";
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  const h = renderDashboard(s);
  assert.ok(h.includes("&lt;script&gt;"));
  assert.ok(!h.includes("<script>alert(1)"));
  assert.ok(h.includes("T-1"));
  assert.ok(renderCLI(s).includes("T-1"));
});
test("Git HEAD is observed separately and stale report revision is flagged", async () => {
  const f = await fixture();
  await exec("git", ["init", "-q", f.root]);
  await fs.writeFile(path.join(f.root, "code.txt"), "code");
  await exec("git", ["-C", f.root, "add", "code.txt"]);
  await exec("git", [
    "-C",
    f.root,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "fixture",
  ]);
  const s = await collectOnce(f.root, { now: NOW });
  assert.match(s.rows[0].observedRevision, /^[a-f0-9]{40}$/);
  assert.ok(s.rows[0].anomalies.some((a) => a.code === "revision_mismatch"));
});
test("live collection lock prevents concurrent writes", async () => {
  const f = await fixture();
  await fs.mkdir(path.join(f.root, "observability"));
  await fs.writeFile(
    path.join(f.root, "observability/collector.lock"),
    JSON.stringify({ pid: process.pid, token: "other" }),
  );
  await assert.rejects(
    () => collectOnce(f.root, { now: NOW }),
    /already running/,
  );
});

test("temporary Windows file locks retry without losing prior snapshot", async () => {
  const f = await fixture(),
    from = path.join(f.root, "new.tmp"),
    to = path.join(f.root, "target.json");
  await fs.writeFile(from, "new");
  await fs.writeFile(to, "old");
  let attempts = 0;
  await replaceFile(from, to, {
    rename: async (a, b) => {
      if (attempts++ < 2) {
        assert.equal(await fs.readFile(to, "utf8"), "old");
        throw Object.assign(new Error("Windows busy"), { code: "EPERM" });
      }
      await fs.rename(a, b);
    },
    sleep: async () => {},
  });
  assert.equal(attempts, 3);
  assert.equal(await fs.readFile(to, "utf8"), "new");
});
test("permanent replacement failure retains last valid file", async () => {
  const f = await fixture(),
    from = path.join(f.root, "new.tmp"),
    to = path.join(f.root, "target.json");
  await fs.writeFile(from, "new");
  await fs.writeFile(to, "old");
  await assert.rejects(
    () =>
      replaceFile(from, to, {
        rename: async () => {
          throw Object.assign(new Error("Denied"), { code: "EACCES" });
        },
        sleep: async () => {},
      }),
    (e) => e.code === "EACCES",
  );
  assert.equal(await fs.readFile(to, "utf8"), "old");
});

test("dead-lock reclamation has exactly one owner", async () => {
  const f = await fixture(),
    lock = path.join(f.root, "dead.lock");
  await fs.writeFile(lock, JSON.stringify({ pid: 2147483647, token: "dead" }));
  const attempts = await Promise.allSettled([
    acquireLock(lock),
    acquireLock(lock),
  ]);
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  const release = attempts.find((a) => a.status === "fulfilled").value;
  await release();
});
test("invalid session snapshot produces explicit partial status without escaping", async () => {
  const f = await fixture();
  await fs.mkdir(path.join(f.root, "observability"));
  await fs.writeFile(
    path.join(f.root, "observability/sessions.json"),
    JSON.stringify({ sessions: null }),
  );
  const s = await collectOnce(f.root, { now: NOW });
  assert.equal(s.scanStatus, "partial");
  assert.ok(s.errors.some((e) => e.source === "sessions.json"));
  assert.equal(s.rows[0].sessionStatus, null);
});
test("non-array decisions preserve the last good snapshot as unknown", async () => {
  const f = await fixture();
  await collectOnce(f.root, { now: NOW });
  f.registry.decisions = { bad: true };
  await f.save();
  const s = await collectOnce(f.root, { now: NOW });
  assert.equal(s.scanStatus, "unknown");
  assert.equal(s.rows[0].statusQuality, "unknown");
});
test("CLI ages frozen snapshots using current time; HTML updates age locally", async () => {
  const f = await fixture(),
    s = await collectOnce(f.root, { now: NOW }),
    later = "2026-12-16T12:00:00.000Z";
  assert.equal(snapshotView(s, later).status, "unknown");
  const text = renderCLI(s, { now: later });
  assert.ok(text.includes("采集 unknown"));
  assert.ok(text.includes("2 小时前"));
  assert.ok(renderDashboard(s).includes("stale-warning"));
});
test("fatal scan failure publishes unknown while preserving last success", async () => {
  const f = await fixture(),
    first = await collectOnce(f.root, { now: NOW });
  const s = await publishFailure(f.root, new Error("adapter crashed"), {
    now: "2026-12-16T10:03:00.000Z",
  });
  assert.equal(s.scanStatus, "unknown");
  assert.equal(s.lastSuccessfulScanAt, first.lastSuccessfulScanAt);
  assert.equal(s.rows[0].statusQuality, "unknown");
  assert.ok(
    (await fs.readFile(path.join(f.root, "DASHBOARD.html"), "utf8")).includes(
      "unknown",
    ),
  );
});

test("native opt-out removes cached session data from newly collected snapshots and HTML", async () => {
  const f = await fixture();
  const first = await collectOnce(f.root, { now: NOW });
  first.nativeSessions = {
    status: "ok",
    sessions: [{ id: "synthetic-private", title: "Private cached session" }],
  };
  await fs.writeFile(
    path.join(f.root, "observability/latest.json"),
    JSON.stringify(first),
  );
  const s = await collectOnce(f.root, { now: NOW, includeNative: false });
  assert.equal(s.nativeSessions, null);
  assert.ok(!renderDashboard(s).includes("Private cached session"));
  assert.ok(!JSON.stringify(s).includes("synthetic-private"));
});
test("failure publication without native opt-in also excludes cached native data", async () => {
  const f = await fixture();
  const first = await collectOnce(f.root, { now: NOW });
  first.nativeSessions = {
    status: "ok",
    sessions: [{ title: "Private cached session" }],
  };
  await fs.writeFile(
    path.join(f.root, "observability/latest.json"),
    JSON.stringify(first),
  );
  const s = await publishFailure(f.root, new Error("synthetic scan failure"), {
    now: NOW,
  });
  assert.equal(s.nativeSessions, null);
  assert.ok(!renderDashboard(s).includes("Private cached session"));
});

test("status without native opt-in hides cached native data without changing stored history", async () => {
  const f = await fixture();
  const first = await collectOnce(f.root, { now: NOW });
  first.nativeSessions = {
    status: "ok",
    sessions: [{ title: "Private cached session" }],
  };
  first.events = [
    { kind: "native_session_changed", title: "Private cached session" },
  ];
  await fs.writeFile(
    path.join(f.root, "observability/latest.json"),
    JSON.stringify(first),
  );
  const before = await fs.readFile(
    path.join(f.root, "observability/latest.json"),
    "utf8",
  );
  const { fileURLToPath } = await import("node:url");
  const cli = fileURLToPath(new URL("./observe.mjs", import.meta.url));
  const { stdout } = await exec(
    process.execPath,
    [cli, "status", "--root", f.root, "--json"],
    { windowsHide: true, timeout: 10000 },
  );
  assert.ok(!stdout.includes("Private cached session"));
  assert.equal(JSON.parse(stdout).snapshot.nativeSessions, null);
  assert.equal(JSON.parse(stdout).snapshot.sessionAdapter, "not_connected");
  assert.equal(
    await fs.readFile(path.join(f.root, "observability/latest.json"), "utf8"),
    before,
  );
});
