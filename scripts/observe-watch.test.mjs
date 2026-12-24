import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runWatch, repairLocks } from "./observe.mjs";
const exec = promisify(execFile);
const CLI = new URL("./observe.mjs", import.meta.url);
async function root() {
  const r = await fs.mkdtemp(path.join(os.tmpdir(), "manager-watch-test-"));
  await fs.writeFile(
    path.join(r, "tasks.json"),
    JSON.stringify({ tasks: [], workers: [], decisions: [] }),
  );
  return r;
}
test("watch repeats collection and cleans up its own lock", async () => {
  const r = await root();
  await runWatch(r, {
    intervalSeconds: 0.15,
    maxScans: 3,
    quiet: true,
    includeNative: false,
  });
  const w = JSON.parse(
    await fs.readFile(path.join(r, "observability/watcher.json"), "utf8"),
  );
  assert.equal(w.scanCount, 3);
  assert.equal(w.status, "stopped");
  await assert.rejects(
    () => fs.access(path.join(r, "observability/watch.lock")),
    (e) => e.code === "ENOENT",
  );
});
test("malformed stop requests do not terminate collection", async () => {
  const r = await root();
  await fs.mkdir(path.join(r, "observability"));
  await fs.writeFile(
    path.join(r, "observability/stop-request.json"),
    '{"token":',
  );
  const w = await runWatch(r, {
    intervalSeconds: 0.1,
    maxScans: 2,
    quiet: true,
  });
  assert.equal(w.scanCount, 2);
  assert.equal(w.status, "stopped");
  assert.equal(w.lastScanStatus, "ok");
});
test("hidden start is single-instance and stop is token-scoped request", async () => {
  const r = await root();
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(CLI);
  try {
    await exec(
      process.execPath,
      [script, "start", "--root", r, "--interval", ".2", "--no-native"],
      { timeout: 10000, windowsHide: true },
    );
    const before = JSON.parse(
      await fs.readFile(path.join(r, "observability/watcher.json"), "utf8"),
    );
    assert.equal(before.status, "running");
    await exec(
      process.execPath,
      [script, "start", "--root", r, "--interval", ".2"],
      { timeout: 10000, windowsHide: true },
    );
    const again = JSON.parse(
      await fs.readFile(path.join(r, "observability/watcher.json"), "utf8"),
    );
    assert.equal(again.pid, before.pid);
    await fs.writeFile(
      path.join(r, "observability/stop-request.json"),
      JSON.stringify({ token: "unrelated" }),
    );
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(
      JSON.parse(
        await fs.readFile(path.join(r, "observability/watcher.json"), "utf8"),
      ).status,
      "running",
    );
    await exec(process.execPath, [script, "stop", "--root", r], {
      timeout: 10000,
      windowsHide: true,
    });
    for (let n = 0; n < 30; n++) {
      const w = JSON.parse(
        await fs.readFile(path.join(r, "observability/watcher.json"), "utf8"),
      );
      if (w.status === "stopped") return;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail("Stop request not honored");
  } finally {
    await exec(process.execPath, [script, "stop", "--root", r], {
      timeout: 10000,
      windowsHide: true,
    }).catch(() => {});
  }
});

test("abandoned reclamation directories have explicit stopped-only recovery", async () => {
  const r = await root(),
    dir = path.join(r, "observability");
  await fs.mkdir(path.join(dir, "collector.lock.reclaim"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "collector.lock"),
    JSON.stringify({ pid: 2147483647, token: "dead" }),
  );
  await assert.rejects(() => repairLocks(r), /Confirm/);
  await repairLocks(r, { confirmed: true });
  await assert.rejects(
    () => fs.access(path.join(dir, "collector.lock.reclaim")),
    (e) => e.code === "ENOENT",
  );
});
test("recovery refuses a live reclamation owner", async () => {
  const r = await root(),
    dir = path.join(r, "observability/collector.lock.reclaim");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, "owner.json"),
    JSON.stringify({ pid: process.pid }),
  );
  await assert.rejects(
    () => repairLocks(r, { confirmed: true }),
    /still running/,
  );
  assert.ok(await fs.stat(dir));
});
