import * as fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { ROOT, auditPublic } from "./audit-public.mjs";
import { verifyProvenance } from "./provenance.mjs";
const exec = promisify(execFile);
const files = await auditPublic();
await verifyProvenance();
const { stdout } = await exec("git", ["ls-files"], { cwd: ROOT });
const tracked = stdout.trim().split("\n").filter(Boolean).sort();
if (JSON.stringify(tracked) !== JSON.stringify(files))
  throw Error("Tracked files must exactly match the public allowlist.");
await exec("git", ["diff", "HEAD", "--exit-code"], { cwd: ROOT });
const { stdout: revision } = await exec(
  "git",
  ["rev-parse", "--short", "HEAD"],
  { cwd: ROOT },
);
const dir = path.join(ROOT, "dist");
await fs.mkdir(dir, { recursive: true });
const file = path.join(dir, "agent-team-manager-" + revision.trim() + ".zip");
await exec(
  "git",
  [
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.eol=lf",
    "archive",
    "--format=zip",
    "--prefix=agent-team-manager/",
    "--output=" + file,
    "HEAD",
  ],
  { cwd: ROOT },
);
const digest = createHash("sha256")
  .update(await fs.readFile(file))
  .digest("hex");
await fs.writeFile(
  file + ".sha256",
  digest + "  " + path.basename(file) + "\n",
);
console.log(
  JSON.stringify({ file, sha256: digest, sourceFiles: files.length }, null, 2),
);
