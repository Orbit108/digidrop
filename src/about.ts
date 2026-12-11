import { bindJsonDialog, text } from "./dom.js";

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
  bindJsonDialog("about", "关于说明", sections => {
    if (!Array.isArray(sections) || !sections.length || !sections.every(isAboutSection)) {
      throw new Error("关于文档格式无效");
    }
    return sections.map(({ heading, paragraphs }) => {
      const section = document.createElement("section");
      section.append(text("h3", heading), ...paragraphs.map(paragraph => text("p", paragraph)));
      return section;
    });
  });
}
