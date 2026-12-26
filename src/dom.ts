import { assetPath } from "./assets.js";
export const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function text(tag: string, value: string, className?: string) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

export function bindJsonDialog(name: string, label: string, render: (data: unknown) => Node[],
  auto?: { shouldOpen: () => boolean; onShown: () => void }) {
  const dialog = get<HTMLDialogElement>(`${name}-dialog`);
  const status = get(`${name}-status`);
  const content = get(`${name}-content`);
  let request: Promise<boolean> | undefined;
  let openedManually = false;

  function open() {
    if (dialog.open) return;
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  async function load() {
    status.textContent = `正在读取${label}…`;
    try {
      const response = await fetch(assetPath(`data/${name}.json`), auto ? { cache: "no-cache" } : undefined);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      content.replaceChildren(...render(await response.json()));
      status.textContent = "";
      return true;
    } catch {
      request = undefined;
      status.textContent = `无法读取${label}。请关闭弹窗后重试。`;
      return false;
    }
  }

  get(`open-${name}`).addEventListener("click", async () => {
    openedManually = true;
    open();
    if (await (request ??= load()) && dialog.open) auto?.onShown();
  });

  if (auto) {
    const showIfUnread = () => {
      if (openedManually || !auto.shouldOpen()) return;
      if (document.hidden) {
        document.addEventListener("visibilitychange", showIfUnread, { once: true });
        return;
      }
      const activeDialog = document.querySelector("dialog[open]");
      if (activeDialog) {
        activeDialog.addEventListener("close", showIfUnread, { once: true });
        return;
      }
      open();
      auto.onShown();
    };
    void (request ??= load()).then(loaded => { if (loaded) showIfUnread(); });
  }

  get(`close-${name}`).addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
}
