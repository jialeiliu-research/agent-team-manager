import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildReadmeImages } from "./render-readme.mjs";
test("README images explain collaboration and label the synthetic status preview", async () => {
  const images = await buildReadmeImages({ write: false });
  assert.deepEqual(Object.keys(images).sort(), [
    "overview.svg",
    "team-demo.svg",
    "work-loop.svg",
  ]);
  for (const svg of Object.values(images)) {
    assert.match(svg, /<svg[^>]+xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.doesNotMatch(
      svg,
      /<script|<foreignObject|\son\w+=|(?:href|src)="https?:/i,
    );
  }
  assert.match(images["overview.svg"], /Agent Team Manager/);
  assert.match(images["overview.svg"], /Reviewer/);
  assert.match(images["team-demo.svg"], /SYNTHETIC DATA/);
  assert.match(images["team-demo.svg"], /not a live capture/);
});
test("README preview never imports an existing local runtime workspace", async () => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "readme-base-"));
  try {
    await fs.mkdir(path.join(baseDir, ".runtime/team-demo"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(baseDir, ".runtime/team-demo/tasks.json"),
      JSON.stringify({ privateNote: "Do not copy local content" }),
    );
    const images = await buildReadmeImages({ write: false, baseDir });
    assert.ok(
      !Object.values(images).join("").includes("Do not copy local content"),
    );
  } finally {
    await fs.rm(baseDir, { recursive: true, force: true });
  }
});
test("README images are deterministic despite synthetic timestamps", async () => {
  assert.deepEqual(
    await buildReadmeImages({ write: false }),
    await buildReadmeImages({ write: false }),
  );
});
test("README uses the renamed project and image links that exist", async () => {
  const root = new URL("../", import.meta.url);
  const readme = await fs.readFile(new URL("README.md", root), "utf8");
  assert.ok(readme.startsWith("# Agent Team Manager"));
  assert.match(readme, /jialeiliu-research\/agent-team-manager\.git/);
  for (const image of ["overview.svg", "work-loop.svg", "team-demo.svg"]) {
    assert.ok(readme.includes("docs/images/" + image));
    await fs.access(new URL("docs/images/" + image, root));
  }
});
