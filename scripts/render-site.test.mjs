import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildSite, sourcePaths } from "./render-site.mjs";
import { diagrams, renderDiagram } from "./site-diagrams.mjs";
test("standalone pages escape sources and describe host boundaries", async () => {
  const baseDir = await mkdtemp(path.join(os.tmpdir(), "manager-site-"));
  try {
    for (const file of sourcePaths) {
      await mkdir(path.dirname(path.join(baseDir, file)), { recursive: true });
      await writeFile(
        path.join(baseDir, file),
        "Source <script>alert(1)</script> & evidence",
      );
    }
    const pages = await buildSite({ write: false, baseDir });
    for (const html of Object.values(pages)) {
      assert.match(html, /<!doctype html>/);
      assert.match(html, /<style>/);
      assert.match(html, /<script>/);
      assert.doesNotMatch(html, /<(?:script|link|img)[^>]+(?:src|href)=/i);
      assert.doesNotMatch(html, /https?:\/\/localhost|C:[\\/]/i);
      assert.ok(!html.includes("C:"));
      assert.match(
        html,
        /Read-only observation does not prove task completion/,
      );
      assert.match(
        html,
        /This repository does not run an autonomous scheduler or change models by itself/,
      );
      assert.match(
        html,
        /Agent execution and model selection belong to the host/,
      );
    }
    assert.ok(
      pages["HANDBOOK.html"].includes(
        "&lt;script&gt;alert(1)&lt;/script&gt; &amp; evidence",
      ),
    );
    for (const file of sourcePaths)
      assert.ok(pages["HANDBOOK.html"].includes(file));
    assert.match(
      pages["AI-TEAM-WORKFLOW.html"],
      /not a model-internal mixture of experts/,
    );
  } finally {
    await rm(baseDir, { recursive: true, force: true });
  }
});
test("missing sources fails without invented content", async () => {
  const baseDir = await mkdtemp(path.join(os.tmpdir(), "manager-empty-"));
  try {
    await assert.rejects(buildSite({ write: false, baseDir }), {
      code: "ENOENT",
    });
  } finally {
    await rm(baseDir, { recursive: true, force: true });
  }
});
test("SVG connections reference declared nodes and contain repair and feedback loops", () => {
  for (const [name, diagram] of Object.entries(diagrams)) {
    const ids = new Set(diagram.nodes.map((node) => node[0]));
    assert.equal(ids.size, diagram.nodes.length);
    const svg = renderDiagram(name);
    assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
    for (const [from, to] of diagram.edges) {
      assert.ok(ids.has(from));
      assert.ok(ids.has(to));
      assert.ok(svg.includes('data-from="' + from + '" data-to="' + to + '"'));
    }
    assert.equal((svg.match(/data-node=/g) || []).length, ids.size);
    assert.equal(svg.split("<g ").length - 1, svg.split("</g>").length - 1);
    assert.match(svg, /data-fit/);
    assert.match(svg, /tabindex="0"/);
  }
  assert.ok(
    diagrams.execution.edges.some(([a, b]) => a === "repair" && b === "work"),
  );
  assert.ok(
    diagrams.responsibility.edges.some(
      ([a, b]) => a === "evidence" && b === "manager",
    ),
  );
});
