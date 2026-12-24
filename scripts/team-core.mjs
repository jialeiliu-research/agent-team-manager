import * as fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { acquireLock, atomicJSON, evidenceDigest } from "./observe-core.mjs";
const exec = promisify(execFile);
const TERMINAL = new Set(["completed", "cancelled"]);
const STATES = new Set([
  "queued",
  "investigating",
  "designing",
  "awaiting_decision",
  "implementing",
  "reviewing",
  "validating",
  "blocked",
  "paused",
  "completed",
  "cancelled",
]);
const PHASES = ["requirements", "plan", "development", "review", "acceptance"];
function id(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)
  )
    throw Error("Invalid registry ID");
  return value;
}
function when(value) {
  if (
    !Number.isFinite(Date.parse(value)) ||
    Date.parse(value) > Date.now() + 300000
  )
    throw Error("Invalid record timestamp");
  return value;
}
function dedicatedHandoff(worker) {
  const expected = "handoffs/" + id(worker.id) + ".json";
  if (worker.handoffPath && worker.handoffPath !== expected)
    throw Error("Worker requires a dedicated handoff JSON path");
  return expected;
}
async function handoffDirectory(root) {
  const realBase = await fs.realpath(root);
  const dir = path.join(realBase, "handoffs");
  try {
    await fs.lstat(dir);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    try {
      await fs.mkdir(dir);
    } catch (f) {
      if (f.code !== "EEXIST") throw f;
    }
  }
  const actual = await fs.realpath(dir);
  const relative = path.relative(realBase, actual);
  if (
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  )
    throw Error("Handoff directory outside workspace");
  if (!(await fs.stat(actual)).isDirectory())
    throw Error("Handoff directory is not a directory");
  return actual;
}
function active(task) {
  return !task.archived && !TERMINAL.has(task.status);
}
export function validateRegistry(data) {
  if (
    !Array.isArray(data.tasks) ||
    !Array.isArray(data.workers) ||
    !Array.isArray(data.decisions || [])
  )
    throw Error("Registry arrays are required");
  for (const rows of [data.tasks, data.workers]) {
    rows.forEach((row) => id(row.id));
    if (new Set(rows.map((row) => row.id)).size !== rows.length)
      throw Error("Duplicate registry ID");
  }
  data.workers.forEach(dedicatedHandoff);
  const tasks = new Map(data.tasks.map((t) => [t.id, t]));
  const workers = new Map(data.workers.map((w) => [w.id, w]));
  const owners = new Set();
  for (const task of data.tasks) {
    if (task.status && !STATES.has(task.status))
      throw Error("Invalid task state");
    if (!Array.isArray(task.dependsOn || []))
      throw Error("Invalid dependencies");
    for (const dependency of task.dependsOn || [])
      if (!tasks.has(dependency)) throw Error("Unknown dependency");
    if (active(task) && task.ownerWorkerId) {
      if (!workers.has(task.ownerWorkerId))
        throw Error("Unknown primary worker");
      if (owners.has(task.ownerWorkerId))
        throw Error("Worker has multiple active tasks");
      owners.add(task.ownerWorkerId);
      if (workers.get(task.ownerWorkerId).activeTaskId !== task.id)
        throw Error("Task and worker assignment mismatch");
    }
  }
  for (const worker of data.workers)
    if (worker.activeTaskId) {
      const task = tasks.get(worker.activeTaskId);
      if (!task || !active(task) || task.ownerWorkerId !== worker.id)
        throw Error("Worker has an orphan active assignment");
    }
  const visiting = new Set(),
    done = new Set();
  function visit(name) {
    if (visiting.has(name)) throw Error("Dependency cycle");
    if (done.has(name)) return;
    visiting.add(name);
    for (const dependency of tasks.get(name).dependsOn || []) visit(dependency);
    visiting.delete(name);
    done.add(name);
  }
  for (const name of tasks.keys()) visit(name);
  return data;
}
export async function inspectRegistry(root) {
  return validateRegistry(
    JSON.parse(await fs.readFile(path.join(root, "tasks.json"), "utf8")),
  );
}
async function mutate(root, operation) {
  root = path.resolve(root);
  await fs.mkdir(root, { recursive: true });
  const release = await acquireLock(path.join(root, "manager.lock"));
  try {
    const data = await inspectRegistry(root);
    const result = await operation(data, root);
    validateRegistry(data);
    data.revision = (data.revision || 0) + 1;
    data.updatedAt = new Date().toISOString();
    await atomicJSON(path.join(root, "tasks.json"), data);
    return result;
  } finally {
    await release();
  }
}
export async function initWorkspace(root) {
  root = path.resolve(root);
  await fs.mkdir(root, { recursive: true });
  const release = await acquireLock(path.join(root, "manager.lock"));
  try {
    try {
      await fs.access(path.join(root, "tasks.json"));
      throw Error(
        "Registry already exists; initialization will not overwrite it.",
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const data = {
      schemaVersion: 1,
      revision: 1,
      updatedAt: new Date().toISOString(),
      tasks: [],
      workers: [],
      decisions: [],
    };
    await handoffDirectory(root);
    await atomicJSON(path.join(root, "tasks.json"), data);
    return data;
  } finally {
    await release();
  }
}
function taskFor(data, name) {
  const task = data.tasks.find((t) => t.id === name);
  if (!task) throw Error("Unknown task");
  return task;
}
export async function addTask(root, input) {
  id(input.id);
  if (
    typeof input.title !== "string" ||
    !input.title.trim() ||
    !Array.isArray(input.acceptanceCriteria) ||
    !input.acceptanceCriteria.length ||
    input.acceptanceCriteria.some((v) => typeof v !== "string" || !v.trim())
  )
    throw Error("Task title and acceptance criteria are required");
  return mutate(root, (data) => {
    if (data.tasks.some((t) => t.id === input.id))
      throw Error("Task ID already exists");
    const task = {
      ...input,
      status: "queued",
      ownerWorkerId: null,
      dependsOn: input.dependsOn || [],
      stageAcceptance: [],
      updatedAt: new Date().toISOString(),
    };
    data.tasks.push(task);
    return task;
  });
}
export async function registerWorker(root, input) {
  id(input.id);
  dedicatedHandoff(input);
  if (typeof input.role !== "string" || !input.role.trim())
    throw Error("Worker role is required");
  if (
    input.status &&
    !["idle", "running", "unknown", "reserved", "waiting", "stopped"].includes(
      input.status,
    )
  )
    throw Error("Invalid worker registry status");
  if (input.observedAt) when(input.observedAt);
  return mutate(root, (data) => {
    const existing = data.workers.find((w) => w.id === input.id);
    if (existing) {
      Object.assign(existing, {
        ...input,
        activeTaskId: existing.activeTaskId || null,
        updatedAt: new Date().toISOString(),
      });
      return existing;
    }
    const worker = {
      ...input,
      status: input.status || "unknown",
      activeTaskId: null,
      handoffPath: input.handoffPath || "handoffs/" + input.id + ".json",
      updatedAt: new Date().toISOString(),
    };
    data.workers.push(worker);
    return worker;
  });
}
export async function assignTask(root, { taskId, workerId }) {
  return mutate(root, (data) => {
    const task = taskFor(data, taskId);
    const worker = data.workers.find((w) => w.id === workerId);
    if (!worker) throw Error("Unknown worker");
    if (!active(task)) throw Error("Task is not active");
    if (task.ownerWorkerId === worker.id && worker.activeTaskId === task.id)
      return task;
    if (task.ownerWorkerId) throw Error("Task already has a primary owner");
    if (worker.activeTaskId || worker.status !== "idle")
      throw Error("Worker is busy or has an active assignment");
    const observationAge = Date.now() - Date.parse(worker.observedAt);
    if (
      worker.sessionId &&
      (!Number.isFinite(observationAge) ||
        observationAge > 900000 ||
        observationAge < -300000)
    )
      throw Error("Worker session requires a fresh idle observation");
    if (task.project && worker.project && task.project !== worker.project)
      throw Error("Worker project does not match task");
    for (const dependency of task.dependsOn || [])
      if (taskFor(data, dependency).status !== "completed")
        throw Error("Dependency is not accepted as completed");
    task.ownerWorkerId = worker.id;
    task.currentAction = "Assigned; host dispatch is pending.";
    task.updatedAt = new Date().toISOString();
    worker.activeTaskId = task.id;
    worker.status = "reserved";
    return task;
  });
}
function inside(base, relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative))
    throw Error("Evidence and handoff paths must be relative");
  const target = path.resolve(base, relative),
    sub = path.relative(path.resolve(base), target);
  if (sub === ".." || sub.startsWith(".." + path.sep) || path.isAbsolute(sub))
    throw Error("Path outside workspace");
  return target;
}
async function evidence(base, relative) {
  const target = inside(base, relative);
  const actualBase = await fs.realpath(base);
  const actual = await fs.realpath(target);
  const sub = path.relative(actualBase, actual);
  if (sub === ".." || sub.startsWith(".." + path.sep) || path.isAbsolute(sub))
    throw Error("Evidence outside workspace");
  if (!(await fs.stat(actual)).isFile()) throw Error("Evidence must be a file");
  return actual;
}
async function revision(task) {
  if (task.workspace) {
    try {
      const { stdout } = await exec(
        "git",
        ["-C", task.workspace, "rev-parse", "HEAD"],
        { windowsHide: true, timeout: 5000 },
      );
      return stdout.trim();
    } catch {}
  }
  return task.currentRevision || null;
}
export async function writeHandoff(root, input) {
  id(input.workerId);
  when(input.updatedAt);
  return mutate(root, async (data, base) => {
    const task = taskFor(data, input.taskId);
    const worker = data.workers.find((w) => w.id === input.workerId);
    if (
      !worker ||
      task.ownerWorkerId !== worker.id ||
      worker.activeTaskId !== task.id
    )
      throw Error("Handoff worker does not match task owner");
    for (const name of ["outputs", "tests", "blockers"])
      if (input[name] !== undefined && !Array.isArray(input[name]))
        throw Error("Invalid handoff arrays");
    if (
      !["running", "waiting", "blocked", "completed", "unknown"].includes(
        input.status,
      )
    )
      throw Error("Invalid worker report status");
    dedicatedHandoff(worker);
    if (
      input.stage &&
      ![
        "investigating",
        "designing",
        "implementing",
        "reviewing",
        "validating",
        "blocked",
        "awaiting_decision",
      ].includes(input.stage)
    )
      throw Error("Worker stage cannot change a manager-only task state");
    const file = path.join(await handoffDirectory(base), worker.id + ".json");
    let prior;
    try {
      prior = JSON.parse(await fs.readFile(file, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
    }
    if (
      prior?.taskId === task.id &&
      prior?.workerId === worker.id &&
      Date.parse(input.updatedAt) < Date.parse(prior.updatedAt)
    )
      throw Error("Handoff timestamp is older than the current report");
    await atomicJSON(file, {
      schemaVersion: 1,
      outputs: [],
      tests: [],
      blockers: [],
      ...input,
    });
    task.currentAction = input.currentAction || task.currentAction;
    task.nextAction = input.nextAction || null;
    if (input.stage && STATES.has(input.stage) && !TERMINAL.has(input.stage))
      task.status = input.stage;
    task.updatedAt = new Date().toISOString();
    return { path: file, source: "worker_self_report", taskCompleted: false };
  });
}
export async function acceptStage(root, input) {
  if (!PHASES.includes(input.stage)) throw Error("Invalid acceptance stage");
  return mutate(root, async (data, base) => {
    const task = taskFor(data, input.taskId);
    const current = await revision(task);
    const durable =
      input.scope === "task" && ["requirements", "plan"].includes(input.stage);
    if (!durable && (!current || input.revision !== current))
      throw Error("Acceptance revision does not match current task");
    const evidenceFile = await evidence(task.workspace || base, input.evidence);
    const record = {
      stage: input.stage,
      scope: input.scope || "revision",
      revision: input.revision || null,
      evidence: input.evidence,
      evidenceSha256: await evidenceDigest(evidenceFile),
      acceptedAt: when(input.acceptedAt || new Date().toISOString()),
    };
    task.stageAcceptance = task.stageAcceptance || [];
    task.stageAcceptance.push(record);
    return record;
  });
}
export async function completeTask(root, { taskId }) {
  return mutate(root, async (data, base) => {
    const task = taskFor(data, taskId);
    if (["paused", "blocked", "awaiting_decision"].includes(task.status))
      throw Error(
        "Resolve the paused, blocked or pending-decision task state before completion",
      );
    const worker = data.workers.find((w) => w.id === task.ownerWorkerId);
    if (!worker)
      throw Error(
        "Completion requires a primary worker and acceptance evidence",
      );
    const current = await revision(task);
    for (const stage of PHASES) {
      let valid = false;
      for (const record of (task.stageAcceptance || []).filter(
        (r) => r.stage === stage,
      )) {
        const durable =
          record.scope === "task" && ["requirements", "plan"].includes(stage);
        if (!durable && (!current || record.revision !== current)) continue;
        if (
          typeof record.evidenceSha256 !== "string" ||
          !/^[a-f0-9]{64}$/.test(record.evidenceSha256)
        )
          continue;
        try {
          when(record.acceptedAt);
          const file = await evidence(task.workspace || base, record.evidence);
          if (record.evidenceSha256 !== (await evidenceDigest(file))) continue;
          valid = true;
          break;
        } catch {}
      }
      if (!valid)
        throw Error(
          "Current acceptance evidence missing or changed for " + stage,
        );
    }
    const file = await evidence(
      base,
      worker.handoffPath || "handoffs/" + worker.id + ".json",
    );
    const report = JSON.parse(await fs.readFile(file, "utf8"));
    when(report.updatedAt);
    for (const field of ["tests", "outputs", "blockers"])
      if (!Array.isArray(report[field] || []))
        throw Error("Invalid completed handoff");
    if (
      report.taskId !== task.id ||
      report.workerId !== worker.id ||
      report.status !== "completed"
    )
      throw Error("Completion requires a matching completed handoff");
    if (current && report.revision !== current)
      throw Error("Handoff revision is not current");
    if ((report.blockers || []).length || (task.blockers || []).length)
      throw Error("Unresolved blockers remain");
    if (
      (data.decisions || []).some(
        (d) =>
          d.taskId === task.id &&
          !["resolved", "approved", "rejected"].includes(d.status),
      )
    )
      throw Error("Unresolved decisions remain");
    for (const output of report.outputs || [])
      await evidence(task.workspace || base, output.path);
    for (const test of report.tests || []) {
      if (test.result !== "passed" || test.exitCode !== 0)
        throw Error("Reported test is not passed");
      if (current && test.revision !== current)
        throw Error("Test revision is not current");
      await evidence(task.workspace || base, test.artifactPath);
    }
    task.status = "completed";
    task.updatedAt = new Date().toISOString();
    worker.activeTaskId = null;
    worker.status = "idle";
    return {
      taskId: task.id,
      status: "completed",
      releasedWorker: worker.id,
      source: "manager_acceptance_record",
    };
  });
}
