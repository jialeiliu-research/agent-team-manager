import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { updateProvenance, verifyProvenance } from "./provenance.mjs";
test("source inventory normalizes line endings, excludes itself and preserves reviewed origin notes", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "manager-provenance-"));
  try {
    await fs.mkdir(path.join(root, "docs"));
    const file = path.join(root, "docs/SOURCE-PROVENANCE.json");
    const history = [
      { file: "README.md", sourceSha256: "historical-extraction-hash" },
    ];
    await fs.writeFile(
      file,
      JSON.stringify({
        schemaVersion: 2,
        originalObserverExtraction: { files: history },
        sourceAndLicenseNotes: ["Reviewed notes are preserved."],
      }),
    );
    await fs.writeFile(
      path.join(root, "README.md"),
      "# Example\r\nSynthetic source.\r\n",
    );
    await fs.mkdir(path.join(root, ".runtime"));
    await fs.writeFile(
      path.join(root, ".runtime/private.txt"),
      "Not publication content",
    );
    assert.equal(await updateProvenance(root), 1);
    const doc = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(doc.originalObserverExtraction.files, history);
    assert.deepEqual(doc.sourceAndLicenseNotes, [
      "Reviewed notes are preserved.",
    ]);
    assert.equal(
      doc.currentSourceInventory.files[0].origin,
      "generic_observer_extraction_then_project_changes",
    );
    await fs.writeFile(
      path.join(root, "README.md"),
      "# Example\nSynthetic source.\n",
    );
    assert.equal(await verifyProvenance(root), 1);
    await fs.writeFile(path.join(root, "README.md"), "# Changed source\n");
    await assert.rejects(() => verifyProvenance(root), /inventory is stale/);
    await updateProvenance(root);
    assert.equal(await verifyProvenance(root), 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("inventory update refuses missing source review metadata", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "manager-provenance-"));
  try {
    await fs.mkdir(path.join(root, "docs"));
    await fs.writeFile(
      path.join(root, "docs/SOURCE-PROVENANCE.json"),
      JSON.stringify({ schemaVersion: 2 }),
    );
    await assert.rejects(
      () => updateProvenance(root),
      /origin must be reviewed/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
