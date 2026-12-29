import type { GameConfig } from "./config.js";
import { text } from "./dom.js";
import type { SpriteAssets } from "./sprites.js";
import { clamp, formatData, type ShowcaseEntry } from "./world.js";

export function renderIndividual(config: GameConfig, sprites: SpriteAssets, container: HTMLElement,
  individual: Omit<ShowcaseEntry, "id" | "history">,
  actions: { besideName?: HTMLButtonElement; trailing?: HTMLButtonElement } = {}) {
  const form = config.forms.get(individual.formId);
  const identity = text("div", "", "identity");
  const screen = text("span", "", "profile-screen");
  screen.append(sprites.portrait(individual.frame, form, "", "icon"));
  const name = document.createElement("div");
  const attribute = form?.attribute ? config.settings.combat.attributes[form.attribute].label :
    form?.dp === null ? "自然成长" : "";
  const metadata = [form?.stageName ?? individual.stageName, attribute].filter(Boolean).join(" · ");
  const title = text("strong", individual.name);
  if (actions.besideName) title.append(actions.besideName);
  name.append(title, text("span", metadata, "form-meta"));
  if (form?.dp != null) name.append(text("span", `基础 DP ${formatData(form.dp)}`, "form-meta"));
  identity.append(screen, name);
  if (actions.trailing) identity.append(actions.trailing);

  const stats = document.createElement("dl");
  stats.className = "form-stats";
  const [dpValue, dataValue] = ["战斗 DP", "数码资料"].map(label => {
    const item = document.createElement("div");
    const value = document.createElement("dd");
    item.append(text("dt", label), value);
    stats.append(item);
    return value;
  });

  const skills = text("section", "", "individual-skills");
  skills.append(text("h3", "技能"));
  if (form?.skills.length) {
    const list = document.createElement("ul");
    list.append(...form.skills.map(skill => text("li", skill.name)));
    const passive = form.arenaPassive;
    if (passive) list.append(text("li", passive.name + "（被动）"));
    skills.append(list);
  } else {
    skills.append(text("p", "暂无技能记录。", "muted"));
  }
  container.replaceChildren(identity, stats, skills);
  let lastDp: number | null | undefined;
  let lastData: number | undefined;
  function updateStats(dp: number | null, data: number) {
    if (dp !== lastDp) {
      dpValue.textContent = dp === null ? "—" : formatData(dp);
      lastDp = dp;
    }
    if (data !== lastData) {
      dataValue.textContent = formatData(data);
      lastData = data;
    }
  }
  updateStats(individual.dp, individual.data);
  return updateStats;
}

export function positionInspection(popup: HTMLElement, anchor: Pick<DOMRect, "left" | "right" | "top" | "bottom">) {
  const { clientWidth, clientHeight } = popup.ownerDocument.documentElement;
  const margin = 12;
  const gap = 10;
  const width = popup.offsetWidth;
  const height = popup.offsetHeight;
  let x = anchor.right + gap;
  let y = (anchor.top + anchor.bottom - height) / 2;
  if (x + width > clientWidth - margin) {
    x = anchor.left - gap - width;
    if (x < margin) {
      x = (anchor.left + anchor.right - width) / 2;
      const below = anchor.bottom + gap;
      const above = anchor.top - gap;
      y = below + height <= clientHeight - margin || clientHeight - below >= above ? below : above - height;
    }
  }
  x = clamp(x, margin, Math.max(margin, clientWidth - width - margin));
  y = clamp(y, margin, Math.max(margin, clientHeight - height - margin));
  popup.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
