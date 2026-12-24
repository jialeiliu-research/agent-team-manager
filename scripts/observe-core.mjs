import { readNativeSessions } from "./codex-sessions.mjs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const TERMINAL = new Set(["completed", "cancelled"]);
const PHASES = ["requirements", "plan", "development", "review", "acceptance"];
const PHASE_NAMES = {
  requirements: "需求",
  plan: "计划",
  development: "开发",
  review: "审查",
  acceptance: "验收",
};
const STAGE_PHASE = {
  investigating: "requirements",
  designing: "plan",
  implementing: "development",
  reviewing: "review",
  validating: "acceptance",
};
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
export async function acquireLock(file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const token = randomUUID();
  async function create() {
    const handle = await fs.open(file, "wx");
    try {
      await handle.writeFile(
        JSON.stringify({
          pid: process.pid,
          token,
          createdAt: new Date().toISOString(),
        }),
      );
    } finally {
      await handle.close();
    }
    return async () => {
      try {
        const lock = JSON.parse(await fs.readFile(file, "utf8"));
        if (lock.token === token) await fs.unlink(file);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    };
  }
  try {
    return await create();
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const guard = file + ".reclaim";
  try {
    await fs.mkdir(guard);
  } catch (e) {
    if (e.code === "EEXIST")
      throw Error("Collector already running (reclamation in progress)");
    throw e;
  }
  try {
    await fs.writeFile(
      path.join(guard, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        token,
        createdAt: new Date().toISOString(),
      }),
    );
    let lock;
    try {
      lock = JSON.parse(await fs.readFile(file, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") {
        try {
          return await create();
        } catch (f) {
          if (f.code === "EEXIST") throw Error("Collector already running");
          throw f;
        }
      }
      const stat = await fs.stat(file);
      if (Date.now() - stat.mtimeMs < 30000)
        throw Error("Collector already running (lock initializing)");
      lock = {};
    }
    if (pidAlive(lock.pid)) throw Error("Collector already running");
    await fs.unlink(file);
    try {
      return await create();
    } catch (e) {
      if (e.code === "EEXIST") throw Error("Collector already running");
      throw e;
    }
  } finally {
    await fs.unlink(path.join(guard, "owner.json")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    await fs.rmdir(guard);
  }
}
export async function replaceFile(
  from,
  to,
  {
    rename = fs.rename,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    attempts = 10,
  } = {},
) {
  for (let n = 0; n < attempts; n++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(e.code) || n === attempts - 1)
        throw e;
      await sleep(25 * 2 ** Math.min(n, 4));
    }
  }
}
export async function atomicJSON(file, value) {
  const temp = file + "." + randomUUID() + ".tmp";
  await fs.writeFile(temp, JSON.stringify(value, null, 2) + "\n");
  try {
    await replaceFile(temp, file);
  } catch (e) {
    await fs.unlink(temp).catch(() => {});
    throw e;
  }
}
async function readJSON(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}
export async function loadSnapshot(root) {
  try {
    return await readJSON(path.join(root, "observability/latest.json"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
function anomaly(code, message) {
  return { code, message };
}
function safeInside(base, relative) {
  const resolved = path.resolve(base, relative);
  const sub = path.relative(path.resolve(base), resolved);
  if (sub.startsWith(".." + path.sep) || sub === ".." || path.isAbsolute(sub))
    throw Error("Path outside registered workspace");
  return resolved;
}
export async function evidenceDigest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function artifact(base, relative) {
  if (typeof relative !== "string" || !relative)
    return { exists: false, path: relative || null, error: "No artifact path" };
  try {
    const target = safeInside(base, relative);
    const realBase = await fs.realpath(base);
    let stat;
    try {
      stat = await fs.stat(target);
    } catch (e) {
      if (e.code === "ENOENT") return { exists: false, path: target };
      throw e;
    }
    const realTarget = await fs.realpath(target);
    safeInside(realBase, realTarget);
    return {
      exists: stat.isFile(),
      path: target,
      modifiedAt: stat.mtime.toISOString(),
    };
  } catch (e) {
    return { exists: false, path: relative, error: e.message };
  }
}
async function observeRevision(workspace) {
  if (!workspace) return { revision: null, error: null };
  let folder = path.resolve(workspace),
    repository = false;
  while (true) {
    try {
      await fs.access(path.join(folder, ".git"));
      repository = true;
      break;
    } catch {}
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  if (!repository) return { revision: null, error: "No Git repository" };
  try {
    const { stdout } = await exec(
      "git",
      ["-C", workspace, "rev-parse", "HEAD"],
      { timeout: 5000, windowsHide: true, maxBuffer: 65536 },
    );
    const value = stdout.trim();
    return /^[a-f0-9]{40,64}$/.test(value)
      ? { revision: value, error: null }
      : { revision: null, error: "Invalid Git revision" };
  } catch (e) {
    return {
      revision: null,
      error: e.code === "ENOENT" ? "Git unavailable" : "Git HEAD unavailable",
    };
  }
}
async function acceptedPhases(task, currentRevision, now) {
  const records = Array.isArray(task.stageAcceptance)
    ? task.stageAcceptance
    : [];
  const phases = [];
  for (const name of PHASES) {
    let accepted = false;
    let evidenceChanged = false;
    let acceptanceTimeInvalid = false;
    const phaseRecords = records.filter((r) => r.stage === name);
    const hashedRecords = phaseRecords.filter(
      (r) => r.evidenceSha256 !== undefined,
    );
    for (const record of hashedRecords.length ? hashedRecords : phaseRecords) {
      const acceptanceAge = Date.parse(now) - Date.parse(record.acceptedAt);
      if (!Number.isFinite(acceptanceAge) || acceptanceAge < -300000) {
        acceptanceTimeInvalid = true;
        continue;
      }
      const durable =
        record.scope === "task" && ["requirements", "plan"].includes(name);
      if (!durable && (!currentRevision || record.revision !== currentRevision))
        continue;
      const evidence = await artifact(
        task.workspace || task.managerRoot,
        record.evidence,
      );
      if (evidence.exists) {
        if (record.evidenceSha256 !== undefined) {
          try {
            if (
              record.evidenceSha256 !== (await evidenceDigest(evidence.path))
            ) {
              evidenceChanged = true;
              continue;
            }
          } catch {
            evidenceChanged = true;
            continue;
          }
        }
        accepted = true;
        break;
      }
    }
    phases.push({
      name,
      ...(evidenceChanged && !accepted ? { evidenceChanged: true } : {}),
      ...(acceptanceTimeInvalid && !accepted
        ? { acceptanceTimeInvalid: true }
        : {}),
      state: accepted
        ? "accepted"
        : STAGE_PHASE[task.status] === name
          ? "in_progress"
          : "unaccepted",
    });
  }
  return phases;
}
function semantic(row) {
  const { lastSuccessfulAt, collectedAt, ...rest } = row;
  return rest;
}
export async function collectOnce(
  root,
  {
    now = new Date().toISOString(),
    staleSeconds = 900,
    intervalSeconds = 180,
    includeNative = false,
  } = {},
) {
  root = path.resolve(root);
  if (!Number.isFinite(Date.parse(now))) throw Error("Invalid scan time");
  const dir = path.join(root, "observability");
  await fs.mkdir(dir, { recursive: true });
  const release = await acquireLock(path.join(dir, "collector.lock"));
  try {
    const previous = await loadSnapshot(root);
    let registry,
      registryError = null;
    try {
      registry = await readJSON(path.join(root, "tasks.json"));
      if (!Array.isArray(registry.tasks) || !Array.isArray(registry.workers))
        throw Error("Registry needs tasks and workers arrays");
      if (
        registry.decisions !== undefined &&
        !Array.isArray(registry.decisions)
      )
        throw Error("Registry decisions must be an array");
      for (const list of [registry.tasks, registry.workers]) {
        if (list.some((r) => typeof r.id !== "string" || !r.id))
          throw Error("Registry IDs must be nonempty strings");
        if (new Set(list.map((r) => r.id)).size !== list.length)
          throw Error("Duplicate registry ID");
      }
    } catch (e) {
      registryError = e.message;
    }
    let rows = [],
      errors = [],
      events = [],
      decisions = registryError
        ? previous?.decisions || []
        : registry?.decisions || [];
    let sessionData = { sessions: [] };
    try {
      sessionData = await readJSON(path.join(dir, "sessions.json"));
      if (
        !Array.isArray(sessionData.sessions) ||
        sessionData.sessions.some((s) => !s || typeof s.sessionId !== "string")
      )
        throw Error("Invalid session snapshot");
    } catch (e) {
      sessionData = { sessions: [] };
      if (e.code !== "ENOENT")
        errors.push({ source: "sessions.json", message: e.message });
    }
    if (registryError) {
      errors.push({ source: "tasks.json", message: registryError });
      rows = (previous?.rows || []).map((r) => ({
        ...r,
        statusQuality: "unknown",
        anomalies: [
          anomaly("collection_failed", "任务台账采集失败；保留最近记录"),
        ],
        collectedAt: now,
      }));
    } else {
      const active = registry.tasks.filter(
        (t) => !t.archived && !TERMINAL.has(t.status),
      );
      for (const task of registry.tasks.filter((t) => !t.archived)) {
        const worker = registry.workers.find(
          (w) => w.id === task.ownerWorkerId,
        );
        const prior = previous?.rows?.find(
          (r) => r.taskId === task.id && r.workerId === (worker?.id || null),
        );
        const base = {
          taskId: task.id,
          taskTitle: task.title || task.id,
          workerId: worker?.id || null,
          role: worker?.role || null,
          stage: task.status || "unknown",
          currentAction:
            task.currentAction || task.nextAction || "尚无 Worker 交接",
          nextAction: task.nextAction || null,
          informationSource: "manager_registry",
          workerStatus: worker ? "unknown" : "unassigned",
          requestedModel: worker?.requestedModel || null,
          observedModel: null,
          sessionId: worker?.sessionId || null,
          sessionStatus: null,
          sessionQueriedAt: null,
          reportedAt: null,
          lastSuccessfulAt: null,
          collectedAt: now,
          startedAt: task.startedAt || worker?.startedAt || null,
          reportedRevision: null,
          observedRevision: null,
          outputs: [],
          tests: [],
          blockers: [],
          phaseChecks: [],
          anomalies: [],
          statusQuality: worker ? "unknown" : "unassigned",
        };
        let row = { ...base };
        if (worker) {
          try {
            const handoffRelative =
              worker.handoffPath || "handoffs/" + worker.id + ".json";
            const handoffFile = safeInside(root, handoffRelative);
            const report = await readJSON(handoffFile);
            const realRoot = await fs.realpath(root);
            safeInside(realRoot, await fs.realpath(handoffFile));
            if (report.workerId !== worker.id || report.taskId !== task.id)
              throw Error("Handoff task/worker identity mismatch");
            if (
              !Number.isFinite(Date.parse(report.updatedAt)) ||
              Date.parse(report.updatedAt) > Date.parse(now) + 300000
            )
              throw Error("Invalid handoff timestamp");
            if (
              prior?.reportedAt &&
              Date.parse(report.updatedAt) < Date.parse(prior.reportedAt)
            )
              throw Error("Handoff older than last successful record");
            if (
              !Array.isArray(report.outputs || []) ||
              !Array.isArray(report.tests || []) ||
              !Array.isArray(report.blockers || [])
            )
              throw Error("Invalid handoff arrays");
            row = {
              ...base,
              statusQuality: "observed",
              informationSource: "worker_self_report",
              currentAction: report.currentAction || "未说明当前动作",
              nextAction: report.nextAction || task.nextAction || null,
              workerStatus: report.status || "unknown",
              reportedAt: report.updatedAt,
              lastSuccessfulAt: now,
              reportedRevision: report.revision || null,
              startedAt: report.startedAt || base.startedAt,
              blockers: report.blockers || [],
              reportStatus: report.status || "unknown",
            };
            for (const output of report.outputs || []) {
              const found = await artifact(task.workspace || root, output.path);
              row.outputs.push({
                kind: output.kind || "artifact",
                summary: output.summary || null,
                ...found,
              });
              if (found.error)
                row.anomalies.push(anomaly("artifact_invalid", found.error));
            }
            for (const test of report.tests || []) {
              const found = await artifact(
                task.workspace || root,
                test.artifactPath,
              );
              row.tests.push({
                command: test.command || null,
                result: test.result || "unknown",
                exitCode: test.exitCode ?? null,
                revision: test.revision || null,
                observedAt: test.observedAt || null,
                artifactPath: found.path,
                artifactExists: found.exists,
                source: found.exists
                  ? "worker_report_with_artifact"
                  : "worker_self_report",
              });
              if (
                test.result === "failed" ||
                (Number.isInteger(test.exitCode) && test.exitCode !== 0)
              )
                row.anomalies.push(
                  anomaly("tests_failed", "Worker 测试报告失败"),
                );
              if (!found.exists)
                row.anomalies.push(
                  anomaly(
                    "test_evidence_missing",
                    "测试报告产物不存在或不可读取",
                  ),
                );
            }
            if (
              Date.parse(now) - Date.parse(report.updatedAt) >
              staleSeconds * 1000
            )
              row.anomalies.push(
                anomaly(
                  "stale_update",
                  "交接超过 " +
                    Math.round(staleSeconds / 60) +
                    " 分钟未更新；不代表停止",
                ),
              );
            if (row.blockers.length || report.status === "blocked")
              row.anomalies.push(anomaly("blocked", "Worker 自报存在阻塞"));
            if (report.status === "completed" && task.status !== "completed")
              row.anomalies.push(
                anomaly(
                  "completion_claim",
                  "Worker 自报完成；Manager 尚未验收",
                ),
              );
          } catch (e) {
            row = {
              ...(prior || base),
              ...{
                stage: task.status || "unknown",
                statusQuality: "unknown",
                collectedAt: now,
              },
              anomalies: [anomaly("collection_failed", e.message)],
            };
            errors.push({ source: worker.id, message: e.message });
          }
        }
        const git = await observeRevision(task.workspace);
        row.observedRevision = git.revision;
        row.revisionCheck = git.revision
          ? "git_head_observed"
          : git.error || "no_workspace";
        const currentRevision = git.revision || task.currentRevision || null;
        row.phaseChecks = await acceptedPhases(
          { ...task, managerRoot: root },
          currentRevision,
          now,
        );
        if (row.phaseChecks.some((p) => p.evidenceChanged))
          row.anomalies.push(
            anomaly(
              "acceptance_evidence_changed",
              "验收证据内容已变化或无法核对；需重新审查并验收",
            ),
          );
        if (row.phaseChecks.some((p) => p.acceptanceTimeInvalid))
          row.anomalies.push(
            anomaly(
              "acceptance_time_invalid",
              "验收时间无效或明显超前；需重新验收",
            ),
          );
        if (
          row.reportedRevision &&
          currentRevision &&
          row.reportedRevision !== currentRevision
        )
          row.anomalies.push(
            anomaly(
              "revision_mismatch",
              "Worker 版本与当前登记/Git 版本不一致",
            ),
          );
        if (
          row.tests.some(
            (t) =>
              t.revision && currentRevision && t.revision !== currentRevision,
          )
        )
          row.anomalies.push(
            anomaly("test_revision_mismatch", "测试报告未对应当前版本"),
          );
        if (
          task.status === "awaiting_decision" ||
          decisions.some(
            (d) =>
              d.taskId === task.id &&
              !["resolved", "approved", "rejected"].includes(d.status),
          )
        )
          row.anomalies.push(
            anomaly("awaiting_approval", "等待用户决策或批准"),
          );
        if (task.status === "blocked")
          row.anomalies.push(anomaly("blocked", "Manager 台账登记阻塞"));
        if (
          worker &&
          (active.filter((t) => t.ownerWorkerId === worker.id).length > 1 ||
            registry.workers.filter((w) => w.activeTaskId === task.id).length >
              1)
        )
          row.anomalies.push(
            anomaly(
              "duplicate_assignment",
              "同一 Worker 多任务或同一任务多个主要 Worker",
            ),
          );
        if (
          worker?.activeTaskId &&
          worker.activeTaskId !== task.id &&
          !TERMINAL.has(task.status)
        )
          row.anomalies.push(
            anomaly("assignment_mismatch", "Worker 活动任务与主要分派不一致"),
          );
        const session = sessionData.sessions.find(
          (s) => s.sessionId === worker?.sessionId,
        );
        if (session) {
          row.sessionStatus = session.status || "unknown";
          row.sessionQueriedAt = session.queriedAt || null;
          row.sessionSource = session.source || "unverified_snapshot";
          row.observedModel = session.observedModel || null;
          if (
            !Number.isFinite(Date.parse(session.queriedAt)) ||
            Date.parse(now) - Date.parse(session.queriedAt) >
              staleSeconds * 1000
          ) {
            row.sessionStatus = "unknown";
            row.anomalies.push(
              anomaly("session_snapshot_stale", "session 查询快照过期"),
            );
          }
        }
        row.anomalies = [
          ...new Map(row.anomalies.map((a) => [a.code, a])).values(),
        ];
        rows.push(row);
      }
      for (const worker of registry.workers.filter(
        (w) =>
          !registry.tasks.some((t) => !t.archived && t.ownerWorkerId === w.id),
      )) {
        rows.push({
          taskId: null,
          taskTitle: null,
          workerId: worker.id,
          role: worker.role || null,
          stage: worker.activeTaskId ? "unknown" : "idle",
          currentAction: worker.activeTaskId
            ? "未找到已登记任务"
            : "无主要任务分派",
          nextAction: null,
          informationSource: "manager_registry",
          workerStatus: "unknown",
          requestedModel: worker.requestedModel || null,
          observedModel: null,
          reportedAt: null,
          lastSuccessfulAt: null,
          collectedAt: now,
          phaseChecks: [],
          outputs: [],
          tests: [],
          blockers: [],
          anomalies: worker.activeTaskId
            ? [anomaly("orphan_assignment", "Worker 活动任务未登记")]
            : [],
          statusQuality: "unassigned",
        });
      }
    }
    for (const row of rows) {
      const prior = previous?.rows?.find(
        (r) => r.taskId === row.taskId && r.workerId === row.workerId,
      );
      if (
        !prior ||
        JSON.stringify(semantic(row)) !== JSON.stringify(semantic(prior))
      ) {
        const oldCodes = new Set(prior?.anomalies?.map((a) => a.code) || []);
        const newCodes = row.anomalies.filter((a) => !oldCodes.has(a.code));
        const statusNotification =
          ["completed", "blocked", "awaiting_decision"].includes(row.stage) &&
          prior?.stage !== row.stage;
        events.push({
          at: now,
          kind: "state_changed",
          taskId: row.taskId,
          workerId: row.workerId,
          stage: row.stage,
          currentAction: row.currentAction,
          nextAction: row.nextAction,
          quality: row.statusQuality,
          anomalies: row.anomalies,
          notify: statusNotification || newCodes.length > 0,
        });
      }
    }
    for (const prior of previous?.rows || []) {
      if (
        !rows.some(
          (r) => r.taskId === prior.taskId && r.workerId === prior.workerId,
        )
      )
        events.push({
          at: now,
          kind: "assignment_removed",
          taskId: prior.taskId,
          workerId: prior.workerId,
          notify: false,
        });
    }
    const previousDecisions = previous?.decisions || [];
    for (const decision of decisions) {
      const prior = previousDecisions.find((d) => d.id === decision.id);
      if (JSON.stringify(prior) !== JSON.stringify(decision))
        events.push({
          at: now,
          kind: "decision_changed",
          taskId: decision.taskId || null,
          decision,
          notify: !["resolved", "approved", "rejected"].includes(
            decision.status,
          ),
        });
    }
    if (registryError && previous?.scanStatus !== "unknown")
      events.push({
        at: now,
        kind: "collection_failed",
        message: registryError,
        notify: true,
      });
    let native = null;
    if (includeNative) {
      native = await readNativeSessions({ now, staleSeconds });
      if (native.status === "unknown")
        errors.push({
          source: "codex_sessions",
          message: native.errors.map((e) => e.message).join("; "),
        });
      for (const session of native.sessions) {
        const prior = previous?.nativeSessions?.sessions?.find(
          (p) => p.id === session.id,
        );
        if (JSON.stringify(prior) !== JSON.stringify(session))
          events.push({
            at: now,
            kind: "native_session_changed",
            sessionId: session.id,
            title: session.title,
            status: session.status,
            currentAction: session.currentAction,
            notify:
              session.status === "waiting_recorded" &&
              prior?.status !== session.status,
          });
      }
    }
    const snapshot = {
      nativeSessions: native,
      schemaVersion: 1,
      observedAt: now,
      scanStatus: registryError ? "unknown" : errors.length ? "partial" : "ok",
      lastSuccessfulScanAt: registryError
        ? previous?.lastSuccessfulScanAt || null
        : now,
      intervalSeconds,
      sourceMode: includeNative
        ? "codex_local_state_and_handoffs"
        : "handoff_files",
      sessionAdapter: includeNative ? "local_state_readonly" : "not_connected",
      rows,
      decisions,
      errors,
      events,
    };
    await atomicJSON(path.join(dir, "latest.json"), snapshot);
    if (events.length)
      await fs.appendFile(
        path.join(dir, "history.jsonl"),
        events.map((e) => JSON.stringify(e)).join("\n") + "\n",
      );
    const notices = events.filter((e) => e.notify);
    if (notices.length)
      await fs.appendFile(
        path.join(dir, "notifications.jsonl"),
        notices.map((e) => JSON.stringify(e)).join("\n") + "\n",
      );
    else await fs.appendFile(path.join(dir, "notifications.jsonl"), "");
    await fs.appendFile(path.join(dir, "history.jsonl"), "");
    const temp = path.join(root, "DASHBOARD.html." + randomUUID() + ".tmp");
    await fs.writeFile(temp, renderDashboard(snapshot));
    await replaceFile(temp, path.join(root, "DASHBOARD.html"));
    return snapshot;
  } finally {
    await release();
  }
}
function relativeAge(timestamp, now) {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return "未知";
  const secs = Math.max(
    0,
    Math.floor((Date.parse(now) - Date.parse(timestamp)) / 1000),
  );
  return secs < 60
    ? secs + " 秒前"
    : secs < 3600
      ? Math.floor(secs / 60) + " 分钟前"
      : Math.floor(secs / 3600) + " 小时前";
}
function elapsed(timestamp, now) {
  if (!timestamp) return "未知";
  return relativeAge(timestamp, now).replace("前", "");
}
function phaseText(row) {
  return (row.phaseChecks || [])
    .map(
      (p) =>
        PHASE_NAMES[p.name] +
        ":" +
        (p.state === "accepted"
          ? "已验收"
          : p.state === "in_progress"
            ? "进行中"
            : "未验收"),
    )
    .join("；");
}
export function renderCLI(snapshot, { now = new Date().toISOString() } = {}) {
  if (!snapshot) return "尚无观察快照。先运行 scan 或 start。";
  const view = snapshotView(snapshot, now);
  const lines = [
    "Manager 状态看板｜" + snapshot.observedAt + "｜采集 " + view.status,
    "来源：任务台账与交接；仅显式开启 native 时读取本地会话。自报与实际记录分别展示。",
    "任务\tWorker\t模型（记录/请求）\t阶段\t当前动作（自报/台账）\t运行时长\t最近更新",
  ];
  for (const r of snapshot.rows) {
    lines.push(
      [
        r.taskId || "—",
        r.workerId || "—",
        (r.observedModel || "未知") + "/" + (r.requestedModel || "继承"),
        r.stage,
        r.currentAction.replace(/[\r\n\t\x1b]/g, " "),
        elapsed(r.startedAt, now),
        relativeAge(r.reportedAt, now),
      ].join("\t"),
    );
    if (r.statusQuality === "unknown")
      lines.push("  状态未知；最近成功采集：" + (r.lastSuccessfulAt || "无"));
    if (r.anomalies.length)
      lines.push(
        "  异常：" +
          r.anomalies.map((a) => a.code + ": " + a.message).join("；"),
      );
    if (r.nextAction) lines.push("  下一步：" + r.nextAction);
    if (r.phaseChecks.length) lines.push("  验收阶段：" + phaseText(r));
  }
  if (view.stale)
    lines.push("观察快照已过期；Worker 当前状态未知，以上为最近记录。");
  if (!snapshot.rows.length)
    lines.push(
      snapshot.nativeSessions
        ? "没有手工登记任务；以下显示实际发现的 Codex sessions。"
        : "无已登记业务任务或 Worker；不会把演示数据作为真实进度。",
    );
  if (snapshot.nativeSessions)
    lines.push(nativeCLI(snapshot.nativeSessions, now));
  return lines
    .map((line) =>
      String(line)
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
        .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
        .replace(/[\x00-\x08\x0a-\x1f\x7f-\x9f]/g, " "),
    )
    .join("\n");
}
function esc(value) {
  return String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
export function renderDashboard(snapshot) {
  const now = new Date().toISOString();
  const rows = snapshot.rows
    .map(
      (r) =>
        "<article><header><h2>" +
        esc(r.taskId || "未分派") +
        " <small>" +
        esc(r.workerId || "无 Worker") +
        '</small></h2><span class="pill" data-stage="' +
        esc(r.stage) +
        '" data-quality="' +
        esc(r.statusQuality) +
        '">' +
        esc(r.stage) +
        " / " +
        esc(r.statusQuality) +
        '</span></header><div class="action">' +
        esc(r.currentAction) +
        '</div><p class="muted">说明来源：' +
        esc(r.informationSource) +
        " · Worker 状态（自报）：" +
        esc(r.workerStatus) +
        " · 最近交接：" +
        '<span class="report-age" data-time="' +
        esc(r.reportedAt || "") +
        '">' +
        esc(relativeAge(r.reportedAt, now)) +
        "</span>" +
        " · 运行时长：" +
        '<span class="elapsed" data-time="' +
        esc(r.startedAt || "") +
        '">' +
        esc(elapsed(r.startedAt, now)) +
        "</span>" +
        "</p><p>下一步：" +
        esc(r.nextAction) +
        '</p><div class="phases">' +
        (r.phaseChecks || [])
          .map(
            (p) =>
              '<span class="phase ' +
              p.state +
              '">' +
              esc(PHASE_NAMES[p.name]) +
              " · " +
              esc(
                p.state === "accepted"
                  ? "已验收"
                  : p.state === "in_progress"
                    ? "进行中"
                    : "未验收",
              ) +
              "</span>",
          )
          .join("") +
        "</div><details><summary>模型、代码版本、产出与测试</summary><p>实际模型：" +
        esc(r.observedModel) +
        "；候选模型：" +
        esc(r.requestedModel) +
        "</p><p>Git HEAD：" +
        esc(r.observedRevision) +
        "；Worker 自报版本：" +
        esc(r.reportedRevision) +
        "</p><p>session 查询：" +
        esc(r.sessionStatus) +
        "；查询时间：" +
        esc(r.sessionQueriedAt) +
        "</p><p>最近成功采集：" +
        esc(r.lastSuccessfulAt) +
        "</p><pre>" +
        esc(
          JSON.stringify(
            { outputs: r.outputs, tests: r.tests, blockers: r.blockers },
            null,
            2,
          ),
        ) +
        "</pre></details>" +
        (r.anomalies.length
          ? '<ul class="alerts">' +
            r.anomalies
              .map(
                (a) => "<li>" + esc(a.code) + ": " + esc(a.message) + "</li>",
              )
              .join("") +
            "</ul>"
          : "") +
        "</article>",
    )
    .join("");
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="60"><title>Manager · 可观察状态看板</title><style>body{font-family:"Segoe UI","Microsoft YaHei",sans-serif;background:#f4f7fb;color:#203047;line-height:1.7;margin:0}main{max-width:1120px;margin:32px auto;padding:0 24px}h1{font-size:32px}.hero,article{background:white;border:1px solid #dce5f0;border-radius:14px;padding:26px;margin:18px 0}header{display:flex;gap:15px;justify-content:space-between;align-items:center}h2{font-size:21px;margin:0}small,.muted{color:#657b98;font-size:13px}.pill{font-size:12px;padding:5px 10px;border-radius:20px;background:#edf3fb}.action{font-size:19px;margin-top:18px}.phases{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}.phase{font-size:12px;padding:6px 9px;background:#f1f4f8;border-radius:6px}.accepted{background:#def3e9;color:#166446}.in_progress{background:#e5edff;color:#244dab}.alerts{background:#fff4e6;padding:16px 32px;border-radius:8px;color:#8a530a}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;background:#f5f7fb;padding:15px}a{color:#245cc0}summary{cursor:pointer}footer{font-size:13px;color:#64748b}@media print{body{background:white}article{break-inside:avoid}details{display:none}}</style></head><body><main><div class="hero"><h1>一个人管理一个 AI 团队</h1><h2>可观察状态看板</h2><p>观察时间：' +
    esc(snapshot.observedAt) +
    " · 采集：" +
    '<span id="scan-state">' +
    esc(snapshot.scanStatus) +
    "</span>" +
    " · 周期：" +
    esc(snapshot.intervalSeconds) +
    ' 秒</p><p id="stale-warning" hidden>观察快照已过期，Worker 当前状态未知；下面显示的是最近成功记录。</p><p>最近完整台账采集：' +
    esc(snapshot.lastSuccessfulScanAt) +
    '</p><p class="muted">登记任务来自台账、交接和版本/测试证据；仅显式开启 native 时读取本地会话。状态为最近记录，不是项目完成判定。页面每 60 秒刷新快照。</p>Local observation snapshot · Worker statements require verification</div>' +
    nativeHTML(snapshot.nativeSessions) +
    (rows ||
      "<article><h2>暂无已登记业务任务或 Worker</h2><p>采集器已提供状态数据结构；此处没有填充演示进度。</p></article>") +
    "<article><h2>本轮状态变化与决策</h2><pre>" +
    esc(
      JSON.stringify(
        {
          events: snapshot.events,
          decisions: snapshot.decisions,
          errors: snapshot.errors,
        },
        null,
        2,
      ),
    ) +
    "</pre></article><footer>扫描器只记录观察，不执行模型讨论、重分派、升级或归档。历史与通知保存在 observability 目录，本地通知记录不会自动发送聊天消息。</footer></main><script>const observedAt=" +
    JSON.stringify(snapshot.observedAt) +
    ",interval=" +
    JSON.stringify(snapshot.intervalSeconds || 180) +
    ",initial=" +
    JSON.stringify(snapshot.scanStatus) +
    ';function age(t){const ms=Date.now()-Date.parse(t);if(!t||!Number.isFinite(ms))return"未知";const s=Math.max(0,Math.floor(ms/1000));return s<60?s+" 秒前":s<3600?Math.floor(s/60)+" 分钟前":Math.floor(s/3600)+" 小时前"}function update(){const ms=Date.now()-Date.parse(observedAt),stale=!Number.isFinite(ms)||ms>(Math.max(30,interval*2)+30)*1000||ms< -300000;document.getElementById("scan-state").textContent=stale?"unknown":initial;document.getElementById("stale-warning").hidden=!stale;document.querySelectorAll(".report-age").forEach(e=>e.textContent=age(e.dataset.time));document.querySelectorAll(".elapsed").forEach(e=>e.textContent=age(e.dataset.time).replace("前",""));document.querySelectorAll(".pill").forEach(e=>e.textContent=e.dataset.stage+" / "+(stale?"unknown（最近记录）":e.dataset.quality))}update();setInterval(update,1000);</script></body></html>'
  );
}
export function snapshotView(snapshot, now = new Date().toISOString()) {
  const age = Date.parse(now) - Date.parse(snapshot.observedAt);
  const threshold =
    (Math.max(30, (snapshot.intervalSeconds || 180) * 2) + 30) * 1000;
  const stale = !Number.isFinite(age) || age > threshold || age < -300000;
  return {
    status: stale ? "unknown" : snapshot.scanStatus,
    stale,
    ageSeconds: Number.isFinite(age)
      ? Math.max(0, Math.floor(age / 1000))
      : null,
  };
}
export async function publishFailure(
  root,
  error,
  {
    now = new Date().toISOString(),
    intervalSeconds = 180,
    includeNative = false,
  } = {},
) {
  const dir = path.join(root, "observability");
  await fs.mkdir(dir, { recursive: true });
  const release = await acquireLock(path.join(dir, "collector.lock"));
  try {
    const previous = await loadSnapshot(root);
    const changed =
      previous?.scanStatus !== "unknown" ||
      previous?.errors?.[0]?.message !== error.message;
    const events = changed
      ? [
          {
            at: now,
            kind: "collection_failed",
            message: error.message,
            notify: true,
          },
        ]
      : [];
    const snapshot = {
      ...(previous || {
        schemaVersion: 1,
        rows: [],
        decisions: [],
        sourceMode: "handoff_files",
        sessionAdapter: "not_connected",
      }),
      nativeSessions: includeNative ? previous?.nativeSessions || null : null,
      sourceMode: includeNative
        ? "codex_local_state_and_handoffs"
        : "handoff_files",
      sessionAdapter: includeNative ? "local_state_readonly" : "not_connected",
      observedAt: now,
      scanStatus: "unknown",
      intervalSeconds,
      lastSuccessfulScanAt: previous?.lastSuccessfulScanAt || null,
      rows: (previous?.rows || []).map((r) => ({
        ...r,
        statusQuality: "unknown",
        collectedAt: now,
        anomalies: [anomaly("collection_failed", error.message)],
      })),
      errors: [{ source: "collector", message: error.message }],
      events,
    };
    await atomicJSON(path.join(dir, "latest.json"), snapshot);
    const temp = path.join(root, "DASHBOARD.html." + randomUUID() + ".tmp");
    await fs.writeFile(temp, renderDashboard(snapshot));
    await replaceFile(temp, path.join(root, "DASHBOARD.html"));
    if (events.length) {
      await fs.appendFile(
        path.join(dir, "history.jsonl"),
        events.map((e) => JSON.stringify(e)).join("\n") + "\n",
      );
      await fs.appendFile(
        path.join(dir, "notifications.jsonl"),
        events.map((e) => JSON.stringify(e)).join("\n") + "\n",
      );
    }
    return snapshot;
  } finally {
    await release();
  }
}

function nativeCLI(native, now = new Date().toISOString()) {
  if (!native) return "";
  const lines = [
    "真实 Codex sessions｜" +
      native.status +
      "｜查询 " +
      native.observedAt +
      "｜最近 " +
      native.sessions.length +
      " / " +
      (native.totalKnownNonArchived ?? "?") +
      " 个未归档会话",
    "状态来自实际任务事件；本轮结束不等于项目完成。",
  ];
  for (const s of native.sessions) {
    lines.push(
      [
        s.id.slice(0, 8),
        s.title,
        s.role,
        s.observedModel || s.configuredModel || "未知",
        s.status,
        relativeAge(s.lastUpdatedAt, now),
      ].join("\t"),
    );
    lines.push("  当前：" + (s.currentAction || "未知"));
    if (s.recentOutput) lines.push("  最近产出（记录）：" + s.recentOutput);
    lines.push("  下一步：" + (s.nextAction || "未明确"));
  }
  for (const error of native.errors || [])
    lines.push("  读取错误：" + (error.sessionId || "") + " " + error.message);
  return lines.join("\n");
}
function nativeHTML(native) {
  if (!native) return "";
  return (
    "<article><h2>真实 Codex sessions</h2><p>来源：本机只读状态库与任务日志；查询 " +
    esc(native.observedAt) +
    "；最近 " +
    native.sessions.length +
    " / " +
    esc(native.totalKnownNonArchived) +
    ' 个未归档会话。</p><p class="muted">状态是最近实际记录；本轮结束不等于项目完成。过期的活动记录显示未知。</p></article>' +
    native.sessions
      .map(
        (s) =>
          "<article><header><h2>" +
          esc(s.title) +
          " <small>" +
          esc(s.id.slice(0, 8)) +
          '</small></h2><span class="pill" data-stage="' +
          esc(s.status) +
          '" data-quality="recorded">' +
          esc(s.status) +
          '</span></header><p class="muted">角色：' +
          esc(s.role) +
          "；实际模型：" +
          esc(s.observedModel) +
          "；配置模型：" +
          esc(s.configuredModel) +
          '；更新：<span class="report-age" data-time="' +
          esc(s.lastUpdatedAt || "") +
          '">' +
          esc(s.lastUpdatedAt) +
          '</span></p><div class="action">' +
          esc(s.currentAction) +
          "</div><p>最近产出（记录）：" +
          esc(s.recentOutput) +
          "</p><p>下一步：" +
          esc(s.nextAction) +
          '</p><p class="muted">工作目录：' +
          esc(s.cwd) +
          "；来源：" +
          esc(s.source) +
          "</p></article>",
      )
      .join("")
  );
}
export async function refreshNative(snapshot, options = {}) {
  const native = await readNativeSessions(options);
  return {
    ...(snapshot || {
      schemaVersion: 1,
      observedAt: new Date().toISOString(),
      scanStatus: "ok",
      intervalSeconds: 180,
      rows: [],
      errors: [],
      events: [],
      decisions: [],
    }),
    nativeSessions: native,
    sourceMode: "codex_local_state_and_handoffs",
  };
}
