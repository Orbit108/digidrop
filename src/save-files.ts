import { get, text } from "./dom.js";
import type { SaveSession } from "./platform/session.js";
import { levelProgress } from "./progression.js";
import { decodeSave } from "./save.js";
import type { Snapshot, World } from "./world.js";

export function saveFile(state: Snapshot) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return new File([JSON.stringify(state)], `Digidrop-${stamp}.json`, { type: "application/json" });
}

export function bindSaveFiles(world: World, session: SaveSession, locked: () => boolean) {
  const dialog = get<HTMLDialogElement>("save-dialog");
  const open = get<HTMLButtonElement>("open-save");
  const pick = get<HTMLButtonElement>("save-import");
  const input = get<HTMLInputElement>("save-file");
  const confirm = get<HTMLButtonElement>("save-confirm");
  const feedback = get("save-feedback");
  let request = 0;
  let pending: string | undefined;

  function message(value: string, error = false) {
    feedback.classList.toggle("error", error);
    feedback.textContent = value;
    if (value) feedback.scrollIntoView({ block: "nearest" });
  }

  function reset() {
    request++;
    pending = undefined;
    pick.disabled = false;
    get("save-options").hidden = false;
    get("save-preview").hidden = true;
    message("");
  }

  open.disabled = false;
  open.onclick = () => {
    reset();
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  get("save-close").onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  dialog.onclose = reset;
  get("save-cancel").onclick = () => {
    reset();
    pick.focus();
  };

  get("save-download").onclick = () => {
    const link = document.createElement("a");
    try {
      const file = saveFile(world.state);
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      dialog.append(link);
      link.click();
      message("已请求下载，请在浏览器的下载记录中确认。");
    } catch {
      message("无法下载存档，请检查浏览器的下载权限。", true);
    } finally {
      link.remove();
      if (link.href) setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
  };

  function compare(state: Snapshot) {
    const summary = (s: Snapshot) => [
      levelProgress(s.experience, world.config.settings.progression).level,
      s.experience, s.entities.length, s.discovered.length, s.showcase.length
    ];
    const before = summary(world.state);
    const after = summary(state);
    get("save-comparison").replaceChildren(...["等级", "总经验", "场上个体", "图鉴", "展示栏"].map((label, i) => {
      const row = document.createElement("tr");
      row.append(text("th", label), text("td", String(before[i])), text("td", String(after[i])));
      return row;
    }));
    get("save-overwrite").textContent = "确认后将覆盖当前进度并刷新页面，建议先下载备份。"
      + (session.checkCloudImport ? "新进度会同步到当前 B 站账号，覆盖原云存档。" : "");
    get("save-options").hidden = true;
    get("save-preview").hidden = false;
    dialog.scrollTop = 0;
    get("save-cancel").focus({ preventScroll: true });
  }

  const lockWarning = "进度已在其他页面或设备上更新，请刷新后再导入。";
  pick.onclick = () => {
    if (locked()) return message(lockWarning, true);
    input.click();
  };
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) return message("文件超过 16 MiB，请选择 Digidrop 存档。", true);
    const id = ++request;
    pick.disabled = true;
    message("正在检查存档…");
    try {
      const state = decodeSave(await file.text(), world.config);
      const data = JSON.stringify(state);
      const issue = await session.checkCloudImport?.(data);
      if (id !== request || !dialog.open) return;
      if (issue || locked()) return message(issue || lockWarning, true);
      pending = data;
      message("");
      get("save-filename").textContent = file.name;
      compare(state);
    } catch {
      if (id === request) message("无法读取或识别此存档，请选择兼容的 Digidrop 存档文件。当前进度未更改。", true);
    } finally {
      if (id === request) pick.disabled = false;
    }
  };
  confirm.onclick = () => {
    if (!pending) return;
    if (locked()) return message(lockWarning, true);
    try {
      const issue = session.replace(pending);
      if (issue) return message(issue, true);
    } catch {
      return message("导入失败，请检查本机存储空间和浏览器权限。当前进度未更改。", true);
    }
    confirm.disabled = true;
    message("已导入存档，正在刷新…");
    location.reload();
  };
}
