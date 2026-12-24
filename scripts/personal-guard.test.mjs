import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  validateRemote,
  validateAccount,
  validateIdentity,
  scanFile,
  checkPush,
  checkCommit,
  personalEnvironment,
} from "./personal-guard.mjs";
const exec = promisify(execFile);
const policy = {
  owner: "demo-user",
  accountId: 42,
  name: "Demo Engineer",
  email: "42+demo-user@users.noreply.github.com",
  maxBlobBytes: 2097152,
  maxCommits: 10000,
  repositories: { project: { files: ["README.md", "file.js"] } },
};
test("only exact personal HTTPS destination is allowed", () => {
  assert.doesNotThrow(() =>
    validateRemote("https://github.com/demo-user/project.git", policy),
  );
  for (const url of [
    "https://github.com/other/project.git",
    ["https:", "//user:token@github.com/demo-user/project.git"].join(""),
    "git@github.com:demo-user/project.git",
    "https://company.example/demo-user/project.git",
    "https://github.com/demo-user/project.git?token=hidden",
  ])
    assert.throws(() => validateRemote(url, policy));
});
test("private policy markers reject plain and statically joined values without exposing them", () => {
  const privatePolicy = { forbiddenText: ["private.example"] };
  for (const text of [
    "private.example",
    'const marker = ["private.", "example"].join("");',
  ]) {
    const findings = scanFile("sample.mjs", Buffer.from(text), privatePolicy);
    assert.ok(findings.some((f) => f.rule === "private-policy-marker"));
    assert.ok(!JSON.stringify(findings).includes("private.example"));
  }
  assert.deepEqual(
    scanFile("sample.mjs", Buffer.from("Generic source"), privatePolicy),
    [],
  );
});
test("authenticated account must match both login and numeric ID", () => {
  assert.doesNotThrow(() =>
    validateAccount({ login: "demo-user", id: 42 }, policy),
  );
  assert.throws(() => validateAccount({ login: "demo-user", id: 99 }, policy));
  assert.throws(() => validateAccount({ login: "employee", id: 42 }, policy));
});
test("author identity must use the personal name and privacy email", () => {
  assert.doesNotThrow(() =>
    validateIdentity("Demo Engineer", policy.email, policy),
  );
  assert.throws(() =>
    validateIdentity("Employee", "employee@company.example", policy),
  );
});
test("secret values are rejected without echoing the value", () => {
  const value = ["ghp_", "Ab9Z".repeat(10)].join("");
  const findings = scanFile(
    "src/config.js",
    Buffer.from("const value = " + JSON.stringify(value)),
  );
  assert.ok(findings.length);
  assert.ok(!JSON.stringify(findings).includes(value));
  assert.ok(
    scanFile(
      "src/config.js",
      Buffer.from(
        ["client", "secret"].join("_") +
          " = " +
          JSON.stringify("A9bC7dE8fG6hJ5kL4mN3pQ2rS1tU"),
      ),
    ).length,
  );
  assert.ok(
    scanFile(
      "src/config.js",
      Buffer.from(["-----BEGIN ", "PRIVATE KEY-----"].join("")),
    ).length,
  );
});
test("runtime/planning/raw test reports and binary bundles are rejected; regression source is allowed", () => {
  for (const file of [
    ".env",
    "credentials.json",
    ".runtime/latest.json",
    "docs/brainstorming.md",
    "docs/superpowers/plans/design.md",
    "docs/VALIDATION.md",
    "artifacts/results.json",
    "test-results/report.json",
    "bundle.zip",
  ])
    assert.ok(scanFile(file, Buffer.from("{}")).length, file);
  assert.deepEqual(
    scanFile(
      "scripts/logic.test.mjs",
      Buffer.from("import test from 'node:test';"),
    ),
    [],
  );
  assert.ok(scanFile("src/blob.dat", Buffer.from([0, 1, 2])).length);
});
async function repo() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "personal-hook-"));
  await exec("git", ["init", "-q", root]);
  await exec("git", ["-C", root, "config", "user.name", policy.name]);
  await exec("git", ["-C", root, "config", "user.email", policy.email]);
  await exec("git", ["-C", root, "config", "commit.gpgsign", "false"]);
  await exec("git", [
    "-C",
    root,
    "remote",
    "add",
    "origin",
    "https://github.com/demo-user/project.git",
  ]);
  await exec("git", [
    "-C",
    root,
    "config",
    "core.hooksPath",
    path.join(root, "empty-hooks"),
  ]);
  return root;
}
test("pre-commit checks staged bytes, not a safe replacement left unstaged", async () => {
  const root = await repo();
  try {
    await fs.writeFile(
      path.join(root, "file.js"),
      ["ghp_", "Ab9Z".repeat(10)].join(""),
    );
    await exec("git", ["-C", root, "add", "file.js"]);
    await fs.writeFile(path.join(root, "file.js"), "safe now");
    await assert.rejects(() => checkCommit(root, policy), /blocked/i);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("pre-push scans secrets removed from the tip but still present in history", async () => {
  const root = await repo();
  try {
    await fs.writeFile(
      path.join(root, "file.js"),
      ["ghp_", "Ab9Z".repeat(10)].join(""),
    );
    await exec("git", ["-C", root, "add", "file.js"]);
    await exec("git", ["-C", root, "commit", "-qm", "first"]);
    await fs.writeFile(path.join(root, "file.js"), "safe now");
    await exec("git", ["-C", root, "commit", "-qam", "second"]);
    const { stdout } = await exec("git", ["-C", root, "rev-parse", "HEAD"]);
    await assert.rejects(
      () =>
        checkPush(root, {
          policy,
          remoteUrl: "https://github.com/demo-user/project.git",
          updates: [
            {
              localRef: "refs/heads/main",
              localSha: stdout.trim(),
              remoteRef: "refs/heads/main",
              remoteSha: "0".repeat(40),
            },
          ],
          fetchAccount: async () => ({ login: "demo-user", id: 42 }),
        }),
      /blocked/i,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("safe personal history passes, and account mismatch fails closed", async () => {
  const root = await repo();
  try {
    await fs.writeFile(path.join(root, "README.md"), "A generic project");
    await exec("git", ["-C", root, "add", "README.md"]);
    await exec("git", ["-C", root, "commit", "-qm", "Initial public source"]);
    const { stdout } = await exec("git", ["-C", root, "rev-parse", "HEAD"]);
    const options = {
      policy,
      remoteUrl: "https://github.com/demo-user/project.git",
      updates: [
        {
          localRef: "refs/heads/main",
          localSha: stdout.trim(),
          remoteRef: "refs/heads/main",
          remoteSha: "0".repeat(40),
        },
      ],
      fetchAccount: async () => ({ login: "demo-user", id: 42 }),
    };
    await checkPush(root, options);
    await assert.rejects(() =>
      checkPush(root, {
        ...options,
        fetchAccount: async () => ({ login: "employee", id: 99 }),
      }),
    );
    await assert.rejects(() =>
      checkPush(root, {
        ...options,
        fetchAccount: async () => {
          throw Error("offline");
        },
      }),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("unquoted cloud secrets and uninspected LFS data are rejected", () => {
  assert.ok(
    scanFile(
      "src/settings.txt",
      Buffer.from(
        ["client", "secret"].join("_") + " = " + "A9bC7dE8fG6hJ5kL4mN3pQ2rS1tU",
      ),
    ).length,
  );
  assert.ok(
    scanFile(
      "media/example.png",
      Buffer.from(["version https:", "//git-lfs.github.com/spec/v1"].join("")),
    ).length,
  );
});

test("personal API lookup removes environment token overrides", () => {
  const prior = process.env.GH_TOKEN;
  try {
    process.env.GH_TOKEN = "synthetic-override";
    const env = personalEnvironment({
      ...policy,
      ghConfigDir: "isolated-personal-config",
    });
    assert.equal(env.GH_TOKEN, undefined);
    assert.equal(env.GH_CONFIG_DIR, "isolated-personal-config");
    assert.equal(env.GH_HOST, "github.com");
  } finally {
    if (prior === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = prior;
  }
});
test("actual Git pre-commit execution rejects staged credential content", async () => {
  const root = await repo();
  try {
    const { fileURLToPath } = await import("node:url");
    const guard = fileURLToPath(
      new URL("./personal-guard.mjs", import.meta.url),
    ).replaceAll("\\", "/");
    const hooks = path.join(root, "test-hooks");
    await fs.mkdir(hooks);
    const hook = path.join(hooks, "pre-commit");
    await fs.writeFile(
      hook,
      '#!/bin/sh\nexec node "' + guard + '" pre-commit "$@"\n',
    );
    await fs.chmod(hook, 0o755);
    const policyFile = path.join(root, "local-policy.json");
    await fs.writeFile(policyFile, JSON.stringify(policy));
    await exec("git", ["-C", root, "config", "core.hooksPath", hooks]);
    await fs.writeFile(
      path.join(root, "file.js"),
      ["ghp_", "Ab9Z".repeat(10)].join(""),
    );
    await exec("git", ["-C", root, "add", "file.js"]);
    await assert.rejects(
      () =>
        exec("git", ["-C", root, "commit", "-qm", "blocked test"], {
          env: { ...process.env, PERSONAL_GITHUB_POLICY: policyFile },
        }),
      (e) =>
        e.stderr.includes("Blocked content") &&
        !e.stderr.includes("Ab9Z".repeat(10)),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("quoted passwords containing punctuation are rejected", () => {
  const body =
    ["pass", "word"].join("") + "=" + JSON.stringify("a!b@c#d$e%f^g&h*i(j)k");
  assert.ok(
    scanFile("file.js", Buffer.from(body)).some(
      (x) => x.rule === "quoted-secret-assignment",
    ),
  );
});
test("replacement refs, shallow markers and grafts fail closed", async () => {
  const root = await repo();
  try {
    await fs.writeFile(path.join(root, "README.md"), "Generic");
    await exec("git", ["-C", root, "add", "README.md"]);
    await exec("git", ["-C", root, "commit", "-qm", "Initial"]);
    const { stdout } = await exec("git", ["-C", root, "rev-parse", "HEAD"]);
    const sha = stdout.trim();
    const options = {
      policy,
      remoteUrl: "https://github.com/demo-user/project.git",
      updates: [
        {
          localRef: "refs/heads/main",
          localSha: sha,
          remoteRef: "refs/heads/main",
          remoteSha: "0".repeat(40),
        },
      ],
      fetchAccount: async () => ({ login: "demo-user", id: 42 }),
    };
    await exec("git", ["-C", root, "update-ref", "refs/replace/" + sha, sha]);
    await assert.rejects(() => checkPush(root, options), /replacement/);
    await exec("git", ["-C", root, "update-ref", "-d", "refs/replace/" + sha]);
    await fs.writeFile(path.join(root, ".git/shallow"), sha + "\n");
    await assert.rejects(() => checkPush(root, options), /shallow/);
    await fs.unlink(path.join(root, ".git/shallow"));
    await fs.writeFile(
      path.join(root, ".git/info/grafts"),
      "# synthetic graft marker\n",
    );
    await assert.rejects(() => checkPush(root, options), /grafted/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("unapproved files and inherited signing are denied", async () => {
  const root = await repo();
  try {
    await fs.writeFile(path.join(root, "notes.md"), "Unreviewed notes");
    await exec("git", ["-C", root, "add", "notes.md"]);
    await assert.rejects(() => checkCommit(root, policy), /not approved/);
    await exec("git", ["-C", root, "config", "commit.gpgsign", "true"]);
    await assert.rejects(() => checkCommit(root, policy), /signing/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("mixed and escaped quotes in password values cannot bypass scanning", () => {
  for (const value of [
    "a'b!c@d#e$f%g^h&i*j(k)",
    'a"b!c@d#e$f%g^h&i*j(k)',
    String.raw`a"b\c'!d@e#f$g%h`,
  ]) {
    const doubleBody =
      ["pass", "word"].join("") + " = " + JSON.stringify(value);
    assert.ok(
      scanFile("file.js", Buffer.from(doubleBody)).some(
        (x) => x.rule === "quoted-secret-assignment",
      ),
    );
    const singleBody =
      ["pass", "word"].join("") +
      " = " +
      "'" +
      value.replaceAll("\\", "\\\\").replaceAll("'", "\\'") +
      "'";
    assert.ok(
      scanFile("file.js", Buffer.from(singleBody)).some(
        (x) => x.rule === "quoted-secret-assignment",
      ),
    );
  }
});

test("reviewed static SVGs are allowed but active or remote SVG content is rejected", () => {
  assert.deepEqual(
    scanFile(
      "docs/images/static.svg",
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><style>.line{stroke:blue}</style><path marker-end="url(#arrow)"/></svg>',
      ),
    ),
    [],
  );
  for (const content of [
    "<svg><script>alert(1)</script></svg>",
    "<svg><foreignObject>active</foreignObject></svg>",
    '<svg><image href="https://example.invalid/image.png"/></svg>',
    '<svg><style>@import "https://example.invalid/style.css";</style></svg>',
    "<svg><style>.x{fill:url(https://example.invalid/image)}</style></svg>",
    '<svg onload="alert(1)"></svg>',
  ])
    assert.ok(
      scanFile("docs/images/active.svg", Buffer.from(content)).some(
        (f) => f.rule === "active-or-external-svg",
      ),
    );
});
