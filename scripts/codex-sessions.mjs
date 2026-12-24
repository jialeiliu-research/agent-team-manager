import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const READER = fileURLToPath(
  new URL("./codex-state-reader.mjs", import.meta.url),
);
function safeText(value) {
  return String(value || "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/(Bearer\s+)\S+/gi, "$1[redacted]")
    .replace(/((?:password|api[_-]?key|token)\s*[:=]\s*)\S+/gi, "$1[redacted]")
    .slice(0, 260);
}
export function classifyEvents(
  records,
  { now = new Date().toISOString(), staleSeconds = 900 } = {},
) {
  let state = "unknown",
    updated = null,
    startedAt = null,
    currentAction = "",
    recentOutput = "",
    observedModel = null,
    contextModel = null,
    lastTool = null;
  for (const record of records) {
    if (Number.isFinite(Date.parse(record.timestamp)))
      updated = record.timestamp;
    const p = record.payload || {};
    if (record.type === "token_usage_record" && p.model)
      observedModel = p.model;
    if (record.type === "turn_context" && p.model) contextModel = p.model;
    if (record.type === "event_msg") {
      if (p.type === "task_started") {
        state = "active_recorded";
        startedAt = record.timestamp;
      }
      if (["task_complete", "task_completed"].includes(p.type)) {
        state = "idle_recorded";
        if (typeof p.last_agent_message === "string")
          recentOutput = safeText(p.last_agent_message);
      }
      if (["turn_aborted", "task_aborted"].includes(p.type))
        state = "interrupted_recorded";
      if (["request_user_input", "request_approval"].includes(p.type))
        state = "waiting_recorded";
      const item = p.item;
      if (
        item &&
        ["AgentMessage", "agentMessage"].includes(item.type) &&
        item.text
      ) {
        currentAction = safeText(item.text);
        recentOutput = safeText(item.text);
      }
    }
    if (
      record.type === "response_item" &&
      p.type === "message" &&
      p.role === "assistant"
    ) {
      const text = (p.content || [])
        .filter((c) => ["output_text", "text"].includes(c.type))
        .map((c) => c.text || "")
        .join(" ");
      if (text) {
        if (p.phase === "commentary") currentAction = safeText(text);
        if (["final", "final_answer"].includes(p.phase))
          recentOutput = safeText(text);
      }
    }
    if (
      record.type === "response_item" &&
      ["function_call", "custom_tool_call"].includes(p.type)
    )
      lastTool = safeText(p.name);
  }
  const age = Date.parse(now) - Date.parse(updated);
  const stale =
    !Number.isFinite(age) || age > staleSeconds * 1000 || age < -300000;
  return {
    status: stale ? "unknown" : state,
    lastRecordedState: state,
    stale,
    lastUpdatedAt: updated,
    startedAt,
    currentAction:
      state === "idle_recorded"
        ? "本轮已结束；最近产出见下"
        : currentAction ||
          (lastTool
            ? "工具活动：" + lastTool
            : state === "idle_recorded"
              ? "本轮已结束，等待后续任务"
              : "没有可解释的近期动作"),
    recentOutput,
    observedModel: observedModel || contextModel,
    lastTool,
    source: "codex_local_events",
    nextAction:
      state === "idle_recorded"
        ? "等待后续指令"
        : state === "waiting_recorded"
          ? "等待用户输入或批准"
          : "日志未明确说明",
  };
}
async function readTail(home, file) {
  const base = await fs.realpath(path.join(home, "sessions")),
    actual = await fs.realpath(file);
  const relative = path.relative(base, actual);
  if (
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  )
    throw Error("Session log outside Codex sessions directory");
  const handle = await fs.open(actual, "r");
  try {
    const stat = await handle.stat(),
      length = Math.min(stat.size, 1048576),
      buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, stat.size - length);
    return buffer
      .toString("utf8")
      .split("\n")
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } finally {
    await handle.close();
  }
}
export async function readNativeSessions({
  codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
  limit = 20,
  now = new Date().toISOString(),
  staleSeconds = 900,
} = {}) {
  try {
    const { stdout } = await exec(
      process.execPath,
      [
        "--disable-warning=ExperimentalWarning",
        READER,
        codexHome,
        String(limit),
      ],
      { windowsHide: true, timeout: 10000, maxBuffer: 2097152 },
    );
    const data = JSON.parse(stdout);
    const errors = [],
      sessions = [];
    for (const record of data.sessions) {
      let state;
      try {
        state = classifyEvents(await readTail(codexHome, record.rollout_path), {
          now,
          staleSeconds,
        });
      } catch (e) {
        state = {
          status: "unknown",
          lastRecordedState: "unknown",
          lastUpdatedAt: new Date(record.updated_at * 1000).toISOString(),
          currentAction: "日志读取失败",
          nextAction: "检查读取错误",
          source: "codex_local_metadata",
        };
        errors.push({ sessionId: record.id, message: e.message });
      }
      sessions.push({
        id: record.id,
        title: safeText(
          record.name || record.title || record.agent_path || record.id,
        ),
        role: record.agent_role || record.agent_path || "Session",
        cwd: record.cwd,
        configuredModel: record.model || null,
        ...state,
      });
    }
    return {
      status: errors.length ? "partial" : "ok",
      observedAt: now,
      totalKnownNonArchived: data.total,
      limit,
      source: "codex_local_sqlite_and_events",
      sessions,
      errors,
    };
  } catch (e) {
    return {
      status: "unknown",
      observedAt: now,
      source: "codex_local_sqlite_and_events",
      sessions: [],
      errors: [{ message: e.message }],
      limit,
    };
  }
}
