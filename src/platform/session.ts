import type { GameConfig } from "../config.js";
import { decodeSave } from "../save.js";
import type { Snapshot, World } from "../world.js";
import type { enableFieldWindow } from "../field-window.js";
import type { bindGmConsole } from "../gm-console.js";

export type SaveReason = "auto" | "milestone" | "leave" | "manual";
export type Report = (message: string) => void;

export interface SaveSession {
  key: string;
  snapshot?: Snapshot;
  write: (state: Snapshot, reason: SaveReason) => void;
  // Commit synchronously and stop old-world writes, including pagehide on reload.
  replace: (data: string) => string | undefined;
  checkCloudImport?: (data: string) => Promise<string | undefined>;
  stop?: (message: string) => void;
  bindManager?: (save: () => void, current: () => Snapshot) => void;
}

export interface Platform {
  openSave: (config: GameConfig, label: HTMLElement, report: Report, lock: Report) => Promise<SaveSession>;
  enableFieldWindow?: typeof enableFieldWindow;
  enableGm?: (world: World, locked: () => boolean, changed: () => void) => ReturnType<typeof bindGmConsole>;
}

export function localSession(key: string, config: GameConfig, label: HTMLElement, report: Report,
  status = "进度已保存"): SaveSession {
  let snapshot: Snapshot | undefined;
  let writable = true;
  try {
    const input = localStorage.getItem(key);
    if (input) snapshot = decodeSave(input, config);
  } catch {
    label.textContent = "无法保存";
    report("存档无法读取。本次可继续养成，刷新前请保留旧存档数据。");
    writable = false;
  }
  return {
    key, snapshot,
    replace(data) {
      localStorage.setItem(key, data);
      writable = false;
      return undefined;
    },
    write(state) {
      if (!writable) return;
      try {
        localStorage.setItem(key, JSON.stringify(state));
        label.textContent = status;
      } catch {
        writable = false;
        label.textContent = "无法保存";
        report("当前浏览器无法保存进度。保持此页面打开可继续养成。");
      }
    }
  };
}
