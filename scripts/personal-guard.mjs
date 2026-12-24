import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
export function personalEnvironment(policy) {
  const env = {
    ...process.env,
    GH_CONFIG_DIR:
      policy.ghConfigDir || path.join(os.homedir(), ".config", "gh-personal"),
    GH_HOST: "github.com",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
  };
  for (const key of [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
  ])
    delete env[key];
  return env;
}
export function validateRemote(value, policy) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("Blocked: destination must be a personal HTTPS GitHub URL.");
  }
  const parts = url.pathname
    .replace(/\.git$/, "")
    .split("/")
    .filter(Boolean);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    parts.length !== 2 ||
    parts[0] !== policy.owner ||
    !parts.every((x) => /^[a-zA-Z0-9_.-]+$/.test(x))
  )
    throw Error(
      "Blocked: destination is outside the approved personal account.",
    );
  return url;
}
export function validateAccount(account, policy) {
  if (account?.login !== policy.owner || account?.id !== policy.accountId)
    throw Error(
      "Blocked: authenticated GitHub account does not match the personal policy.",
    );
}
export function validateIdentity(name, email, policy) {
  if (name !== policy.name || email !== policy.email)
    throw Error(
      "Blocked: author/committer must use the configured personal identity and privacy email.",
    );
}
export function scanFile(name, buffer, policy = {}) {
  const findings = [];
  const add = (rule) => findings.push({ file: name, rule });
  const normalized = name.replaceAll("\\", "/");
  if (
    /[\x00-\x1f\x7f]/.test(name) ||
    normalized.split("/").some((x) => ["..", "."].includes(x))
  )
    add("unsafe-path");
  if (
    /(^|\/)(\.env[^/]*|\.runtime|\.claude|\.codex|\.ssh|\.aws|node_modules|observability|handoffs|artifacts|coverage|dist|releases|test-results|test-reports|test-output|brainstorming|brainstorm|plans|specs)(\/|$)/i.test(
      normalized,
    ) ||
    /(^|\/)(credentials?|secrets?)([^/]*\.(json|ya?ml|toml|txt))?$/i.test(
      normalized,
    ) ||
    /^docs\/(VALIDATION|RELEASE-PREPARATION)\.md$/i.test(normalized) ||
    /brainstorm/i.test(path.basename(normalized)) ||
    /\.(?:pem|key|p12|pfx|keystore|sqlite\d*|db|log|zip|gz|tar|7z|war|jar)$/i.test(
      normalized,
    )
  )
    add("private-or-intermediate-file");
  const text = buffer.toString("utf8");
  const privateCandidates = [text];
  const joinedStrings =
    /\[\s*("(?:\\.|[^"\\])*")\s*,\s*("(?:\\.|[^"\\])*")\s*\]\s*\.join\s*\(\s*(?:""|'')\s*\)/g;
  for (const match of text.matchAll(joinedStrings)) {
    try {
      privateCandidates.push(
        JSON.parse("[" + match[1] + "," + match[2] + "]").join(""),
      );
    } catch {}
  }
  for (const marker of policy.forbiddenText || []) {
    if (
      typeof marker === "string" &&
      marker &&
      privateCandidates.some((candidate) =>
        candidate.toLowerCase().includes(marker.toLowerCase()),
      )
    )
      add("private-policy-marker");
  }
  if (buffer.includes(0) || !Buffer.from(text, "utf8").equals(buffer)) {
    add("binary-requires-explicit-review");
    return findings;
  }
  if (/\.svg$/i.test(name)) {
    const active =
      /<\s*(?:script|foreignObject|iframe|object|embed|image|use|animate|set|a)\b|<!DOCTYPE|<!ENTITY|\son[a-z]+\s*=|\b(?:href|src)\s*=|@import/i.test(
        text,
      );
    const external = [...text.matchAll(/url\(\s*["']?([^"')\s]+)/gi)].some(
      (m) => !m[1].startsWith("#"),
    );
    if (active || external) add("active-or-external-svg");
  }
  const rules = [
    [
      "private-key",
      /-----BEGIN (?:RSA |OPENSSH |EC |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/,
    ],
    [
      "github-token",
      /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/,
    ],
    ["cloud-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
    [
      "api-token",
      /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{15,})\b/,
    ],
    ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/],
    [
      "unquoted-secret",
      /\b(?:api[_-]?key|client[_-]?secret|password|access[_-]?token|refresh[_-]?token|secret[_-]?access[_-]?key)\b\s*[\"']?\s*[:=]\s*([A-Za-z0-9_+\/=.-]{16,})(?:\s|$)/i,
    ],
    ["lfs-pointer", /^version https:\/\/git-lfs\.github\.com\/spec\//m],
    ["credential-url", /https?:\/\/[^\s/@]+:[^\s/@]+@/i],
    [
      "internal-link",
      /https?:\/\/(?:localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+)(?:[/:?#]|$)/i,
    ],
    [
      "assigned-secret",
      /\b(?:api[_-]?key|client[_-]?secret|password|access[_-]?token|refresh[_-]?token|private[_-]?key)\b\s*["']?\s*[:=]\s*["']([A-Za-z0-9_+\/=.-]{12,})["']/i,
    ],
  ];
  for (const [rule, pattern] of rules) if (pattern.test(text)) add(rule);
  const assignments =
    /\b(?:api[_-]?key|client[_-]?secret|password|access[_-]?token|refresh[_-]?token|secret[_-]?access[_-]?key|auth[_-]?token)\b\s*["']?\s*[:=]\s*(?:"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)')/gi;
  for (const match of text.matchAll(assignments)) {
    const value = match[1] ?? match[2];
    if (value && !/^\[redacted\]$|^<[^>]+>$|^\$\{[^}]+\}$/i.test(value))
      add("quoted-secret-assignment");
  }
  return findings;
}
async function git(repo, args, buffer = false) {
  try {
    const { stdout } = await exec(
      "git",
      ["--no-replace-objects", "-C", repo, ...args],
      {
        windowsHide: true,
        timeout: 30000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: buffer ? "buffer" : "utf8",
      },
    );
    return stdout;
  } catch {
    throw Error("Blocked: unable to inspect Git state.");
  }
}
function rejectFindings(findings) {
  if (findings.length)
    throw Error(
      "Blocked content: " +
        findings
          .map((x) => x.file + " [" + x.rule + "]")
          .slice(0, 20)
          .join("; "),
    );
}
async function scanEntries(repo, entries, policy, cache = new Map()) {
  const findings = [];
  for (const { mode, sha, name } of entries) {
    if (!["100644", "100755"].includes(mode)) {
      findings.push({ file: name, rule: "symlink-or-submodule" });
      continue;
    }
    let blob = cache.get(sha);
    if (!blob) {
      const size = Number((await git(repo, ["cat-file", "-s", sha])).trim());
      if (!Number.isInteger(size) || size > (policy.maxBlobBytes || 2097152)) {
        findings.push({ file: name, rule: "oversized-unreviewed-blob" });
        continue;
      }
      blob = await git(repo, ["cat-file", "blob", sha], true);
      cache.set(sha, blob);
    }
    findings.push(...scanFile(name, blob, policy));
  }
  rejectFindings(findings);
}
async function assertCompleteHistory(repo) {
  if (
    (await git(repo, ["rev-parse", "--is-shallow-repository"])).trim() !==
    "false"
  )
    throw Error("Blocked: shallow history cannot be fully reviewed.");
  if (
    (
      await git(repo, ["for-each-ref", "--format=%(refname)", "refs/replace"])
    ).trim()
  )
    throw Error("Blocked: replacement refs can hide publication history.");
  const graft = (
    await git(repo, ["rev-parse", "--git-path", "info/grafts"])
  ).trim();
  try {
    await fs.access(path.resolve(repo, graft));
    throw Error("Blocked: grafted history cannot be reviewed.");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
function publicFiles(url, policy) {
  const name = url.pathname
    .replace(/\.git$/, "")
    .split("/")
    .filter(Boolean)[1];
  const files = policy.repositories?.[name]?.files;
  if (!Array.isArray(files) || !files.length)
    throw Error("Blocked: repository has no reviewed public file list.");
  return new Set(files);
}
function requirePublicFiles(list, allowed) {
  for (const entry of list)
    if (!allowed.has(entry.name))
      throw Error(
        "Blocked: file is not approved for publication: " + entry.name,
      );
}
function entries(raw) {
  return raw
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const tab = record.indexOf("\t");
      if (tab < 0) throw Error("Blocked: malformed Git entry.");
      const fields = record.slice(0, tab).split(/\s+/);
      return {
        mode: fields[0],
        sha:
          fields.length === 3 && fields[1] === "blob" ? fields[2] : fields[1],
        name: record.slice(tab + 1),
      };
    });
}
async function checkConfiguredIdentity(repo, policy) {
  const name = (await git(repo, ["config", "user.name"])).trim();
  const email = (await git(repo, ["config", "user.email"])).trim();
  validateIdentity(name, email, policy);
  const signing = await git(repo, ["config", "--get", "commit.gpgsign"]).catch(
    () => "",
  );
  if (signing.trim() === "true")
    throw Error(
      "Blocked: inherited signing configuration requires an independent personal key review.",
    );
  const { stdout } = await exec(
    "git",
    ["-C", repo, "config", "--get-regexp", "^http\\..*extraheader$"],
    { windowsHide: true },
  ).catch((e) => {
    if (e.code === 1) return { stdout: "" };
    throw Error("Blocked: HTTP authentication settings unreadable.");
  });
  if (stdout.trim())
    throw Error(
      "Blocked: explicit HTTP authentication headers are not allowed.",
    );
}
export async function fetchPersonalAccount(policy) {
  try {
    const { stdout } = await exec(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "user",
        "--jq",
        "{login: .login, id: .id}",
      ],
      {
        env: personalEnvironment(policy),
        windowsHide: true,
        timeout: 20000,
        maxBuffer: 65536,
      },
    );
    return JSON.parse(stdout);
  } catch {
    throw Error(
      "Blocked: personal account verification failed. Login is required in the isolated personal configuration.",
    );
  }
}
export async function checkCommit(repo, policy) {
  await checkConfiguredIdentity(repo, policy);
  const ident = (await git(repo, ["var", "GIT_AUTHOR_IDENT"])).trim();
  const match = ident.match(/^(.*?) <([^>]+)>/);
  if (!match) throw Error("Blocked: author identity is unavailable.");
  validateIdentity(match[1], match[2], policy);
  const committer = (await git(repo, ["var", "GIT_COMMITTER_IDENT"]))
    .trim()
    .match(/^(.*?) <([^>]+)>/);
  if (!committer) throw Error("Blocked: committer identity unavailable.");
  validateIdentity(committer[1], committer[2], policy);
  const raw = await git(repo, ["ls-files", "--stage", "-z"]);
  const staged = entries(raw);
  const remote = (await git(repo, ["remote", "get-url", "origin"])).trim();
  requirePublicFiles(
    staged,
    publicFiles(validateRemote(remote, policy), policy),
  );
  await scanEntries(repo, staged, policy);
  return { files: staged.length };
}
export async function checkPush(
  repo,
  { policy, remoteUrl, updates, fetchAccount = fetchPersonalAccount },
) {
  const approved = publicFiles(validateRemote(remoteUrl, policy), policy);
  await assertCompleteHistory(repo);
  await checkConfiguredIdentity(repo, policy);
  validateAccount(await fetchAccount(policy), policy);
  if (!Array.isArray(updates) || !updates.length)
    throw Error("Blocked: no push refs provided.");
  const tips = [];
  for (const u of updates) {
    if (
      !/^[a-f0-9]{40,64}$/.test(u.localSha) ||
      !/^refs\/heads\//.test(u.remoteRef) ||
      !/^refs\/heads\//.test(u.localRef) ||
      /^0+$/.test(u.localSha)
    )
      throw Error(
        "Blocked: deletion or unsupported refs require separate review.",
      );
    if (u.remoteSha && !/^0+$/.test(u.remoteSha)) {
      try {
        await exec(
          "git",
          ["-C", repo, "merge-base", "--is-ancestor", u.remoteSha, u.localSha],
          { windowsHide: true },
        );
      } catch {
        throw Error("Blocked: force push or unknown remote ancestry.");
      }
    }
    tips.push(u.localSha);
  }
  const maximum = policy.maxCommits || 10000;
  const commits = (
    await git(repo, ["rev-list", "--max-count=" + String(maximum + 1), ...tips])
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  if (commits.length > maximum)
    throw Error("Blocked: history exceeds the review limit.");
  const trees = new Set(),
    cache = new Map();
  for (const commit of commits) {
    const metadata = (
      await git(repo, [
        "show",
        "-s",
        "--format=%an%x00%ae%x00%cn%x00%ce%x00%B",
        commit,
      ])
    ).split("\0");
    validateIdentity(metadata[0], metadata[1], policy);
    validateIdentity(metadata[2], metadata[3], policy);
    rejectFindings(
      scanFile(
        "commit-message",
        Buffer.from(metadata.slice(4).join("\0")),
        policy,
      ),
    );
    if (/^gpgsig /m.test(await git(repo, ["cat-file", "commit", commit])))
      throw Error(
        "Blocked: signed history requires review of the personal signing identity.",
      );
    const tree = (
      await git(repo, ["show", "-s", "--format=%T", commit])
    ).trim();
    if (!trees.has(tree)) {
      const list = entries(await git(repo, ["ls-tree", "-r", "-z", commit]));
      requirePublicFiles(list, approved);
      await scanEntries(repo, list, policy, cache);
      trees.add(tree);
    }
  }
  return { commits: commits.length, trees: trees.size };
}
export async function loadPersonalPolicy() {
  const file =
    process.env.PERSONAL_GITHUB_POLICY ||
    path.join(os.homedir(), ".config", "personal-github", "policy.json");
  const policy = JSON.parse(await fs.readFile(file, "utf8"));
  if (
    !policy.owner ||
    !Number.isInteger(policy.accountId) ||
    !policy.name ||
    !policy.email
  )
    throw Error("Blocked: personal policy is missing or invalid.");
  return policy;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const policy = await loadPersonalPolicy();
    const repo = process.cwd();
    const mode = process.argv[2];
    let result;
    if (mode === "pre-commit") result = await checkCommit(repo, policy);
    else if (mode === "pre-push") {
      let raw = "";
      for await (const chunk of process.stdin) raw += chunk;
      const updates = raw
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [localRef, localSha, remoteRef, remoteSha] = line
            .trim()
            .split(/\s+/);
          return { localRef, localSha, remoteRef, remoteSha };
        });
      result = await checkPush(repo, {
        policy,
        remoteUrl: process.argv[4],
        updates,
      });
    } else throw Error("Blocked: unknown guard mode.");
    console.log("Personal GitHub guard passed: " + JSON.stringify(result));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
