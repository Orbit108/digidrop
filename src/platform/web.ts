import { enableFieldWindow } from "../field-window.js";
import { bindGmConsole, executeGmCommand } from "../gm-console.js";
import { launch } from "../main.js";
import { SAVE_KEY } from "../save.js";
import { localSession } from "./session.js";

launch({
  enableFieldWindow,
  enableGm: (world, locked, changed) => bindGmConsole(world.config.forms, command => {
    if (locked()) return { ok: false, message: "另一个标签页正在养成，请刷新本页后再执行。" };
    const result = executeGmCommand(world, command);
    if (result.ok && !result.readOnly) changed();
    return result;
  }),
  openSave: async (config, label, report) => localSession(SAVE_KEY, config, label, report)
});
