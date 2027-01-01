import { text } from "../../dom.js";
import { launch } from "../../main.js";
import { decodeSave } from "../../save.js";
import { localSession, type Platform, type SaveSession } from "../session.js";
import { explainError, ToyCloud, type ToySDK } from "./cloud.js";
import { isToyPreview, SaveManager } from "./manager.js";

async function loadSDK() {
  const host = window as Window & { toy?: ToySDK };
  if (host.toy || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return host.toy;
  await new Promise<void>(resolve => {
    const script = document.createElement("script");
    const timer = setTimeout(resolve, 6000);
    script.onload = script.onerror = () => { clearTimeout(timer); resolve(); };
    script.src = "https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js";
    document.head.append(script);
  });
  return host.toy;
}

const openSave: Platform["openSave"] = async (config, label, report, lock) => {
  const preview = isToyPreview(location.pathname);
  const manager = new SaveManager(label, preview);
  const read = (data: string) => decodeSave(data, config);

  async function choose(local: string, remote: string): Promise<"local" | "remote"> {
    const dialog = document.createElement("dialog");
    dialog.className = "toy-conflict";
    dialog.setAttribute("aria-label", "选择要继续的存档");
    dialog.append(text("h2", "两份进度不同"), text("p", "请选择要继续的牧场。下次同步会将所选进度保存到云端。"));
    for (const [value, title, data] of [["remote", "云端", remote], ["local", "本机", local]]) {
      const state = read(data);
      const choice = document.createElement("button");
      choice.type = "button";
      choice.textContent = `${title} · ${state.experience} XP · 图鉴 ${state.discovered.length} · 展示 ${state.showcase.length}`;
      choice.onclick = () => dialog.close(value);
      dialog.append(choice);
    }
    document.body.append(dialog);
    dialog.oncancel = event => event.preventDefault();
    dialog.showModal();
    await new Promise<void>(resolve => { dialog.onclose = () => resolve(); });
    dialog.remove();
    return dialog.returnValue === "local" ? "local" : "remote";
  }

  function local(detail: string): SaveSession {
    const key = preview ? "digidrop.toy.preview" : "digidrop.toy.guest";
    const mode = preview ? "预览存档" : "访客存档";
    manager.status(mode, detail);
    if (detail) report(detail + " 当前使用独立访客存档，仅保存在本机。");
    const session = localSession(key, config, label, report, mode + " · 已保存");
    return {
      ...session,
      bindManager: (save, current) => manager.bind(save, current),
      stop: message => manager.stop(message)
    };
  }

  // Preview must never initialize an account slot, even when a signed-in SDK is present.
  if (preview) return local("");
  manager.status("读取云存档…");
  const sdk = await loadSDK();
  if (!sdk) return local("未能加载 B 站 Toy SDK。");
  if (typeof sdk.getCloudStorage !== "function" || typeof sdk.setCloudStorage !== "function")
    return local("当前 SDK 不支持云存档，请尝试更新 B 站客户端。");
  if (typeof CompressionStream !== "function" || typeof DecompressionStream !== "function"
      || typeof crypto.randomUUID !== "function") return local("当前浏览器缺少云存档所需功能，请更新客户端。");
  try {
    const cloud = await ToyCloud.open(sdk, localStorage, {
      validate: read, status: (message, detail) => manager.status(message, detail), choose, lock
    });
    return {
      key: cloud.key,
      snapshot: cloud.data === undefined ? undefined : read(cloud.data),
      write: (state, reason) => { void cloud.save(JSON.stringify(state), reason); },
      checkCloudImport: data => cloud.checkImport(data),
      replace: data => cloud.replace(data),
      bindManager: (save, current) => manager.bind(save, current, cloud),
      stop: message => { cloud.stop(); manager.stop(message); }
    };
  } catch (error) {
    return local(explainError(error));
  }
};

launch({ openSave });
