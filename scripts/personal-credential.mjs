import { spawn } from "node:child_process";
import {
  loadPersonalPolicy,
  personalEnvironment,
  fetchPersonalAccount,
  validateAccount,
  validateRemote,
} from "./personal-guard.mjs";
try {
  if (process.argv[2] !== "get") process.exit(0);
  const policy = await loadPersonalPolicy();
  let raw = "";
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 65536) throw Error("Credential request too large.");
  }
  const fields = Object.fromEntries(
    raw
      .trim()
      .split("\n")
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );
  if (
    fields.protocol !== "https" ||
    fields.host !== "github.com" ||
    !fields.path ||
    (fields.username && fields.username !== policy.owner)
  )
    throw Error("Personal credentials cannot be used for this destination.");
  validateRemote("https://github.com/" + fields.path, policy);
  validateAccount(await fetchPersonalAccount(policy), policy);
  const code = await new Promise((resolve, reject) => {
    const child = spawn("gh", ["auth", "git-credential", "get"], {
      windowsHide: true,
      env: personalEnvironment(policy),
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdout.pipe(process.stdout);
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", resolve);
    child.stdin.end(raw);
  });
  if (code !== 0) throw Error("Personal credential lookup failed.");
} catch {
  console.error("Personal credential guard refused authentication.");
  process.exitCode = 1;
}
