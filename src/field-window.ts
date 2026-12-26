import { assetPath } from "./assets.js";
import { get } from "./dom.js";

interface DocumentPiP {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

export function enableFieldWindow(overlays: HTMLElement[], onMove: (host: Window) => void, report: (message: string) => void) {
  const field = get("habitat");
  const viewport = get("viewport");
  const mask = get("detached-screen");
  const button = get<HTMLButtonElement>("field-window");
  const pip = (window as Window & { documentPictureInPicture?: DocumentPiP }).documentPictureInPicture;
  let floating: Window | undefined;

  function setDetached(detached: boolean) {
    const buttonHost = detached ? mask : viewport;
    buttonHost.append(button);
    mask.hidden = !detached;
    button.toggleAttribute("data-detached", detached);
    button.title = detached ? "收回数码牧场" : "弹出数码牧场";
    button.setAttribute("aria-label", button.title);
  }

  function restore() {
    if (!floating) return;
    floating = undefined;
    mask.before(viewport);
    document.body.append(...overlays);
    setDetached(false);
    onMove(window);
  }

  button.disabled = false;
  button.addEventListener("click", async () => {
    if (floating) {
      floating.close();
      restore();
      return;
    }
    button.disabled = true;
    try {
      const child = pip
        ? await pip.requestWindow({ width: 520, height: 470 })
        : window.open("", "_blank", "popup,width=520,height=470");
      if (!child || child.closed) throw new Error();
      floating = child;
      child.addEventListener("pagehide", () => {
        if (floating === child) restore();
      }, { once: true });
      const doc = child.document;
      doc.title = `${document.title} · 数码牧场`;
      doc.documentElement.lang = document.documentElement.lang;
      const base = doc.createElement("base");
      base.href = document.baseURI;
      const css = doc.createElement("link");
      css.rel = "stylesheet";
      css.href = new URL(assetPath("style.css"), document.baseURI).href;
      doc.head.append(base, css);
      const meta = doc.createElement("meta");
      meta.name = "viewport";
      meta.content = "width=device-width, initial-scale=1";
      doc.head.append(meta);
      doc.body.className = "floating-field";
      const panel = field.cloneNode(false) as HTMLElement;
      const heading = field.querySelector(".field-heading")!.cloneNode(true) as HTMLElement;
      const title = doc.createElement("strong");
      title.textContent = heading.querySelector("#pasture-switch")!.getAttribute("aria-label");
      heading.querySelector(".field-modes")!.replaceWith(title);
      panel.removeAttribute("aria-labelledby");
      panel.setAttribute("aria-label", title.textContent!);
      delete panel.dataset.mode;
      setDetached(true);
      panel.append(heading, viewport, field.querySelector(".controls")!.cloneNode(true));
      doc.body.append(panel, ...overlays);
      onMove(child);
    } catch {
      floating?.close();
      restore();
      report("未能打开数码牧场小窗，请检查浏览器的小窗或弹窗权限后重试。");
    } finally {
      button.disabled = false;
    }
  });
  window.addEventListener("pagehide", () => floating?.close());
}
