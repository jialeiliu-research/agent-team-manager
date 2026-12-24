import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const ROOT_FILES = new Set([
  "README.md",
  "README.zh-CN.md",
  "LICENSE",
  "AGENTS.md",
  "package.json",
  ".gitignore",
]);
const DIRS = new Set([
  "scripts",
  "docs",
  "examples",
  "skills",
  "site",
  ".github",
]);
const FORBIDDEN = [
  /\bI[0-9]{6,}\b/i,
  /C:[/\\](?:code|Users)[/\\]/i,
  /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /sk-[A-Za-z0-9]{24,}/,
];
export async function collectPublicFiles(root = ROOT) {
  const files = [];
  async function walk(dir) {
    for (const e of await fs.readdir(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isSymbolicLink()) throw Error("Symlink excluded: " + rel);
      if (e.isDirectory()) await walk(rel);
      else {
        if (rel.startsWith(".github/")) {
          if (rel !== ".github/workflows/ci.yml")
            throw Error("Unexpected workflow source: " + rel);
          files.push(rel);
          continue;
        }
        if (!/\.(?:mjs|js|md|json|html|svg)$/.test(e.name))
          throw Error("Unexpected public extension: " + rel);
        files.push(rel);
      }
    }
  }
  for (const e of await fs.readdir(root, { withFileTypes: true })) {
    if (ROOT_FILES.has(e.name)) {
      if (!e.isFile()) throw Error("Expected file: " + e.name);
      files.push(e.name);
    } else if (DIRS.has(e.name)) {
      if (!e.isDirectory()) throw Error("Expected directory: " + e.name);
      await walk(e.name);
    } else if (![".git", ".runtime", "dist", "node_modules"].includes(e.name))
      throw Error("Unexpected root entry: " + e.name);
  }
  return files.sort();
}
export async function auditPublic(root = ROOT) {
  const files = await collectPublicFiles(root);
  for (const file of files) {
    const text = await fs.readFile(path.join(root, file), "utf8");
    for (const pattern of FORBIDDEN)
      if (pattern.test(text))
        throw Error(
          "Private/internal marker in " + file + " (" + pattern.source + ")",
        );
  }
  return files;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const files = await auditPublic();
  console.log(
    "PASS: " +
      files.length +
      " allowlisted public source files; runtime and private artifacts excluded.",
  );
}
