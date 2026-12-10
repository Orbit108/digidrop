import type { Form } from "./config.js";
import { get, text } from "./dom.js";
import { evolutionOptions } from "./evolution.js";
import { drawEvolutionChart } from "./evolution-chart.js";
import type { SpriteAssets } from "./sprites.js";
import { formatData, type World } from "./world.js";

function requirementLabel({ threshold, cost }: { threshold: number; cost: number }) {
  return threshold === cost ? `需要 ${formatData(cost)} 资料`
    : `门槛 ${formatData(threshold)} · 消耗 ${formatData(cost)}`;
}

export class Bestiary {
  private readonly showcaseTab = get<HTMLButtonElement>("showcase-tab");
  private readonly dexTab = get<HTMLButtonElement>("dex-tab");
  private readonly showcase = get("showcase");
  private readonly panel = get("dex");
  private readonly grid = get("dex-grid");
  private readonly count = get("dex-count");
  private readonly dialog = get<HTMLDialogElement>("dex-dialog");
  private readonly body = get("dex-details");
  private readonly cards = new Map<string, HTMLElement>();
  private readonly chartObserver = new ResizeObserver(() => this.paintChart?.());
  private paintChart: (() => void) | undefined;
  private chartMotion: Animation | undefined;
  private rendered = -1;
  private detailRendered = -1;
  private detail: Form | undefined;

