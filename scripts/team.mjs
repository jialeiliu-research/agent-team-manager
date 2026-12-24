#!/usr/bin/env node
import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  initWorkspace,
  addTask,
  registerWorker,
  assignTask,
  writeHandoff,
  acceptStage,
  completeTask,
  inspectRegistry,
} from "./team-core.mjs";
const DEFAULT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.runtime/team",
);
export async function main(args) {
  const command = args[0] || "status";
  let root = DEFAULT_ROOT,
    input = null;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--root" && args[i + 1]) root = path.resolve(args[++i]);
    else if (args[i] === "--input" && args[i + 1])
      input = JSON.parse(await fs.readFile(args[++i], "utf8"));
    else throw Error("Unknown or missing argument " + args[i]);
  }
  if (["help", "--help"].includes(command)) {
    console.log(
      "team.mjs init|add|worker|assign|handoff|accept|complete|status|check --root PATH [--input JSONFILE]\nScripts record and validate state; host tools execute agents.",
    );
    return;
  }
  const operations = {
    init: initWorkspace,
    add: addTask,
    worker: registerWorker,
    assign: assignTask,
    handoff: writeHandoff,
    accept: acceptStage,
    complete: completeTask,
    status: inspectRegistry,
    check: inspectRegistry,
  };
  if (!operations[command]) throw Error("Unknown team command");
  if (!["init", "status", "check"].includes(command) && !input)
    throw Error("This command requires --input JSONFILE");
  const result = await operations[command](root, input);
  console.log(JSON.stringify(result, null, 2));
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
