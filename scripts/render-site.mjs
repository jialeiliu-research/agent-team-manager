import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { renderDiagram } from "./site-diagrams.mjs";
export const sourcePaths = [
  "docs/COLLABORATION.md",
  "docs/TASK-OPERATIONS.md",
  "skills/agent-team-manager/SKILL.md",
];
export const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = `:root{color-scheme:light;--navy:#10283f;--teal:#087f83;--muted:#506477}*{box-sizing:border-box}body{margin:0;background:#f3f7fa;color:var(--navy);font:16px/1.65 system-ui,sans-serif}header{background:var(--navy);color:white;padding:56px max(24px,calc((100vw - 1080px)/2))}header p{max-width:760px;color:#c8e4e8}h1{font-size:clamp(32px,5vw,54px);line-height:1.15;margin:12px 0}h2{font-size:26px;margin:0 0 12px}h3{margin-bottom:8px}a{color:var(--teal)}header a{color:#96e0dc}nav{display:flex;gap:24px;flex-wrap:wrap}main{max-width:1128px;padding:28px 24px;margin:auto}section{background:white;border:1px solid #dbe5eb;border-radius:18px;padding:28px;margin-bottom:24px}.eyebrow{font-size:12px;text-transform:uppercase;letter-spacing:.16em;color:#8bdbd6}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:24px}p{margin:8px 0 16px}.diagram{overflow:auto;background:#f6fafc;border-radius:12px;padding:12px}.diagram svg{width:100%;min-width:650px;display:block}.edges path{stroke:#7692a4;stroke-width:2;fill:none}marker path{fill:#7692a4}.node{cursor:pointer;outline:none}.node rect{fill:white;stroke:#b5cbd7;stroke-width:2}.node text{fill:var(--navy);font:12px system-ui,sans-serif;pointer-events:none}.node[data-node="human"] rect{fill:#fff8e9;stroke:#b77933}.node[data-node="manager"] rect{fill:#eaf7f3;stroke:#087f83}.node[data-node="reviewer"] rect{fill:#f4effa;stroke:#8466aa}.node.selected rect,.node:focus rect{stroke:var(--teal);fill:#d9f3ef}.edges path.connected{stroke:var(--teal);stroke-width:4}button{background:white;border:1px solid #adc5d1;border-radius:6px;padding:6px 12px;color:var(--navy);cursor:pointer}.diagram-tools{display:flex;gap:8px}.selection{font-size:13px;color:var(--muted)}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #dbe5eb;padding:12px}th{background:#f3f8fa}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f7fa;padding:18px;border-radius:10px;font:13px/1.6 ui-monospace,monospace}summary{cursor:pointer;font-weight:600}footer{max-width:1080px;margin:0 auto;padding:0 24px 40px;color:var(--muted)}@media print{body{background:white}header{background:white;color:#10283f;padding:20px 24px}header p{color:#506477}nav,.diagram-tools,.selection{display:none}section{break-inside:avoid;padding:20px;box-shadow:none}.diagram{overflow:visible}.diagram svg{min-width:0}main{padding:15px}footer{font-size:12px}}@media(max-width:600px){section{padding:18px}th,td{padding:8px;font-size:14px}}`;
const js = `document.querySelectorAll('.diagram').forEach(box=>{const svg=box.querySelector('svg');const select=node=>{box.querySelectorAll('.node').forEach(n=>{const active=n===node;n.classList.toggle('selected',active);n.setAttribute('aria-pressed',String(active))});box.querySelectorAll('.edges path').forEach(p=>p.classList.toggle('connected',p.dataset.from===node.dataset.node||p.dataset.to===node.dataset.node));box.querySelector('.selection').textContent='Selected: '+node.getAttribute('aria-label').replace('Select ','')};box.querySelectorAll('.node').forEach(node=>{node.addEventListener('click',()=>select(node));node.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();select(node)}})});box.querySelectorAll('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{const [x,y,w,h]=svg.getAttribute('viewBox').split(' ').map(Number),f=Number(button.dataset.zoom);svg.setAttribute('viewBox',[x+w/2-w/f/2,y+h/2-h/f/2,w/f,h/f].join(' '))}));box.querySelector('[data-fit]').addEventListener('click',()=>svg.setAttribute('viewBox',svg.dataset.original))});`;
function page(title, subtitle, content) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Jialei Liu</title><style>${css}</style></head><body><header><nav><a href="AI-TEAM-WORKFLOW.html">AI team workflow</a><a href="HANDBOOK.html">Operating handbook</a></nav><p class="eyebrow">Agent Team Manager · Jialei Liu</p><h1>${title}</h1><p>${subtitle}</p></header><main>${content}</main><footer>Created by Jialei Liu. These diagrams describe a collaboration method. Execution depends on the tools available in the host.</footer><script>${js}</script></body></html>`;
}
const boundary = `<table><thead><tr><th>Layer</th><th>Responsibility</th><th>Boundary</th></tr></thead><tbody><tr><td>Skill</td><td>Defines delegation, review and handoff rules.</td><td>Instructions guide an agent; they do not run a scheduler.</td></tr><tr><td>Scripts and ledger</td><td>Validate assignments, handoffs and revision-aware acceptance; render local status.</td><td>Recorded state must be checked against current results.</td></tr><tr><td>Host tools</td><td>Execute work, create or reuse workers when supported.</td><td>Agent execution and model selection belong to the host.</td></tr><tr><td>Observer</td><td>Reads session metadata and events.</td><td>Read-only observation does not prove task completion.</td></tr></tbody></table><p>This repository does not run an autonomous scheduler or change models by itself.</p>`;
export async function buildSite({ write = true, baseDir = root } = {}) {
  const sources = await Promise.all(
    sourcePaths.map(async (file) => ({
      file,
      text: await readFile(path.join(baseDir, file), "utf8"),
    })),
  );
  const workflow = page(
    "Work with an AI team through your own agent",
    "A person brings a task to their Manager. The Manager coordinates focused workers, compares independent views and returns evidence for a human decision.",
    `<section><h2>The Manager owns coordination</h2><p>The human communicates with the Manager. Design, development and review workers contribute focused work. The Manager brings back decisions, evidence and blockers.</p>${renderDiagram("responsibility")}</section><section><h2>A task becomes reviewable work</h2><p>Define acceptance evidence before assignment. Review the result against that evidence. Repair gaps, then accept the result or leave a recoverable handoff.</p>${renderDiagram("execution")}</section><section><h2>Choose a worker deliberately</h2><p>Reuse a matching idle worker when context and capability fit. Create a worker when the host supports it and capacity is available. Queue work when a suitable worker is unavailable.</p>${renderDiagram("dispatch")}</section><section><h2>Independent views improve the decision</h2><p>Experts analyze the same question independently. Compare disagreements, test the relevant evidence and let the human decide. This is collaboration among agents, not a model-internal mixture of experts.</p>${renderDiagram("experts")}</section><section><h2>What the project provides</h2>${boundary}</section><section><h2>Recover without guessing</h2><div class="grid"><div><h3>Task ledger</h3><p>Keep the objective, owner, state and acceptance evidence together.</p></div><div><h3>Handoff</h3><p>Record completed work, exact artifacts, unresolved questions and the next action.</p></div><div><h3>Human decision</h3><p>Escalate consequential choices with concrete options and evidence.</p></div></div><p>Read the <a href="HANDBOOK.html">operating handbook</a> for the repository's actual rules and sources.</p></section>`,
  );
  const handbook = page(
    "Operating handbook",
    "A source-backed reference for assigning work, reviewing evidence and recovering context.",
    `<section><h2>Execution boundaries</h2>${boundary}</section><section><h2>Working cycle</h2><p>Capture the task and acceptance criteria. Assign supported work, review the evidence and record the outcome. Leave enough context for the next session to continue.</p>${renderDiagram("execution")}</section><section><h2>Repository sources</h2><p>The complete source text below is loaded from required repository files at build time. Rebuild these pages after changing the rules.</p>${sources.map(({ file, text }) => `<details><summary>${escapeHtml(file)}</summary><pre>${escapeHtml(text)}</pre></details>`).join("")}</section>`,
  );
  const pages = {
    "AI-TEAM-WORKFLOW.html": workflow,
    "HANDBOOK.html": handbook,
  };
  if (write) {
    await mkdir(path.join(baseDir, "site"), { recursive: true });
    for (const [file, html] of Object.entries(pages))
      await writeFile(path.join(baseDir, "site", file), html, "utf8");
  }
  return pages;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildSite();
  console.log("Generated site/AI-TEAM-WORKFLOW.html and site/HANDBOOK.html");
}