  constructor(private readonly world: World, private readonly sprites: SpriteAssets, onTabChange: () => void) {
    const tabs = [this.showcaseTab, this.dexTab];
    const selectTab = (tab: HTMLButtonElement) => {
      if (tab.getAttribute("aria-selected") !== "true") onTabChange();
      this.select(tab);
    };
    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener("click", () => selectTab(tab));
      tab.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[1] : tabs[1 - index];
        selectTab(next);
        next.focus();
      });
    }
    get("close-dex").addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("click", event => {
      if (event.target === this.dialog) this.dialog.close();
    });
    this.dialog.addEventListener("close", () => {
      this.chartMotion?.cancel();
      this.chartMotion = undefined;
      this.detail = undefined;
      this.chartObserver.disconnect();
      this.paintChart = undefined;
    });
  }

  private select(tab: HTMLButtonElement) {
    const showDex = tab === this.dexTab;
    this.showcase.hidden = showDex;
    this.panel.hidden = !showDex;
    this.showcaseTab.setAttribute("aria-selected", String(!showDex));
    this.dexTab.setAttribute("aria-selected", String(showDex));
    this.showcaseTab.tabIndex = showDex ? -1 : 0;
    this.dexTab.tabIndex = showDex ? 0 : -1;
    this.update();
  }

  showShowcase() {
    this.select(this.showcaseTab);
  }

  isUnlocked(id: string) {
    return this.world.state.discovered.includes(id);
  }

  private portrait(form: Form, unlocked: boolean) {
    const picture = this.sprites.portrait(form.frames[0], form, unlocked ? "" : "未激活");
    picture.classList.add("dex-portrait");
    picture.classList.toggle("silhouette", !unlocked);
    return picture;
  }

  update() {
    const discoveries = this.world.state.discovered;
    if (!this.panel.hidden && this.rendered !== discoveries.length) {
      if (!this.cards.size) {
        const cards = document.createDocumentFragment();
        for (const form of this.world.config.forms.values()) {
          const card = text("li", "", "dex-card");
          card.append(this.portrait(form, false));
          this.cards.set(form.id, card);
          cards.append(card);
        }
        this.grid.replaceChildren(cards);
      }
      for (const id of discoveries.slice(Math.max(0, this.rendered))) {
        const form = this.world.config.forms.get(id);
        const card = this.cards.get(id);
        if (form && card) {
          const button = this.formButton(form);
          button.append(this.portrait(form, true), text("span", form.name));
          card.replaceChildren(button);
        }
      }
      const unlocked = discoveries.filter(id => this.cards.has(id)).length;
      this.count.textContent = `已激活 ${unlocked} / ${this.cards.size}`;
      this.rendered = discoveries.length;
    }
    if (this.dialog.open && this.detail && !this.chartMotion && this.detailRendered !== discoveries.length) {
      this.renderDetails(this.detail);
    }
  }

  branches(options: ReturnType<typeof evolutionOptions>) {
    return options.map(option => {
      const item = text("li", "", "dex-branch");
      if (!this.isUnlocked(option.target.id)) {
        item.append(this.portrait(option.target, false));
        return { item };
      }
      const button = this.formButton(option.target);
      const info = document.createElement("span");
      const targetDp = option.target.dp === null ? "—" : formatData(option.target.dp);
      info.append(text("strong", option.target.name), text("small", `基础 DP ${targetDp}`), text("small", requirementLabel(option)));
      button.append(this.portrait(option.target, true), info);
      item.append(button);
      return { item, threshold: option.threshold };
    });
  }

  private formButton(form: Form, fromChart = false) {
    const button = document.createElement("button");
    button.type = "button";
    const label = this.isUnlocked(form.id) ? `查看${form.name}的进化图谱` : "查看未激活形态的进化分支";
    button.setAttribute("aria-label", label);
    if (!fromChart) button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => {
      if (!fromChart && !this.isUnlocked(form.id)) return;
      if (fromChart) this.panChart(form, button);
      else this.openDetails(form);
    });
    return button;
  }

  private openDetails(form: Form, reveal = false) {
    this.detail = form;
    const viewport = this.renderDetails(form, true);
    if (!this.dialog.open) this.dialog.showModal();
    else viewport.focus({ preventScroll: true });
    if (reveal) viewport.classList.add("evolution-reveal");
  }

  private panChart(form: Form, button: HTMLButtonElement) {
    if (!this.dialog.open) return;
    const viewport = button.closest<HTMLElement>(".evolution-viewport");
    const board = button.closest<HTMLElement>(".evolution-board");
    if (!viewport || !board || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.chartMotion?.cancel();
      this.chartMotion = undefined;
      this.openDetails(form);
      return;
    }

    const point = button.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    const dx = view.left + viewport.clientLeft + viewport.clientWidth / 2 - (point.left + point.width / 2);
    const dy = view.top + viewport.clientTop + viewport.clientHeight / 2 - (point.top + point.height / 2);
    const transform = getComputedStyle(board).transform;
    const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
    this.chartMotion?.cancel();
    viewport.classList.remove("evolution-reveal");
    board.querySelector(".evolution-moving-target")?.classList.remove("evolution-moving-target");
    button.classList.add("evolution-moving-target");
    board.classList.add("evolution-panning");
    const motion = board.animate([
      { transform: `translate(${matrix.m41}px, ${matrix.m42}px)` },
      { transform: `translate(${matrix.m41 + dx}px, ${matrix.m42 + dy}px)` }
    ], { duration: 260, easing: "cubic-bezier(.22, .7, .25, 1)", fill: "forwards" });
    this.chartMotion = motion;
    motion.onfinish = () => {
      if (this.chartMotion !== motion) return;
      this.chartMotion = undefined;
      if (this.dialog.open && board.isConnected) this.openDetails(form, true);
    };
  }

  private renderDetails(form: Form, recenter = false) {
    this.detailRendered = this.world.state.discovered.length;
    const focusUnlocked = this.isUnlocked(form.id);
    const previous = this.body.querySelector<HTMLElement>(".evolution-viewport");
    const scrollTop = previous?.scrollTop ?? 0;
    const restoreFocus = previous?.contains(document.activeElement);
    const identity = text("div", "", "dex-identity");
    const config = this.world.config;
    identity.append(this.portrait(form, focusUnlocked));
    if (focusUnlocked) {
      const identityText = document.createElement("div");
      const attr = form.attribute ? config.settings.combat.attributes[form.attribute].label : "";
      identityText.append(text("strong", form.stageName), text("span", [attr, form.dp === null ? "" : `基础 DP ${formatData(form.dp)}`].filter(Boolean).join(" · "), "form-meta"));
      identity.append(identityText);
    }
    const outgoing = new Map((focusUnlocked ? evolutionOptions(config, form) : []).map(option => [option.target.id, option]));
    const { viewport, paintConnectors } = drawEvolutionChart(config.forms, form.id, (node, level) => {
      const unlocked = this.isUnlocked(node.id);
      const selected = level === 0;
      const tile = selected ? document.createElement("div") : this.formButton(node, true);
      tile.append(this.portrait(node, unlocked));
      if (selected) tile.setAttribute("aria-current", "true");
      if (unlocked) {
        tile.append(text("strong", node.name));
        if (focusUnlocked && !selected) {
          const option = level > 0 ? outgoing.get(node.id) :
            evolutionOptions(config, node).find(candidate => candidate.target.id === form.id);
          if (option) tile.append(text("small", requirementLabel(option)));
        }
      } else tile.classList.add("evolution-node-locked");
      return tile;
    });
    this.chartObserver.disconnect();
    const direction = text("p", "点击节点切换显示", "evolution-direction");
    if (focusUnlocked && form.artProvider) direction.append(text("span", `由${form.artProvider}提供`, "evolution-credit"));
    this.body.replaceChildren(identity, direction, viewport);
    this.paintChart = paintConnectors;
    this.chartObserver.observe(viewport);
    if (recenter) {
      const center = () => {
        if (!viewport.isConnected || !this.dialog.open) return;
        viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
        paintConnectors();
      };
      if (this.dialog.open) center();
      else requestAnimationFrame(center);
    } else if (previous) {
      viewport.scrollTop = scrollTop;
      paintConnectors();
      if (restoreFocus) viewport.focus({ preventScroll: true });
    }
    return viewport;
  }
}
