function plain(value) {
  return String(value || "—")
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*]/g, "")
    .replace(/[\r\n\t\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function cellWidth(text) {
  let n = 0;
  for (const char of text) {
    const cp = char.codePointAt(0);
    if (/\p{Mark}/u.test(char)) continue;
    n +=
      cp >= 0x1100 &&
      (cp <= 0x115f ||
        (cp >= 0x2e80 && cp <= 0xa4cf) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe10 && cp <= 0xfe6f) ||
        (cp >= 0xff01 && cp <= 0xff60) ||
        cp >= 0x1f300)
        ? 2
        : 1;
  }
  return n;
}
function fit(value, width) {
  const text = plain(value);
  let result = "",
    used = 0;
  if (cellWidth(text) <= width)
    return text + " ".repeat(width - cellWidth(text));
  for (const char of text) {
    const n = cellWidth(char);
    if (used + n > width - 1) break;
    result += char;
    used += n;
  }
  return result + "…" + " ".repeat(Math.max(0, width - used - 1));
}
function age(time, now) {
  const n = Math.max(
    0,
    Math.floor((Date.parse(now) - Date.parse(time)) / 1000),
  );
  if (!time || !Number.isFinite(n)) return "未知";
  return n < 60
    ? n + "秒前"
    : n < 3600
      ? Math.floor(n / 60) + "分钟前"
      : Math.floor(n / 3600) + "小时前";
}
export function renderBoard(
  snapshot,
  {
    watcher = null,
    width = 100,
    color = false,
    now = new Date().toISOString(),
  } = {},
) {
  width = Math.max(70, Math.min(150, Number(width) || 100));
  const esc = String.fromCharCode(27),
    nl = String.fromCharCode(10);
  const paint = (s, c) => (color ? esc + "[" + c + "m" + s + esc + "[0m" : s);
  const rule = paint("─".repeat(width), "90");
  const native = snapshot?.nativeSessions;
  const sessions = native?.sessions || [];
  const running =
    watcher?.status === "running" && watcher.processAlive !== false;
  const time = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    dateStyle: "short",
    timeStyle: "medium",
    hour12: false,
  }).format(new Date(now));
  const statuses = {
    active_recorded: ["执行中", "36"],
    idle_recorded: ["本轮结束", "32"],
    waiting_recorded: ["待决策", "33"],
    interrupted_recorded: ["已中断", "31"],
    unknown: ["状态未知", "33"],
  };
  const lines = [
    paint("MANAGER  /  AI TEAM", "1;36"),
    fit("实时会话看板  ·  " + time, width),
    rule,
    fit(
      "会话 " +
        sessions.length +
        " / " +
        (native?.totalKnownNonArchived ?? "—") +
        "  |  数据 " +
        (native?.status || "未知") +
        "  |  后台 " +
        (running
          ? "运行中 · " + watcher.intervalSeconds + " 秒周期"
          : "未运行或未知"),
      width,
    ),
    "",
  ];
  const sizes = [3, width - 55, 8, 15, 10, 9];
  const headers = ["#", "任务 / 会话", "角色", "模型", "状态", "更新"];
  lines.push(
    paint(headers.map((h, i) => fit(h, sizes[i])).join("  "), "1;37"),
    rule,
  );
  for (let i = 0; i < sessions.length; i++) {
    const s = sessions[i],
      status = statuses[s.status] || ["状态未知", "33"];
    const role = s.role?.includes("/root/")
      ? s.role.split("/").pop()
      : s.role || "Session";
    const fields = [
      i + 1,
      s.title,
      role,
      s.observedModel || s.configuredModel || "未知",
      status[0],
      age(s.lastUpdatedAt, now),
    ];
    lines.push(
      fields
        .map((v, j) =>
          j === 4 ? paint(fit(v, sizes[j]), status[1]) : fit(v, sizes[j]),
        )
        .join("  "),
    );
    const detail =
      s.status === "idle_recorded" && s.recentOutput
        ? "产出：" + s.recentOutput
        : "当前：" + s.currentAction;
    lines.push(paint("    " + fit(detail, width - 4), "90"));
    const next = plain(s.nextAction);
    if (next !== "日志未明确说明" && next !== "—")
      lines.push("    " + fit("下一步：" + next, width - 4));
    lines.push("");
  }
  if (!sessions.length)
    lines.push(
      fit(
        native?.status === "unknown"
          ? "真实会话读取失败：" + (native.errors?.[0]?.message || "未知错误")
          : "暂无可显示的真实会话",
        width,
      ),
    );
  if (snapshot?.rows?.length) {
    lines.push(rule, paint("已登记任务", "1;37"));
    for (const r of snapshot.rows)
      lines.push(
        fit(r.taskId + "  " + r.stage + "  " + r.currentAction, width),
      );
  }
  lines.push(
    rule,
    fit("来源：实际会话记录；本轮结束不等于项目完成。", width),
    paint(
      fit("status --verbose 查看完整产出  |  Ctrl+C 停止显示", width),
      "90",
    ),
  );
  return lines.join(nl);
}
