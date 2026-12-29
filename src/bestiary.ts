import type { DigimonProfile, Form, JogressEvolution } from "./config.js";
import { get, text } from "./dom.js";
import { evolutionBranches, evolutionOptions } from "./evolution.js";
import { drawEvolutionChart } from "./evolution-chart.js";
import type { SpriteAssets } from "./sprites.js";
import { formatData, type World } from "./world.js";

export class Bestiary {
  private readonly showcaseTab = get<HTMLButtonElement>("showcase-tab");
  private readonly dexTab = get<HTMLButtonElement>("dex-tab");
  private readonly showcase = get("showcase");
  private readonly panel = get("dex");
  private readonly stage = get<HTMLSelectElement>("dex-stage");
  private readonly attribute = get<HTMLSelectElement>("dex-attribute");
  private readonly reset = get<HTMLButtonElement>("dex-reset");
  private readonly empty = get("dex-empty");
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

  constructor(private readonly world: World, private readonly sprites: SpriteAssets,
    private readonly profiles: Readonly<Record<string, DigimonProfile>>, onTabChange: () => void) {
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
    const forms = [...world.config.forms.values()];
    for (const stage of new Set(forms.map(form => form.stageName))) {
      this.stage.add(new Option(stage, stage));
    }
    for (const attribute of new Set(forms.map(form => form.attribute))) {
      const label = attribute === null ? "未标注" : world.config.settings.combat.attributes[attribute].label;
      this.attribute.add(new Option(label, String(attribute)));
    }
    const applyFilters = () => {
      this.filterCards();
      this.grid.scrollTop = 0;
    };
    this.stage.addEventListener("change", applyFilters);
    this.attribute.addEventListener("change", applyFilters);
    this.reset.addEventListener("click", () => {
      this.stage.value = this.attribute.value = "";
      applyFilters();
    });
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

  private filterCards() {
    const stage = this.stage.value;
    const attribute = this.attribute.value;
    const discovered = new Set(this.world.state.discovered);
    let total = 0;
    let unlocked = 0;
    for (const [id, card] of this.cards) {
      const form = this.world.config.forms.get(id)!;
      const matches = (!stage || form.stageName === stage) && (!attribute || String(form.attribute) === attribute);
      card.toggleAttribute("hidden", !matches);
      if (!matches) continue;
      total++;
      if (discovered.has(id)) unlocked++;
    }
    this.reset.disabled = !stage && !attribute;
    this.empty.hidden = total > 0;
    this.count.textContent = `已激活 ${unlocked} / ${total}`;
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
      this.filterCards();
      this.rendered = discoveries.length;
    }
    if (this.dialog.open && this.detail && !this.chartMotion && this.detailRendered !== discoveries.length) {
      this.renderDetails(this.detail);
    }
  }

  private jogressHint(recipe: JogressEvolution, compact = false) {
    const name = (id: string) => this.isUnlocked(id) ? this.world.config.forms.get(id)!.name : "未激活搭档";
    const [first, second] = recipe.materials;
    const sign = recipe.firstData === "greater" ? ">" : "≥";
    const comparison = `${name(first.formId)} ${sign} ${name(second.formId)}`;
    return compact ? `联展资料\n${comparison}` : `交战时的数码资料 · ${comparison}`;
  }

