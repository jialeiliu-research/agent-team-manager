import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { auditPublic } from "./audit-public.mjs";
test("audit allows the reviewed CI workflow but rejects other workflow files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-audit-"));
  try {
    const dir = path.join(root, ".github/workflows");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "ci.yml"),
      "permissions: { contents: read }",
    );
    assert.deepEqual(await auditPublic(root), [".github/workflows/ci.yml"]);
    await fs.writeFile(path.join(dir, "unreviewed.yml"), "jobs: {}");
    await assert.rejects(() => auditPublic(root), /Unexpected workflow source/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("public audit excludes runtime logs and rejects unknown root files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-audit-"));
  try {
    await fs.mkdir(path.join(root, ".runtime"));
    await fs.writeFile(
      path.join(root, ".runtime", "private.log"),
      "local runtime",
    );
    await fs.writeFile(path.join(root, "README.md"), "Generic observer");
    assert.deepEqual(await auditPublic(root), ["README.md"]);
    await fs.writeFile(path.join(root, "unexpected.log"), "private");
    await assert.rejects(() => auditPublic(root), /Unexpected root entry/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("public audit rejects private key material", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-audit-"));
  try {
    await fs.writeFile(path.join(root, "README.md"), "BEGIN " + "PRIVATE KEY");
    await assert.rejects(() => auditPublic(root), /Private\/internal marker/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
