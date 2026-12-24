#!/usr/bin/env node
import { renderBoard } from "./cli-display.mjs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  collectOnce,
  loadSnapshot,
  renderCLI,
  acquireLock,
  pidAlive,
  atomicJSON,
  publishFailure,
  refreshNative,
} from "./observe-core.mjs";
const SCRIPT = fileURLToPath(import.meta.url);
const DEFAULT_ROOT = path.resolve(
  path.dirname(SCRIPT),
  "../.runtime/workspace",
);
async function readOptional(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function readStopRequest(file) {
  try {
    return await readOptional(file);
  } catch (e) {
    // A partial or malformed control file is not an authorized stop request.
    // Keep collection running; retry the file on the next control check.
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}
export async function runWatch(
  root,
  {
    intervalSeconds = 180,
    staleSeconds = 900,
    maxScans = Infinity,
    quiet = false,
    includeNative = false,
  } = {},
) {
  root = path.resolve(root);
  if (!Number.isFinite(intervalSeconds) || intervalSeconds < 0.1)
    throw Error("Interval must be at least 0.1 seconds");
  const dir = path.join(root, "observability");
  await fs.mkdir(dir, { recursive: true });
  const release = await acquireLock(path.join(dir, "watch.lock"));
  const token = randomUUID();
  const state = {
    schemaVersion: 1,
    pid: process.pid,
    token,
    status: "running",
    startedAt: new Date().toISOString(),
    intervalSeconds,
    scanCount: 0,
    lastHeartbeatAt: null,
    nextScanAt: null,
  };
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    await atomicJSON(path.join(dir, "watcher.json"), state);
    if (!quiet)
      console.log(
        "Collector started; interval " +
          intervalSeconds +
          "s; no model calls or reassignment.",
      );
    while (!stopping) {
      const request = await readStopRequest(
        path.join(dir, "stop-request.json"),
      );
      if (request?.token === token) break;
      const next = Date.now() + intervalSeconds * 1000;
      try {
        const snapshot = await collectOnce(root, {
          intervalSeconds,
          staleSeconds,
          includeNative,
        });
        state.scanCount++;
        state.lastScanStatus = snapshot.scanStatus;
        state.lastScanAt = snapshot.observedAt;
        if (!quiet)
          for (const event of snapshot.events.filter((e) => e.notify))
            console.log(JSON.stringify(event));
      } catch (e) {
        state.lastError = e.message;
        state.lastScanStatus = "unknown";
        try {
          await publishFailure(root, e, { intervalSeconds, includeNative });
        } catch (publishError) {
          state.lastPublishError = publishError.message;
        }
        if (!quiet) console.error("Scan failed: " + e.message);
      }
      state.lastHeartbeatAt = new Date().toISOString();
      state.nextScanAt = new Date(next).toISOString();
      await atomicJSON(path.join(dir, "watcher.json"), state);
      if (state.scanCount >= maxScans) break;
      while (!stopping && Date.now() < next) {
        const pending = await readStopRequest(
          path.join(dir, "stop-request.json"),
        );
        if (pending?.token === token) {
          stopping = true;
          break;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(1000, Math.max(1, next - Date.now()))),
        );
      }
    }
  } finally {
    state.status = "stopped";
    state.stoppedAt = new Date().toISOString();
    state.nextScanAt = null;
    await atomicJSON(path.join(dir, "watcher.json"), state);
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    await release();
    if (!quiet) console.log("Collector stopped.");
  }
  return state;
}
async function startWatch(root, options) {
  const dir = path.join(root, "observability");
  await fs.mkdir(dir, { recursive: true });
  const release = await acquireLock(path.join(dir, "start.lock"));
  try {
    const current = await readOptional(path.join(dir, "watcher.json"));
    if (current?.status === "running" && pidAlive(current.pid)) {
      console.log("Collector already running: PID " + current.pid);
      return current;
    }
    const stdout = await fs.open(path.join(dir, "watch.stdout.log"), "a");
    const stderr = await fs.open(path.join(dir, "watch.stderr.log"), "a");
    let child;
    try {
      child = spawn(
        process.execPath,
        [
          SCRIPT,
          "watch",
          "--root",
          root,
          "--interval",
          String(options.intervalSeconds),
          "--stale",
          String(options.staleSeconds),
          ...(options.includeNative ? ["--native"] : ["--no-native"]),
        ],
        {
          detached: true,
          windowsHide: true,
          stdio: ["ignore", stdout.fd, stderr.fd],
        },
      );
      await new Promise((resolve, reject) => {
        child.once("spawn", resolve);
        child.once("error", reject);
      });
      child.unref();
    } finally {
      await stdout.close();
      await stderr.close();
    }
    for (let n = 0; n < 100; n++) {
      const watcher = await readOptional(path.join(dir, "watcher.json"));
      if (watcher?.pid === child.pid && watcher.status === "running") {
        console.log(
          "Started hidden collector: PID " +
            child.pid +
            "; " +
            watcher.intervalSeconds +
            " seconds.",
        );
        return watcher;
      }
      if (!pidAlive(child.pid))
        throw Error("Collector exited; inspect watch.stderr.log");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error(
      "Collector startup not confirmed; inspect watcher.json before retrying",
    );
  } finally {
    await release();
  }
}
async function stopWatch(root) {
  const dir = path.join(root, "observability");
  const watcher = await readOptional(path.join(dir, "watcher.json"));
  if (!watcher || watcher.status !== "running" || !pidAlive(watcher.pid)) {
    console.log("No running collector.");
    return;
  }
  await atomicJSON(path.join(dir, "stop-request.json"), {
    token: watcher.token,
    requestedAt: new Date().toISOString(),
  });
  for (let n = 0; n < 50; n++) {
    const current = await readOptional(path.join(dir, "watcher.json"));
    if (current?.token === watcher.token && current.status === "stopped") {
      console.log("Collector stopped.");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  console.log("Stop requested; current scan will finish before stopping.");
}
function parseArgs(args) {
  let command = args[0] || "status",
    options = {
      root: DEFAULT_ROOT,
      intervalSeconds: 180,
      staleSeconds: 900,
      limit: 20,
      json: false,
      includeNative: false,
      verbose: false,
      width: process.stdout.columns || 100,
      color: !!process.stdout.isTTY,
    };
  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--json") options.json = true;
    else if (args[i] === "--verbose") options.verbose = true;
    else if (args[i] === "--color") options.color = true;
    else if (args[i] === "--width") options.width = Number(args[++i]);
    else if (args[i] === "--native") options.includeNative = true;
    else if (args[i] === "--no-native") options.includeNative = false;
    else if (args[i] === "--confirm-stopped") options.confirmed = true;
    else if (args[i] === "--root") options.root = path.resolve(args[++i]);
    else if (args[i] === "--interval")
      options.intervalSeconds = Number(args[++i]);
    else if (args[i] === "--stale") options.staleSeconds = Number(args[++i]);
    else if (args[i] === "--limit") options.limit = Number(args[++i]);
    else throw Error("Unknown argument " + args[i]);
  }
  if (
    !Number.isFinite(options.intervalSeconds) ||
    options.intervalSeconds < 0.1 ||
    !Number.isFinite(options.staleSeconds) ||
    options.staleSeconds <= 0
  )
    throw Error("Invalid interval or stale threshold");
  if (
    !Number.isInteger(options.limit) ||
    options.limit < 1 ||
    options.limit > 1000
  )
    throw Error("History limit must be 1..1000");
  return { command, options };
}
async function main(args) {
  const { command, options } = parseArgs(args);
  const root = options.root;
  if (command === "status") {
    let snapshot = await loadSnapshot(root);
    if (snapshot && !options.includeNative)
      snapshot = {
        ...snapshot,
        nativeSessions: null,
        sourceMode: "handoff_files",
        sessionAdapter: "not_connected",
        events: (snapshot.events || []).filter(
          (e) => e.kind !== "native_session_changed",
        ),
        errors: (snapshot.errors || []).filter(
          (e) => e.source !== "codex_sessions",
        ),
      };
    if (options.includeNative)
      snapshot = await refreshNative(snapshot, { limit: options.limit });
    const watcher = await readOptional(
      path.join(root, "observability/watcher.json"),
    );
    if (!options.json && !options.verbose && options.includeNative) {
      console.log(
        renderBoard(snapshot, {
          watcher: watcher
            ? { ...watcher, processAlive: pidAlive(watcher.pid) }
            : null,
          width: options.width,
          color: options.color,
        }),
      );
      return;
    }
    console.log(
      options.json
        ? JSON.stringify(
            {
              snapshot,
              watcher: watcher
                ? { ...watcher, processAlive: pidAlive(watcher.pid) }
                : null,
            },
            null,
            2,
          )
        : renderCLI(
            watcher?.lastScanStatus === "unknown" && snapshot
              ? { ...snapshot, scanStatus: "unknown" }
              : snapshot,
          ) +
            "\n采集器：" +
            (watcher?.status === "running" && pidAlive(watcher.pid)
              ? "运行中，" +
                watcher.intervalSeconds +
                " 秒周期；最近扫描 " +
                watcher.lastScanAt
              : "未运行/状态未知"),
    );
  } else if (command === "scan") {
    const snapshot = await collectOnce(root, options);
    console.log(
      options.json ? JSON.stringify(snapshot, null, 2) : renderCLI(snapshot),
    );
  } else if (command === "history" || command === "notifications") {
    let records = [];
    try {
      records = (
        await fs.readFile(
          path.join(
            root,
            "observability",
            command === "history" ? "history.jsonl" : "notifications.jsonl",
          ),
          "utf8",
        )
      )
        .split("\n")
        .filter(Boolean)
        .slice(-options.limit)
        .map((line) => JSON.parse(line));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    console.log(JSON.stringify(records, null, 2));
  } else if (command === "start") await startWatch(root, options);
  else if (command === "watch") await runWatch(root, options);
  else if (command === "stop") await stopWatch(root);
  else if (command === "repair-locks") await repairLocks(root, options);
  else if (command === "help" || command === "--help")
    console.log(
      "node observe.mjs status|scan|history|notifications|start|watch|stop|repair-locks [--root PATH] [--interval 180] [--stale 900] [--json] [--limit 20] [--native]\nNative session reading is opt-in (--native). status is read-only; scan writes observations only; start launches a hidden local collector.",
    );
  else throw Error("Unknown command " + command);
}
if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}

export async function repairLocks(root, { confirmed = false } = {}) {
  if (!confirmed)
    throw Error("Confirm all observers are stopped with --confirm-stopped");
  const dir = path.join(path.resolve(root), "observability");
  const actualRoot = await fs.realpath(root),
    actualDir = await fs.realpath(dir);
  const relative = path.relative(actualRoot, actualDir);
  if (
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  )
    throw Error("Observation directory outside workspace");
  const watcher = await readOptional(path.join(dir, "watcher.json"));
  if (watcher?.status === "running" && pidAlive(watcher.pid))
    throw Error("Collector still running; stop first");
  const names = ["collector.lock", "watch.lock", "start.lock"];
  for (const name of names) {
    let lock, owner;
    try {
      lock = await readOptional(path.join(dir, name));
    } catch {
      lock = {};
    }
    try {
      owner = await readOptional(
        path.join(dir, name + ".reclaim", "owner.json"),
      );
    } catch {
      owner = {};
    }
    if (pidAlive(lock?.pid) || pidAlive(owner?.pid))
      throw Error("Lock owner still running; stop first");
  }
  for (const name of names) {
    const guard = path.join(dir, name + ".reclaim");
    await fs.unlink(path.join(guard, "owner.json")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    await fs.rmdir(guard).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    await fs.unlink(path.join(dir, name)).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
  console.log(
    "Removed abandoned observer locks after explicit stopped confirmation.",
  );
}