  branches(options: ReturnType<typeof evolutionBranches>) {
    return options.map(option => {
      const item = text("li", "", "dex-branch");
      const unlocked = this.isUnlocked(option.target.id);
      const content = unlocked ? this.formButton(option.target) : item;
      const partner = option.partner;
      const encounter = !partner ? "" : option.recipe.firstData ? this.jogressHint(option.recipe)
        : `与${this.isUnlocked(partner.id) ? partner.name : "未激活搭档"}交战`;
      const condition = option.armor ? `使用${option.armor}装甲` : partner ? encounter
        : `数码资料 > ${formatData(option.threshold)}`;
      content.append(this.portrait(option.target, unlocked));
      if (unlocked || partner || option.armor) {
        const info = document.createElement("span");
        info.append(text("strong", unlocked ? option.target.name : option.armor ? "装甲进化" : "联展进化"));
        if (unlocked && option.target.dp !== null) info.append(text("small", `基础 DP ${formatData(option.target.dp)}`));
        if (partner) {
          item.classList.add("dex-branch-jogress");
          info.append(text("small", unlocked ? `联展 · ${encounter}` : encounter));
        }
        content.append(info);
      }
      if (!partner) content.append(text("span", condition, "branch-condition"));
      if (unlocked) {
        content.setAttribute("aria-description", partner ? `联展进化，${encounter}` : condition);
        item.append(content);
      }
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

  private profilePanel(form: Form) {
    const profile = this.profiles[form.id];
    const panel = document.createElement("details");
    panel.className = "evolution-profile";
    panel.open = this.body.querySelector<HTMLDetailsElement>(".evolution-profile")?.open ?? true;
    panel.setAttribute("aria-label", form.name + "的详情");
    const header = document.createElement("summary");
    const screen = text("span", "", "profile-screen");
    screen.append(this.sprites.portrait(form.frames[0], form, "", "icon"));
    const identity = text("span", "", "profile-identity");
    identity.append(text("strong", form.name), text("span", form.id, "profile-id"));
    header.append(screen, identity);
    const body = text("div", "", "profile-body");
    const facts = document.createElement("dl");
    const entries = [["等级", profile.level], ["类型", profile.type], ["属性", profile.attribute]];
    if (form.dp !== null) entries.push(["基础 DP", formatData(form.dp)]);
    for (const [label, value] of entries) {
      const fact = document.createElement("div");
      fact.append(text("dt", label), text("dd", value));
      facts.append(fact);
    }
    body.append(facts, text("h3", "必杀技"), text("p", profile.moves.join("、") || "未标注", "profile-moves"),
      text("h3", "简介"), text("p", profile.summary));
    if (form.artProvider) {
      const credit = text("small", "像素图由", "profile-credit");
      credit.append(text("strong", form.artProvider), "提供");
      body.append(credit);
    }
    if (profile.source) {
      const link = document.createElement("a");
      link.href = profile.source;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "官方图鉴 ↗";
      body.append(link);
    }
    panel.append(header, body);
    return panel;
  }

  private renderDetails(form: Form, recenter = false) {
    this.detailRendered = this.world.state.discovered.length;
    const focusUnlocked = this.isUnlocked(form.id);
    const previous = this.body.querySelector<HTMLElement>(".evolution-viewport");
    const scrollTop = previous?.scrollTop ?? 0;
    const restoreFocus = previous?.contains(document.activeElement);
    const config = this.world.config;
    const jointRoutes = config.jogressEvolutions;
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
          if (option) tile.append(text("small", `需要 ${formatData(option.threshold)} 资料`));
          const armor = level > 0 ? node.armor : form.armor;
          if (armor) tile.append(text("small", `使用${armor}装甲`));
          const sourceId = level > 0 ? form.id : node.id;
          const targetId = level > 0 ? node.id : form.id;
          const recipe = jointRoutes.find(route => route.target === targetId && route.materials.some(material => material.formId === sourceId));
          if (recipe?.firstData) {
            tile.classList.add("evolution-data-rule");
            tile.append(text("small", this.jogressHint(recipe, true)));
          } else if (recipe) {
            const index = recipe.materials.findIndex(material => material.formId === sourceId);
            const partner = config.forms.get(recipe.materials[1 - index].formId)!;
            tile.append(text("small", `联展 · 与${this.isUnlocked(partner.id) ? partner.name : "未激活搭档"}交战`));
          }
        }
      } else tile.classList.add("evolution-node-locked");
      return tile;
    }, jointRoutes);
    this.chartObserver.disconnect();
    this.body.replaceChildren(viewport, ...(focusUnlocked ? [this.profilePanel(form)] : []));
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
