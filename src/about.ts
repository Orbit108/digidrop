import { get, text } from "./dom.js";

interface AboutSection {
  heading: string;
  paragraphs: string[];
}

function isAboutSection(value: unknown): value is AboutSection {
  if (!value || typeof value !== "object") return false;
  const { heading, paragraphs } = value as Partial<AboutSection>;
  return typeof heading === "string" && !!heading.trim() && Array.isArray(paragraphs)
    && paragraphs.length > 0 && paragraphs.every(paragraph => typeof paragraph === "string" && !!paragraph.trim());
}

export function bindAbout() {
  const dialog = get<HTMLDialogElement>("about-dialog");
  const status = get("about-status");
  const content = get("about-content");
  let requested = false;

  get("open-about").addEventListener("click", async () => {
    dialog.showModal();
    dialog.scrollTop = 0;
    if (requested) return;
    requested = true;
    status.textContent = "正在读取说明…";
    try {
      const response = await fetch("./data/about.json");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const sections: unknown = await response.json();
      if (!Array.isArray(sections) || !sections.length || !sections.every(isAboutSection)) {
        throw new Error("关于文档格式无效");
      }
      content.replaceChildren(...sections.map(({ heading, paragraphs }) => {
        const section = document.createElement("section");
        section.append(text("h3", heading), ...paragraphs.map(paragraph => text("p", paragraph)));
        return section;
      }));
      status.textContent = "";
    } catch {
      requested = false;
      status.textContent = "无法读取关于说明。请关闭弹窗后重试。";
    }
  });
  get("close-about").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
}
