import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { renderDiagram } from "./site-diagrams.mjs";
import { createTeamDemo } from "./team-demo.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const STYLE =
  'text{font-family:Segoe UI,Arial,sans-serif}.node rect{fill:#fff;stroke:#a8c2cf;stroke-width:2}.node text{fill:#18314d;font-size:18px;font-weight:600}.edges path{stroke:#328d8b;stroke-width:2.5;fill:none}marker path{fill:#328d8b}.node[data-node="human"] rect{fill:#fff4d9;stroke:#b77933}.node[data-node="manager"] rect{fill:#dff2ec;stroke:#2b857b}.node[data-node="reviewer"] rect{fill:#f3ecfb;stroke:#8466aa}';
function overviewDiagram() {
  const box = (x, y, w, h, title, fill, stroke, subtitle = "") =>
    '<g class="node"><rect x="' +
    x +
    '" y="' +
    y +
    '" width="' +
    w +
    '" height="' +
    h +
    '" rx="12" fill="' +
    fill +
    '" stroke="' +
    stroke +
    '" style="fill:' +
    fill +
    ";stroke:" +
    stroke +
    '"/><text x="' +
    (x + w / 2) +
    '" y="' +
    (y + (subtitle ? 27 : 37)) +
    '" text-anchor="middle" style="font-size:23px">' +
    esc(title) +
    "</text>" +
    (subtitle
      ? '<text x="' +
        (x + w / 2) +
        '" y="' +
        (y + 49) +
        '" text-anchor="middle" style="font-size:16px">' +
        esc(subtitle) +
        "</text>"
      : "") +
    "</g>";
  const edge = (d) => '<path d="' + d + '" marker-end="url(#overview-arrow)"/>';
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 380" role="img" aria-labelledby="overview-diagram-title"><title id="overview-diagram-title">You talk to your manager agent, which coordinates workers and returns reviewed results</title><defs><marker id="overview-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs><g class="edges">' +
    edge("M 250 80 H 360") +
    edge("M 360 105 H 250");
  for (const y of [40, 155, 270])
    svg +=
      edge("M 560 90 H 650 V " + y + " H 780") +
      edge("M 1000 " + y + " H 1120 V 350 H 460 V 320");
  svg +=
    edge("M 460 260 V 120") +
    '</g><text x="305" y="72" text-anchor="middle" fill="#506477" font-size="15">Task</text><text x="305" y="131" text-anchor="middle" fill="#506477" font-size="15">Result</text><text x="1028" y="218" fill="#506477" font-size="15">Outputs</text>';
  svg +=
    box(70, 60, 180, 60, "You", "#fff4d9", "#b77933") +
    box(360, 60, 200, 60, "Your agent", "#dff2ec", "#2b857b", "Manager") +
    box(780, 10, 220, 60, "Design", "#fff", "#a8c2cf") +
    box(780, 125, 220, 60, "Build / Write", "#fff", "#a8c2cf") +
    box(780, 240, 220, 60, "Reviewer", "#f3ecfb", "#8466aa") +
    box(360, 260, 200, 60, "Outputs / handoff", "#fff", "#a8c2cf");
  return svg + "</svg>";
}
function rawDiagram(name) {
  return renderDiagram(name)
    .match(/<svg\b[\s\S]*?<\/svg>/)[0]
    .replace(/ tabindex="0"| role="button"| aria-pressed="false"/g, "");
}
function frame(title, subtitle, diagram, height, footer) {
  const nested = diagram.replace(
    "<svg ",
    '<svg x="40" y="130" width="1120" height="350" ',
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1200" height="' +
    height +
    '" viewBox="0 0 1200 ' +
    height +
    '" role="img" aria-labelledby="preview-title"><title id="preview-title">' +
    esc(title) +
    "</title><style>" +
    STYLE +
    '</style><rect width="1200" height="' +
    height +
    '" rx="24" fill="#10283f"/><text x="44" y="62" font-size="40" font-weight="700" fill="#fff">' +
    esc(title) +
    '</text><text x="44" y="100" font-size="20" fill="#c4dee8">' +
    esc(subtitle) +
    '</text><rect x="24" y="120" width="1152" height="370" rx="18" fill="#f5f9fc"/>' +
    nested +
    '<text x="44" y="' +
    (height - 20) +
    '" font-size="16" fill="#bdd7e2">' +
    esc(footer) +
    "</text></svg>"
  );
}
export function renderTeamPreview(snapshot) {
  const rows = snapshot.rows.filter((r) => r.taskId?.startsWith("DEMO-"));
  if (rows.length !== 2)
    throw Error("README preview requires the fixed synthetic team demo");
  const accepted = rows.filter((r) => r.stage === "completed").length;
  let body =
    '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1200" height="530" viewBox="0 0 1200 530" role="img" aria-labelledby="team-title"><title id="team-title">Synthetic task and handoff preview, not a live capture</title><style>text{font-family:Segoe UI,Arial,sans-serif}</style><rect width="1200" height="530" rx="24" fill="#10283f"/><text x="44" y="62" font-size="34" font-weight="700" fill="#fff">Tasks, owners and accepted evidence</text><rect x="825" y="32" width="330" height="36" rx="8" fill="#594521"/><text x="845" y="57" font-size="16" font-weight="700" fill="#ffe2a6">SYNTHETIC DATA · NOT LIVE</text><text x="44" y="108" font-size="20" fill="#c4dee8">' +
    rows.length +
    " tasks · " +
    accepted +
    ' accepted task · no model calls</text><path d="M 40 136 H 1160" stroke="#416073"/><text x="44" y="174" font-size="15" fill="#a5c6d5">TASK / CURRENT ACTION</text><text x="630" y="174" font-size="15" fill="#a5c6d5">OWNER</text><text x="820" y="174" font-size="15" fill="#a5c6d5">STAGE</text><text x="1040" y="174" font-size="15" fill="#a5c6d5">ACCEPTED</text>';
  rows.forEach((r, i) => {
    const y = 198 + i * 122;
    const count = r.phaseChecks.filter((p) => p.state === "accepted").length;
    body +=
      '<rect x="28" y="' +
      y +
      '" width="1144" height="106" rx="12" fill="' +
      (i ? "#17364b" : "#1b3c50") +
      '"/><text x="44" y="' +
      (y + 27) +
      '" font-size="13" fill="#92b9c9">' +
      esc(r.taskId) +
      '</text><text x="44" y="' +
      (y + 56) +
      '" font-size="23" font-weight="600" fill="#fff">' +
      esc(r.taskTitle) +
      '</text><text x="44" y="' +
      (y + 85) +
      '" font-size="16" fill="#bad4e0">' +
      esc(r.currentAction) +
      '</text><text x="630" y="' +
      (y + 56) +
      '" font-size="20" fill="#d9eef4">' +
      esc(r.workerId) +
      '</text><rect x="806" y="' +
      (y + 31) +
      '" width="190" height="38" rx="8" fill="' +
      (r.stage === "completed" ? "#1d5c4a" : "#4c3c69") +
      '"/><text x="822" y="' +
      (y + 57) +
      '" font-size="18" fill="#e6f8f1">' +
      (r.stage === "completed" ? "Completed" : "Reviewing") +
      '</text><text x="1060" y="' +
      (y + 56) +
      '" font-size="23" fill="#d9eef4">' +
      count +
      " / 5</text>";
  });
  body +=
    '<path d="M 40 457 H 1160" stroke="#416073"/><text x="44" y="491" font-size="16" fill="#bad4e0">Generated from the built-in demo; not a live capture. Accepted stages are records, not estimated percentages.</text></svg>';
  return body;
}
export async function buildReadmeImages({ write = true, baseDir = ROOT } = {}) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "agent-readme-"));
  try {
    const snapshot = await createTeamDemo(temp);
    const images = {
      "overview.svg": frame(
        "Agent Team Manager",
        "Talk to your agent. It coordinates design, writing and review workers for you.",
        overviewDiagram(),
        540,
        "You decide on goals and acceptance. The Manager handles coordination.",
      ),
      "work-loop.svg": frame(
        "How work moves through the team",
        "Agree on the result, assign work, review evidence and repair gaps.",
        rawDiagram("execution"),
        540,
        "A worker report is checked before the Manager records acceptance.",
      ),
      "team-demo.svg": renderTeamPreview(snapshot),
    };
    if (write) {
      const dir = path.join(baseDir, "docs/images");
      await fs.mkdir(dir, { recursive: true });
      for (const [name, svg] of Object.entries(images))
        await fs.writeFile(path.join(dir, name), svg);
    }
    return images;
  } finally {
    if (!temp.startsWith(path.join(os.tmpdir(), "agent-readme-")))
      throw Error("Unexpected demo temporary directory");
    await fs.rm(temp, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const images = await buildReadmeImages();
  console.log(
    "Generated " +
      Object.keys(images).length +
      " static README SVGs from code and a fresh synthetic demo.",
  );
}
