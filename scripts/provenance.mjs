import * as fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ROOT, auditPublic } from "./audit-public.mjs";
const DOCUMENT = "docs/SOURCE-PROVENANCE.json";
async function current(root) {
  const document = JSON.parse(
    await fs.readFile(path.join(root, DOCUMENT), "utf8"),
  );
  if (
    document.schemaVersion !== 2 ||
    !Array.isArray(document.originalObserverExtraction?.files)
  ) {
    throw Error(
      "Expected an existing schema-v2 provenance document; source origin must be reviewed first.",
    );
  }
  const extracted = new Set(
    document.originalObserverExtraction.files.map((f) => f.file),
  );
  const files = [];
  for (const file of await auditPublic(root)) {
    if (file === DOCUMENT) continue;
    const content = (await fs.readFile(path.join(root, file), "utf8")).replace(
      /\r\n/g,
      "\n",
    );
    files.push({
      file,
      sha256: createHash("sha256").update(content, "utf8").digest("hex"),
      origin: extracted.has(file)
        ? "generic_observer_extraction_then_project_changes"
        : "project_implementation_or_documentation",
    });
  }
  return { document, files };
}
export async function updateProvenance(root = ROOT) {
  const { document, files } = await current(root);
  document.preparedOn = new Date().toISOString().slice(0, 10);
  document.currentSourceInventory = {
    description:
      "Current SHA-256 hashes of allowlisted UTF-8 source files with CRLF normalized to LF, matching Git archive content. This document excludes itself to avoid circular hashing.",
    files,
  };
  await fs.writeFile(
    path.join(root, DOCUMENT),
    JSON.stringify(document, null, 2) + "\n",
  );
  return files.length;
}
export async function verifyProvenance(root = ROOT) {
  const { document, files } = await current(root);
  if (
    JSON.stringify(document.currentSourceInventory?.files) !==
    JSON.stringify(files)
  ) {
    throw Error(
      "Source inventory is stale. Run npm run provenance, review the result, and commit before packaging.",
    );
  }
  return files.length;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 1 && args[0] === "--check"))
    throw Error("Usage: node scripts/provenance.mjs [--check]");
  const count =
    args[0] === "--check" ? await verifyProvenance() : await updateProvenance();
  console.log(
    (args[0] === "--check" ? "Verified" : "Updated") +
      " source inventory: " +
      count +
      " files; no ownership determination.",
  );
}
