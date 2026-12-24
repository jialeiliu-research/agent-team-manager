import { DatabaseSync } from "node:sqlite";
import path from "node:path";
const home = process.argv[2],
  limit = Number(process.argv[3] || 20);
if (!home || !Number.isInteger(limit) || limit < 1 || limit > 200)
  throw Error("Invalid read-only session query");
const db = new DatabaseSync(path.join(home, "state_5.sqlite"), {
  readOnly: true,
});
try {
  const total = db
    .prepare("SELECT count(*) AS count FROM threads WHERE archived=0")
    .get().count;
  const sessions = db
    .prepare(
      "SELECT id,title,name,cwd,rollout_path,model,updated_at,agent_role,agent_nickname,agent_path FROM threads WHERE archived=0 ORDER BY updated_at DESC LIMIT ?",
    )
    .all(limit);
  console.log(JSON.stringify({ total, sessions }));
} finally {
  db.close();
}
