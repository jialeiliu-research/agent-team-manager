import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { classifyEvents, readNativeSessions } from "./codex-sessions.mjs";
const NOW = "2026-12-16T10:00:00.000Z";
test("actual task start and tool event produce a recorded active state", () => {
  const r = classifyEvents(
    [
      { timestamp: NOW, type: "event_msg", payload: { type: "task_started" } },
      {
        timestamp: NOW,
        type: "response_item",
        payload: { type: "function_call", name: "functions.exec" },
      },
    ],
    { now: NOW },
  );
  assert.equal(r.status, "active_recorded");
  assert.equal(r.lastTool, "functions.exec");
});
test("task completion means idle turn, not completed project", () => {
  const r = classifyEvents(
    [{ timestamp: NOW, type: "event_msg", payload: { type: "task_complete" } }],
    { now: NOW },
  );
  assert.equal(r.status, "idle_recorded");
  assert.notEqual(r.status, "completed");
});
test("old active events are unknown, not assumed still running", () => {
  const r = classifyEvents(
    [
      {
        timestamp: "2026-12-16T09:00:00.000Z",
        type: "event_msg",
        payload: { type: "task_started" },
      },
    ],
    { now: NOW },
  );
  assert.equal(r.status, "unknown");
  assert.equal(r.lastRecordedState, "active_recorded");
});
test("future or invalid observation times cannot establish current activity", () => {
  for (const [timestamp, now] of [
    ["2026-12-16T11:00:00Z", NOW],
    [NOW, "invalid"],
  ]) {
    const r = classifyEvents(
      [{ timestamp, type: "event_msg", payload: { type: "task_started" } }],
      { now },
    );
    assert.equal(r.status, "unknown");
    assert.equal(r.lastRecordedState, "active_recorded");
    assert.equal(r.stale, true);
  }
});
test("encrypted reasoning and tool arguments are never exposed", () => {
  const r = classifyEvents(
    [
      {
        timestamp: NOW,
        type: "response_item",
        payload: { type: "reasoning", encrypted_content: "secret reasoning" },
      },
      {
        timestamp: NOW,
        type: "response_item",
        payload: {
          type: "function_call",
          name: "tool",
          arguments: "password" + "=secret",
        },
      },
    ],
    { now: NOW },
  );
  assert.ok(!JSON.stringify(r).includes("password"));
  assert.ok(!JSON.stringify(r).includes("secret reasoning"));
});
test("latest usage model is separated from configured model", () => {
  const r = classifyEvents(
    [
      {
        timestamp: NOW,
        type: "token_usage_record",
        payload: { model: "actual-model" },
      },
    ],
    { now: NOW },
  );
  assert.equal(r.observedModel, "actual-model");
});
test("reads real SQLite and log without needing a task registry", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "manager-native-test-"));
  await fs.mkdir(path.join(home, "sessions"));
  const file = path.join(home, "sessions/session.jsonl");
  await fs.writeFile(
    file,
    JSON.stringify({
      timestamp: NOW,
      type: "event_msg",
      payload: { type: "task_started" },
    }) + "\n",
  );
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  db.exec(
    "CREATE TABLE threads(id TEXT,title TEXT,name TEXT,cwd TEXT,rollout_path TEXT,model TEXT,updated_at INTEGER,agent_role TEXT,agent_nickname TEXT,agent_path TEXT,archived INTEGER)",
  );
  db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
    "real-id",
    "Real task",
    null,
    home,
    file,
    "configured",
    Math.floor(Date.parse(NOW) / 1000),
    null,
    null,
    "/root/worker",
    0,
  );
  db.close();
  const before = await fs.readFile(path.join(home, "state_5.sqlite"));
  const result = await readNativeSessions({ codexHome: home, now: NOW });
  assert.equal(result.sessions[0].id, "real-id");
  assert.equal(result.sessions[0].status, "active_recorded");
  assert.deepEqual(
    await fs.readFile(path.join(home, "state_5.sqlite")),
    before,
  );
});

test("final_answer phase and task completion expose recent output without claiming project completion", () => {
  const r = classifyEvents(
    [
      {
        timestamp: NOW,
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          phase: "final_answer",
          content: [{ type: "output_text", text: "Delivered verified patch" }],
        },
      },
      {
        timestamp: NOW,
        type: "event_msg",
        payload: {
          type: "task_complete",
          last_agent_message: "Delivered verified patch",
        },
      },
    ],
    { now: NOW },
  );
  assert.equal(r.recentOutput, "Delivered verified patch");
  assert.equal(r.status, "idle_recorded");
});

test("fallback model follows the latest turn context while actual usage remains distinct", () => {
  const contexts = [
    { timestamp: NOW, type: "turn_context", payload: { model: "old-model" } },
    { timestamp: NOW, type: "turn_context", payload: { model: "new-model" } },
  ];
  assert.equal(
    classifyEvents(contexts, { now: NOW }).observedModel,
    "new-model",
  );
  assert.equal(
    classifyEvents(
      [
        ...contexts,
        {
          timestamp: NOW,
          type: "token_usage_record",
          payload: { model: "usage-model" },
        },
      ],
      { now: NOW },
    ).observedModel,
    "usage-model",
  );
});
