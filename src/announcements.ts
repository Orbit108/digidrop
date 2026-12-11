import { bindJsonDialog, text } from "./dom.js";

const READ_KEY = "digidrop.announcements.read";

interface UpdateLog {
  date: string;
  title: string;
  changes: string[];
}

function isUpdateLog(value: unknown): value is UpdateLog {
  if (!value || typeof value !== "object") return false;
  const { date, title, changes } = value as Partial<UpdateLog>;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = new Date(date);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date
    && typeof title === "string" && !!title.trim() && Array.isArray(changes)
    && changes.length > 0 && changes.every(change => typeof change === "string" && !!change.trim());
}

function readAnnouncements(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(READ_KEY) ?? "[]");
    if (Array.isArray(saved)) return new Set(saved.filter(value => typeof value === "string"));
  } catch {
    // Reading announcements still works when browser storage is unavailable.
  }
  return new Set();
}

export function bindAnnouncements() {
  let displayed: string[] = [];
  bindJsonDialog("announcements", "更新日志", logs => {
    if (!Array.isArray(logs) || !logs.every(isUpdateLog)) throw new Error("更新日志格式无效");
    const ordered = logs.slice().sort((a, b) => b.date.localeCompare(a.date));
    displayed = ordered.map(({ date, title, changes }) => JSON.stringify([date, title, changes]));
    if (!ordered.length) return [text("p", "暂无更新日志。", "muted")];
    const read = readAnnouncements();

    return ordered.map(({ date, title, changes }, index) => {
      const entry = document.createElement("details");
      entry.className = "announcement-entry";
      entry.open = index === 0 || !read.has(displayed[index]);
      const summary = document.createElement("summary");
      const releaseDate = document.createElement("time");
      releaseDate.dateTime = releaseDate.textContent = date;
      summary.append(text("span", title), releaseDate);
      const list = document.createElement("ul");
      list.append(...changes.map(change => text("li", change)));
      entry.append(summary, list);
      return entry;
    });
  }, {
    shouldOpen: () => {
      const read = readAnnouncements();
      return displayed.some(version => !read.has(version));
    },
    onShown: () => {
      const read = readAnnouncements();
      if (displayed.every(version => read.has(version))) return;
      for (const version of displayed) read.add(version);
      try {
        localStorage.setItem(READ_KEY, JSON.stringify([...read]));
      } catch {
        // The dialog remains usable even if the browser cannot persist read state.
      }
    }
  });
}
