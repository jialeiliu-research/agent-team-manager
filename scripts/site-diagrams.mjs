const escape = (value) =>
  String(value).replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char],
  );
export const diagrams = {
  responsibility: {
    title: "One human, one Manager, several focused workers",
    nodes: [
      ["human", "Human", 70, 50],
      ["manager", "Manager", 330, 50],
      ["design", "Design", 590, 0],
      ["development", "Development", 590, 100],
      ["reviewer", "Reviewer", 590, 200],
      ["evidence", "Evidence", 330, 200],
    ],
    edges: [
      ["human", "manager"],
      ["manager", "human"],
      ["manager", "design"],
      ["manager", "development"],
      ["manager", "reviewer"],
      ["design", "evidence"],
      ["development", "evidence"],
      ["reviewer", "evidence"],
      ["evidence", "manager"],
    ],
  },
  execution: {
    title: "Work advances through evidence and review",
    nodes: [
      ["intake", "Intake", 10, 30],
      ["assign", "Assign", 180, 30],
      ["work", "Work", 350, 30],
      ["review", "Review", 520, 30],
      ["accept", "Accept / Handoff", 690, 30],
      ["repair", "Repair", 350, 160],
    ],
    edges: [
      ["intake", "assign"],
      ["assign", "work"],
      ["work", "review"],
      ["review", "accept"],
      ["review", "repair"],
      ["repair", "work"],
    ],
  },
  dispatch: {
    title: "Dispatch depends on available host tools",
    nodes: [
      ["task", "Task", 10, 90],
      ["reuse", "Reuse matching idle", 230, 0],
      ["create", "Create supported", 230, 90],
      ["queue", "Queue", 230, 180],
    ],
    edges: [
      ["task", "reuse"],
      ["task", "create"],
      ["task", "queue"],
    ],
  },
  experts: {
    title: "Three independent views become an evidence-backed decision",
    nodes: [
      ["design-expert", "Design view", 50, 0],
      ["skeptic-expert", "Alternative view", 50, 100],
      ["verify-expert", "Verification view", 50, 200],
      ["compare", "Compare", 300, 100],
      ["test", "Test evidence", 520, 100],
      ["decision", "Human decision", 720, 100],
    ],
    edges: [
      ["design-expert", "compare"],
      ["skeptic-expert", "compare"],
      ["verify-expert", "compare"],
      ["compare", "test"],
      ["test", "decision"],
    ],
  },
};
export function renderDiagram(name) {
  const diagram = diagrams[name];
  if (!diagram) throw new Error(`Unknown diagram: ${name}`);
  const width = 900,
    height = name === "responsibility" ? 280 : 260;
  const nodes = new Map(diagram.nodes.map((node) => [node[0], node]));
  const edges = diagram.edges
    .map(([from, to]) => {
      const a = nodes.get(from),
        b = nodes.get(to);
      let route;
      if (name === "responsibility" && from === "human" && to === "manager")
        route =
          "M " +
          (a[2] + 150) +
          " " +
          (a[3] + 20) +
          " L " +
          b[2] +
          " " +
          (b[3] + 20);
      else if (
        name === "responsibility" &&
        from === "manager" &&
        to === "human"
      )
        route =
          "M " +
          a[2] +
          " " +
          (a[3] + 38) +
          " L " +
          (b[2] + 150) +
          " " +
          (b[3] + 38);
      else if (a[2] === b[2])
        route =
          "M " +
          (a[2] + 75) +
          " " +
          (b[3] > a[3] ? a[3] + 56 : a[3]) +
          " L " +
          (b[2] + 75) +
          " " +
          (b[3] > a[3] ? b[3] : b[3] + 56);
      else if (b[2] < a[2])
        route =
          "M " +
          a[2] +
          " " +
          (a[3] + 28) +
          " L " +
          (b[2] + 150) +
          " " +
          (b[3] + 28);
      else
        route =
          "M " +
          (a[2] + 150) +
          " " +
          (a[3] + 28) +
          " L " +
          b[2] +
          " " +
          (b[3] + 28);
      return (
        '<path data-from="' +
        from +
        '" data-to="' +
        to +
        '" d="' +
        route +
        '" marker-end="url(#arrow-' +
        name +
        ')"/>'
      );
    })
    .join("");
  return `<div class="diagram"><div class="diagram-tools"><button type="button" data-zoom="1.2">Zoom in</button><button type="button" data-zoom="0.8">Zoom out</button><button type="button" data-fit>Fit</button></div><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" data-original="0 0 ${width} ${height}" role="img" aria-labelledby="title-${name}"><title id="title-${name}">${escape(diagram.title)}</title><defs><marker id="arrow-${name}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs><g class="edges">${edges}</g>${diagram.nodes.map(([id, label, x, y]) => `<g class="node" data-node="${id}" tabindex="0" role="button" aria-label="Select ${escape(label)}" aria-pressed="false" transform="translate(${x} ${y})"><rect width="150" height="56" rx="12"/><text x="75" y="32" text-anchor="middle">${escape(label)}</text></g>`).join("")}</svg><p class="selection" aria-live="polite">Select a node to highlight its connections.</p></div>`;
}
