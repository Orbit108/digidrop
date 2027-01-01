import { assetPath } from "./assets.js";
import { armorAt } from "./armor-effects.js";
import { armorTarget, type Armor } from "./armor.js";
import { bindAbout } from "./about.js";
import { bindAnnouncements } from "./announcements.js";
import { bindPastureLog } from "./pasture-log.js";
import { bindRift } from "./rift-ui.js";
import { bindArena } from "./arena-ui.js";
import { encodeArenaEntry } from "./arena-code.js";
import { Bestiary } from "./bestiary.js";
import { spriteScaleForData } from "./body-size.js";
import { loadConfig, type Form } from "./config.js";
import { get, text } from "./dom.js";
import { evolutionBranches } from "./evolution.js";
import type { Platform, SaveReason } from "./platform/session.js";
import { positionInspection, renderIndividual } from "./individual.js";
import { jogressPhase } from "./field-effects.js";
import { Renderer } from "./renderer.js";
import { bindSaveFiles } from "./save-files.js";
import { SimulationClock } from "./simulation-clock.js";
import { SoundEffects } from "./sound.js";
import { SpriteAssets } from "./sprites.js";
import { clamp, formatData, World, type Creature, type Entity, type FormPortrait, type Point, type ShowcaseEntry } from "./world.js";

type Placement = "egg" | "meat";
const VOLUME_KEY = "digidrop.volume";
const channels = ["music", "effects"] as const;

function readVolumes(music: number, effects: number) {
  const levels = { music: Math.round(music * 100), effects: Math.round(effects * 100) };
  try {
    const saved = JSON.parse(localStorage.getItem(VOLUME_KEY) ?? "null");
    for (const channel of channels) {
      const value = saved?.[channel];
      if (Number.isInteger(value) && value >= 0 && value <= 100) levels[channel] = value;
    }
  } catch {
    // Keep the configured levels if storage is unavailable.
  }
  return levels;
}

function fieldControls(doc: Document) {
  return {
    spawn: doc.querySelector<HTMLButtonElement>("#spawn")!,
    dropMeat: doc.querySelector<HTMLButtonElement>("#drop-meat")!,
    dropMeatLabel: doc.getElementById("drop-meat-label")!,
    pause: doc.querySelector<HTMLButtonElement>("#pause")!,
    volumeButton: doc.getElementById("volume-button")!,
    music: doc.querySelector<HTMLInputElement>("#music-volume")!,
    effects: doc.querySelector<HTMLInputElement>("#effects-volume")!,
    rebirth: doc.querySelector<HTMLInputElement>("#rebirth-on-defeat")!,
    session: doc.getElementById("session")!,
    dropZone: doc.getElementById("drop-zone")!,
    creatureCount: doc.getElementById("creature-count")!,
    eggCount: doc.getElementById("egg-count")!,
    capacity: doc.getElementById("capacity")!,
    usedCapacity: doc.getElementById("used-capacity")!,
    totalCapacity: doc.getElementById("total-capacity")!
  };
}

const notice = get("notice");
function report(message: string) {
  notice.textContent = message;
  notice.hidden = false;
}

async function start(platform: Platform) {
  const config = await loadConfig();
  const session = await platform.openSave(config, get("saved"), report, lock);
  const world = new World(config, crypto.getRandomValues(new Uint32Array(1))[0], session.snapshot);
  let fieldHost: Window = window;
  const allHidden = () => document.hidden && fieldHost.document.hidden;
  const evolutionDuration = world.ticks(config.settings.evolution.durationSeconds);
  const armorDuration = world.ticks(config.settings.relic.riseSeconds) + evolutionDuration;
  const revealDuration = world.ticks(config.settings.presentation.effectSeconds);
  const sound = new SoundEffects(config.settings.sound, {
    chargeSeconds: evolutionDuration / world.state.tickRate,
    armorChargeSeconds: armorDuration / world.state.tickRate,
    revealSeconds: revealDuration / world.state.tickRate
  }, world.state.events.at(-1)?.id, allHidden);
  const levels = readVolumes(config.settings.sound.music.volume, config.settings.sound.volume);
  sound.setVolumes(levels.music / 100, levels.effects / 100);
  const sprites = new SpriteAssets(config.settings.presentation);
  const bestiary = new Bestiary(world, sprites, config.profiles, () => sound.play("toggle"));
  const canvas = get<HTMLCanvasElement>("field");
  const arenaPanel = get("arena-panel");
  const renderer = new Renderer(canvas, world, sprites);
  const pastureLog = bindPastureLog(world);
  const { energy, field, simulation, presentation } = config.settings;
  const clock = new SimulationClock(simulation.ticksPerSecond);
  const stepWorld = world.step.bind(world);
  const mainControls = fieldControls(document);
  const panels = [mainControls];
  const meatCooldownDuration = world.ticks(config.settings.food.cooldownSeconds);
  get<HTMLImageElement>("meat-icon").src = assetPath(config.settings.food.sprite);
  mainControls.dropMeat.title = `每块肉提供 ${formatData(config.settings.food.data)} 数码资料`;
  const empty = get("empty");
  const layer = get("paused-layer");
  const totalEnergy = get("energy");
  const levelLabel = get("pasture-level");
  const experience = get<HTMLProgressElement>("pasture-xp");
  const experienceCount = get("pasture-xp-count");
  const fieldCountDigits = String(Math.max(field.capacity, world.usedCapacity)).length;
  get("field-status").style.setProperty("--field-count-width", `${fieldCountDigits}ch`);
  const inspection = get("inspection");
  const inspectionPopup = get("inspection-popup");
  const favoriteButton = get<HTMLButtonElement>("favorite-creature");
  const recycleButton = get<HTMLButtonElement>("recycle-creature");
  const recycleDialog = get<HTMLDialogElement>("recycle-dialog");
  const recycleMessage = get("recycle-message");
  const recycleStatus = get("recycle-status");
  const confirmRecycle = get<HTMLButtonElement>("confirm-recycle");
  const showcaseList = get("showcase-list");
  const showcaseCount = get("showcase-count");
  const showcaseEmpty = get("showcase-empty");
  const showcaseHint = get("showcase-hint");
  const pastureHint = `拖回养成区 · 消耗 ${energy.eggCost} 点能量`;
  const historyDialog = get<HTMLDialogElement>("history-dialog");
  const showcaseDetails = get("showcase-details");
  const historyList = get("history-list");
  const historyNote = get("history-note");
  const showcaseShare = get("showcase-share");
  const showcaseCode = get<HTMLInputElement>("showcase-code");
  const showcaseCopy = get<HTMLButtonElement>("showcase-copy");
  const showcaseReturn = get<HTMLButtonElement>("showcase-return");
  const returnStatus = get("showcase-return-status");
  const returnMessages = {
    full: "养成容量已满，请先腾出位置。",
    energy: `能量不足，需要 ${energy.eggCost} 点能量。`,
    unavailable: "当前版本没有这个形态，已保留在展示栏。"
  };
  let openEntry: { entry: ShowcaseEntry; card: HTMLElement } | undefined;
  showcaseCode.addEventListener("click", () => showcaseCode.select());
  showcaseCopy.addEventListener("click", async () => {
    const code = showcaseCode.value;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      if (showcaseCode.value === code) showcaseCopy.textContent = "已复制";
    } catch {
      if (!historyDialog.open || showcaseCode.value !== code) return;
      showcaseCode.focus();
      showcaseCode.select();
      showcaseCopy.textContent = "请手动复制";
    }
  });
  const dragPreview = get("drag-preview");
  const dragImage = dragPreview.querySelector("img")!;
  const dragLabel = dragPreview.querySelector("span")!;
  const energyToast = get("energy-toast");
  let energyToastTimeout: number | undefined;
  let selected: number | undefined;
  let recycleRequest: { id: number; formId: string } | undefined;
  let fieldPlacement: Placement = "egg";
  let manualPause = false;
  let otherTab = false;
  let active = false;
  let frame: number | undefined;
  let frameHost: Window = window;
  let backgroundTimer: number | undefined;
  let lastSavedEvent = world.state.events.at(-1)?.id;
  let lastSave = world.state.tick;
  let inspectedId: number | undefined;
  let inspectionView: {
    formId: string;
    evolution: HTMLElement;
    updateStats: ReturnType<typeof renderIndividual>;
    target?: string;
    discoveries?: number;
    data?: number;
    updateEvolution?: (data: number) => void;
  } | undefined;
  let shownEntries = 0;
  let suppressCardClick = false;
  let pointer: {
    id: number; entity?: Entity; x: number; y: number; canceledTap: boolean;
    armor?: Armor;
    source?: { entry: ShowcaseEntry; button: HTMLButtonElement; card: HTMLElement };
  } | undefined;

  function save(reason: SaveReason = "auto") {
    if (otherTab) return;
    session.write(world.state, reason);
    lastSave = world.state.tick;
    lastSavedEvent = world.state.events.at(-1)?.id;
  }

  function saveProgress() {
    const event = world.state.events.at(-1);
    if (event?.id !== lastSavedEvent) save(event?.kind === "evolved" ? "milestone" : "auto");
    else if (world.state.tick - lastSave >= world.ticks(simulation.autosaveSeconds)) save();
  }

  function canDragShowcase() {
    return arena.lobbyOpen || (arenaPanel.hidden && active && fieldHost === window);
  }

  function updateRegistrations() {
    const stage = arenaPanel.hidden ? undefined : arena.stage;
    for (const button of showcaseList.querySelectorAll<HTMLButtonElement>("[data-showcase-id]")) {
      const id = Number(button.dataset.showcaseId);
      const registered = arena.isRegistered(id);
      if (button.classList.contains("registered") !== registered) {
        button.classList.toggle("registered", registered);
        if (registered) {
          const badge = text("span", "已报名", "registration-badge");
          badge.id = "registered-" + id;
          button.append(badge);
        } else {
          button.querySelector(".registration-badge")?.remove();
        }
      }
      const mismatch = stage !== undefined && button.dataset.stage !== String(stage);
      button.classList.toggle("stage-mismatch", mismatch);
      if (mismatch) {
        button.title = "养成阶段不同，无法报名";
        button.removeAttribute("aria-describedby");
      } else {
        button.removeAttribute("title");
        button.setAttribute("aria-describedby", registered ? "registered-" + id : "showcase-hint");
      }
    }
  }

  function updateShowcase() {
    const entries = world.state.showcase;
    const hideHint = !entries.length || !canDragShowcase();
    const hint = arena.lobbyOpen ? "拖到角斗场报名" : pastureHint;
    if (showcaseHint.textContent !== hint) showcaseHint.textContent = hint;
    if (showcaseHint.hidden !== hideHint) showcaseHint.hidden = hideHint;
    if (entries.length === shownEntries) return;
    // A successful return already removed its own card. Keep the rest and their scroll position.
    for (const entry of entries.slice(showcaseList.childElementCount)) {
      const card = text("li", "", "showcase-card");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.showcaseId = String(entry.id);
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-label", `查看${entry.name}的个体资料`);
      button.setAttribute("aria-describedby", "showcase-hint");
      button.addEventListener("click", event => {
        if (!suppressCardClick || event.detail === 0) openShowcaseDetails(entry, card);
      });
      button.addEventListener("pointerdown", event => {
        if (pointer || event.button !== 0 || !event.isPrimary) return;
        suppressCardClick = false;
        if (!canDragShowcase() || (arena.lobbyOpen && button.matches(".registered, .stage-mismatch"))) return;
        pointer = {
          id: event.pointerId, x: event.clientX, y: event.clientY, canceledTap: false,
          source: { entry, button, card }
        };
        button.setPointerCapture(event.pointerId);
      });
      const form = config.forms.get(entry.formId);
      if (form) button.dataset.stage = String(form.stage);
      const image = sprites.portrait(entry.frame, form);
      // A native image drag cancels the card's pointer stream, even with pointer capture.
      image.draggable = false;
      const stageName = form?.stageName ?? entry.stageName;
      const dp = entry.dp === null ? "—" : formatData(entry.dp);
      button.append(image, text("strong", entry.name), text("span", `${stageName} · 战斗 DP ${dp}`, "form-meta"),
        text("span", `数码资料 ${formatData(entry.data)}`, "form-meta"));
      card.append(button);
      showcaseList.prepend(card);
    }
    showcaseList.hidden = entries.length === 0;
    if (entries.length > shownEntries) showcaseList.scrollLeft = 0;
    showcaseEmpty.hidden = entries.length > 0;
    showcaseCount.textContent = `${entries.length} 只`;
    shownEntries = entries.length;
    updateRegistrations();
  }

  function openShowcaseDetails(entry: ShowcaseEntry, card: HTMLElement) {
    openEntry = { entry, card };
    returnStatus.textContent = "";
    renderIndividual(config, sprites, showcaseDetails, entry, { trailing: showcaseReturn });
    showcaseCode.value = encodeArenaEntry(world, entry.id) ?? "";
    showcaseShare.hidden = !showcaseCode.value;
    showcaseCopy.textContent = "复制对战码";
    function historyPortrait(form: FormPortrait) {
      const portrait = text("span", "", "history-portrait");
      portrait.append(sprites.portrait(form.frame, config.forms.get(form.formId)), text("span", form.name));
      return portrait;
    }
    const nodes = entry.history.ancestors.map((form, index) => {
      const row = document.createElement("li");
      const joint = entry.history.jogress?.find(merge => merge.sourceIndex === index);
      if (joint) {
        row.classList.add("history-jogress");
        const materials = text("div", "", "history-materials");
        const partner = historyPortrait(joint.partner);
        partner.title = [...joint.history.ancestors, joint.partner].map(ancestor => ancestor.name).join(" → ");
        materials.append(historyPortrait(form), text("span", "+"), partner);
        row.append(materials, text("span", "联展进化", "muted"));
      } else row.append(historyPortrait(form));
      return row;
    });
    historyList.replaceChildren(...nodes);
    historyList.hidden = nodes.length === 0;
    historyNote.hidden = entry.history.complete && nodes.length > 0;
    historyNote.textContent = nodes.length ? "这只数码兽的早期历程未记录。" : "暂无进化历程记录。";
    historyDialog.showModal();
    historyDialog.scrollTop = 0;
    historyList.scrollLeft = 0;
    historyList.tabIndex = historyList.scrollWidth > historyList.clientWidth ? 0 : -1;
  }

  function updateInspection() {
    if (selected === undefined) return;
    const entity = world.state.entities.find(body => body.id === selected);
    if (!entity) return closeInspection();
    const anchor = renderer.entityClientBounds(entity);
    const { clientWidth, clientHeight } = fieldHost.document.documentElement;
    if (anchor.bottom <= 0 || anchor.top >= clientHeight || anchor.right <= 0 || anchor.left >= clientWidth) {
      return closeInspection();
    }
    const newIndividual = entity.id !== inspectedId;
    renderInspection(entity);
    inspectionPopup.hidden = false;
    if (newIndividual) inspectionPopup.scrollTop = 0;
    positionInspection(inspectionPopup, anchor);
  }

  function closeInspection() {
    if (selected === undefined) return;
    selected = undefined;
    inspectedId = undefined;
    inspectionView = undefined;
    inspectionPopup.hidden = true;
    renderer.draw();
  }

  function renderInspection(entity: Entity) {
    if (entity.kind === "egg") {
      if (entity.id === inspectedId && !inspectionView) return;
      inspectedId = entity.id;
      inspectionView = undefined;
      recycleButton.hidden = true;
      inspection.replaceChildren(text("strong", "数码蛋"), text("p", "落地后会自动孵化。", "muted"));
      return;
    }
    const form = world.form(entity);
    const discoveries = world.state.discovered.length;
    const target = entity.target?.id ?? (entity.landing ? "landing" : undefined);
    const sameIndividual = entity.id === inspectedId;
    const previousEvolution = inspectionView?.evolution;
    if (!sameIndividual || inspectionView?.formId !== form.id) {
      const evolution = document.createElement("div");
      const updateStats = renderIndividual(config, sprites, inspection, {
        formId: form.id, name: form.name, frame: form.frames[0], stageName: form.stageName,
        dp: world.combatDp(entity), data: entity.data
      }, { besideName: favoriteButton });
      inspection.append(evolution);
      inspectionView = { formId: form.id, evolution, updateStats };
      inspectedId = entity.id;
    }
    const favorite = !!entity.favorite;
    if (favoriteButton.getAttribute("aria-pressed") !== String(favorite)) {
      favoriteButton.setAttribute("aria-pressed", String(favorite));
      favoriteButton.title = favorite ? "取消收藏" : "收藏此个体";
    }
    const canRecycle = !world.onTrial(entity) && !entity.target?.jogress && !entity.target?.armor && !entity.landing;
    if (recycleButton.hidden === canRecycle) recycleButton.hidden = !canRecycle;
    const hasPopup = canRecycle && world.showcaseStatus(entity) === "first" ? "dialog" : "false";
    if (recycleButton.getAttribute("aria-haspopup") !== hasPopup) recycleButton.setAttribute("aria-haspopup", hasPopup);
    const view = inspectionView;
    if (view.target !== target || view.discoveries !== discoveries) {
      const branchesOpen = sameIndividual && previousEvolution?.querySelector("details")?.open === true;
      view.updateEvolution = renderInspectionEvolution(view.evolution, entity, form, branchesOpen);
      view.target = target;
      view.discoveries = discoveries;
      view.data = undefined;
    }
    view.updateStats(world.combatDp(entity), entity.data);
    if (view.data !== entity.data) {
      view.updateEvolution?.(entity.data);
      view.data = entity.data;
    }
  }

  function renderInspectionEvolution(container: HTMLElement, entity: Creature, form: Form, branchesOpen: boolean) {
    container.replaceChildren();
    if (world.onTrial(entity)) {
      container.append(text("p", "命运试炼中，点击牧场中的试炼入口继续。", "muted"));
      return;
    }
    if (entity.target) {
      const targetName = bestiary.isUnlocked(entity.target.id) ? ` · ${config.forms.get(entity.target.id)!.name}` : "";
      const progressLabel = entity.target.armor ? `${entity.target.armor}装甲进化中` : entity.target.jogress ? "联展进化中" : "进化中";
      container.append(text("p", `${progressLabel}${targetName}`, "muted"));
      return;
    }
    if (entity.landing) {
      container.append(text("p", "联展进化完成，正在落地。", "muted"));
      return;
    }
    const options = evolutionBranches(config, form);
    if (!options.length) return;
    const thresholds = options.flatMap(option => option.threshold ?? []).sort((a, b) => a - b);
    const progressLabel = thresholds.length < options.length ? "普通分支达标" : "分支达标";
    const row = text("div", "", "progress");
    const caption = text("p", "", "muted");
    const progress = document.createElement("progress");
    progress.setAttribute("aria-label", "进化资料进度");
    row.append(caption, progress);
    if (thresholds.length) container.append(row);

    const branches = bestiary.branches(options);
    const details = document.createElement("details");
    details.className = "evolution-options";
    details.open = branchesOpen;
    const list = text("ul", "", "dex-branches");
    list.append(...branches.map(branch => branch.item));
    details.append(text("summary", "分支进化"), list);
    container.append(details);
    return (data: number) => {
      const available = thresholds.filter(threshold => data >= threshold).length;
      const nextThreshold = thresholds[available] ?? thresholds[thresholds.length - 1];
      const label = `${progressLabel} ${available}/${thresholds.length} 条`;
      if (caption.textContent !== label) caption.textContent = label;
      if (nextThreshold !== undefined) {
        const max = nextThreshold || 1;
        if (progress.max !== max) progress.max = max;
        progress.value = clamp(data, 0, max);
      }
      for (const { item, threshold } of branches) {
        if (threshold === undefined) continue;
        const ready = String(data >= threshold);
        if (item.dataset.ready !== ready) item.dataset.ready = ready;
      }
    };
  }

  function refresh() {
    const energyValue = String(world.state.energy);
    if (totalEnergy.textContent !== energyValue) totalEnergy.textContent = energyValue;
    const maxCapacity = world.capacity;
    const fieldPopulation = world.state.entities.length;
    const eggs = world.state.entities.filter(entity => entity.kind === "egg").length;
    const creatures = fieldPopulation - eggs;
    const capacityDetails = `场上 ${fieldPopulation}/${maxCapacity} 格，未投放的能量预留 ${world.state.energy} 格。`;
    const remainingMeatTicks = world.meatCooldownTicks;
    const meatCooldown = Math.ceil(remainingMeatTicks / world.state.tickRate);
    const meatLabel = meatCooldown > 0 ? `冷却 ${meatCooldown} 秒` : "投放肉";
    const { level, current, required } = world.progress;
    if (experience.value !== current || experience.max !== required || levelLabel.textContent !== `Lv. ${level}`) {
      levelLabel.textContent = `Lv. ${level}`;
      experience.max = required;
      experience.value = current;
      experienceCount.textContent = `${formatData(current)} / ${formatData(required)} XP`;
      const nextCapacityLevel = world.nextCapacityLevel;
      experience.setAttribute("aria-description", nextCapacityLevel === undefined ? "投放容量已达上限" : `Lv. ${nextCapacityLevel} 投放容量 +1`);
    }
    for (const panel of panels) {
      const { creatureCount, eggCount, usedCapacity, capacity, totalCapacity, spawn, dropMeat, dropMeatLabel } = panel;
      creatureCount.textContent = String(creatures);
      eggCount.textContent = String(eggs);
      usedCapacity.textContent = String(fieldPopulation);
      if (totalCapacity.textContent !== String(maxCapacity)) totalCapacity.textContent = String(maxCapacity);
      if (capacity.title !== capacityDetails) capacity.title = capacityDetails;
      capacity.dataset.full = String(fieldPopulation >= maxCapacity);
      spawn.disabled = dropMeat.disabled = !active;
      spawn.title = world.state.energy < energy.eggCost ? "能量不足" : `消耗 ${energy.eggCost} 点能量`;
      dropMeat.toggleAttribute("data-cooling", remainingMeatTicks > 0);
      if (remainingMeatTicks > 0) {
        dropMeat.style.setProperty("--cooldown-fill", `${clamp(1 - remainingMeatTicks / meatCooldownDuration, 0, 1) * 100}%`);
      }
      if (dropMeatLabel.textContent !== meatLabel) {
        dropMeatLabel.textContent = meatLabel;
        dropMeat.setAttribute("aria-label", meatCooldown > 0 ? `投放肉，${meatLabel}` : "投放肉");
      }
    }
    favoriteButton.disabled = recycleButton.disabled = !active;
    if (renderer.armorDrag && !world.canDragArmor(renderer.armorDrag.name)) cancelGesture();
    rift.update(active);
    pastureLog.update();
    empty.hidden = !!world.state.rift || world.state.entities.length > 0 || world.meat.length > 0 || !!world.state.relic || !active;
    updateInspection();
    updateShowcase();
    bestiary.update();
    updateDragPreview();
  }

  function scheduleTick() {
    if (frame !== undefined) frameHost.cancelAnimationFrame(frame);
    if (backgroundTimer !== undefined) window.clearTimeout(backgroundTimer);
    frame = backgroundTimer = undefined;
    if (!active) return;
    if (allHidden()) {
      const delay = clock.hasPendingSteps ? 0 : simulation.backgroundUpdateSeconds * 1000;
      backgroundTimer = window.setTimeout(tick, delay);
    } else {
      frameHost = fieldHost.document.hidden ? window : fieldHost;
      frame = frameHost.requestAnimationFrame(tick);
    }
  }

  function tick() {
    frame = backgroundTimer = undefined;
    const changed = clock.advance(performance.now(), stepWorld);
    if (changed) {
      sound.follow(world.state.events, !arenaPanel.hidden && fieldHost === window);
      saveProgress();
    }
    if (!allHidden()) {
      if (changed) {
        updateEvolutionSound();
        refresh();
      }
      if (!fieldHost.document.hidden && (fieldHost !== window || arenaPanel.hidden)) renderer.draw(selected);
    }
    scheduleTick();
  }

  function updateEvolutionSound() {
    if (!active || fieldHost.document.hidden || (!arenaPanel.hidden && fieldHost === window)) {
      sound.updateEvolution();
      return;
    }
    // Music is independent of which evolution owns the shared sound effect.
    let target: Creature["target"] = null;
    for (const entity of world.state.entities) {
      if (entity.kind !== "creature" || !entity.target) continue;
      if (entity.target.jogress) {
        const { startsAt } = entity.target.jogress;
        if (world.state.tick < startsAt) continue;
        sound.playJogressMusic(startsAt);
      }
      if (!target || entity.target.completesAt < target.completesAt) target = entity.target;
    }
    // Let the reveal finish even if another creature is already charging.
    const events = world.state.events;
    for (let i = events.length - 1; i >= 0; i--) {
      const age = world.state.tick - events[i].tick;
      if (age >= revealDuration) break;
      if (events[i].kind === "evolved") {
        sound.updateEvolution(1, age / revealDuration, events[i].armor ? "armorEvolution" : "evolution");
        return;
      }
    }
    if (!target) {
      sound.updateEvolution();
      return;
    }
    if (target.jogress) {
      const { startsAt } = target.jogress;
      const duration = target.completesAt - startsAt;
      const { riseShare, burstShare } = presentation.effects.jogress;
      const stage = jogressPhase(clamp((world.state.tick - startsAt) / duration, 0, 1), riseShare, burstShare);
      if (stage.phase !== "evolve") {
        sound.updateEvolution();
        return;
      }
    }
    const duration = target.armor ? armorDuration : evolutionDuration;
    const elapsed = clamp(duration - (target.completesAt - world.state.tick), 0, duration);
    sound.updateEvolution(elapsed / duration, 0, target.armor ? "armorEvolution" : "evolution");
  }

  function overArena(x: number, y: number) {
    return arena.lobbyOpen && arenaPanel.contains(document.elementFromPoint(x, y));
  }

  function updateDragPreview() {
    if (pointer?.source && pointer.canceledTap) {
      // On short screens the drop target can be above the visible cards.
      const { x, y } = pointer;
      if (y < 64) {
        const top = (arena.lobbyOpen ? arenaPanel : canvas).getBoundingClientRect().top;
        if (top < 0) window.scrollBy(0, Math.max(top, -24));
      }
      if (arena.lobbyOpen) {
        const inside = overArena(x, y);
        const allowed = arena.canJoin(pointer.source.entry);
        arenaPanel.classList.toggle("join-target", inside && allowed);
        dragPreview.classList.toggle("blocked", inside && !allowed);
        const label = !inside ? "拖到角斗场" : allowed ? "松手报名" : "无法报名";
        if (dragLabel.textContent !== label) dragLabel.textContent = label;
        return;
      }
      const inside = world.insideField(renderer.toWorld(x, y));
      canvas.classList.toggle("return-target", inside);
      const label = inside ? "松手继续养成" : "拖到养成区";
      if (dragLabel.textContent !== label) dragLabel.textContent = label;
      return;
    }
    const drag = world.dragged;
    const leaving = world.draggingOut;
    dragPreview.hidden = !leaving;
    const state = leaving ? "showcase" : drag ? "placing" : "idle";
    for (const { dropZone } of panels) {
      if (dropZone.dataset.state !== state) dropZone.dataset.state = state;
    }
    if (drag && leaving) {
      if (dragLabel.textContent !== "可展示") dragLabel.textContent = "可展示";
      const form = world.form(drag.entity);
      const frame = assetPath(form.frames[0]);
      if (dragImage.getAttribute("src") !== frame) dragImage.src = frame;
      dragImage.style.setProperty("--drag-sprite-scale", String(spriteScaleForData(form, drag.entity.data)));
    }
  }

  function cancelGesture() {
    const gesture = pointer;
    pointer = undefined;
    renderer.armorDrag = undefined;
    world.cancelDrag();
    if (gesture) {
      const target = gesture.source?.button ?? canvas;
      if (target.hasPointerCapture(gesture.id)) target.releasePointerCapture(gesture.id);
      gesture.source?.card.classList.remove("returning");
      canvas.classList.remove("return-target");
      arenaPanel.classList.remove("join-target");
      dragPreview.classList.remove("blocked");
      if (dragPreview.ownerDocument !== fieldHost.document) fieldHost.document.body.append(dragPreview);
    }
    updateDragPreview();
  }

  function syncRunState() {
    active = !manualPause && !otherTab && !rift.dialog.open;
    sound.setRunning(active);
    if (active) clock.resume(performance.now());
    else clock.pause();
    scheduleTick();
    layer.hidden = active || rift.dialog.open;
    layer.textContent = otherTab ? "请刷新以继续养成" : "已暂停";
    for (const { session, pause, rebirth } of panels) {
      session.dataset.paused = String(!active);
      session.textContent = active ? "在线运行" : "已暂停";
      pause.textContent = manualPause ? "继续" : "暂停";
      pause.disabled = otherTab || rift.dialog.open;
      rebirth.checked = world.rebirthOnDefeat;
      rebirth.disabled = otherTab;
    }
    if (!active) cancelGesture();
    updateEvolutionSound();
    refresh();
    renderer.draw(selected);
  }

  function showToast(message: string) {
    // A modal dialog covers the normal field toast, so use its own live region.
    const toast = historyDialog.open ? returnStatus : energyToast;
    if (toast !== energyToast) energyToast.textContent = "";
    toast.textContent = message;
    window.clearTimeout(energyToastTimeout);
    energyToastTimeout = window.setTimeout(() => { toast.textContent = ""; }, presentation.energyToastSeconds * 1000);
  }

  function place(item: Placement, point: Point) {
    if (!active) return;
    if (item === "meat") {
      if (!world.placeMeat(point)) return;
    } else if (!world.drop(point)) {
      showToast(world.usedCapacity >= world.capacity
        ? "养成容量已满。"
        : "能量不足。可在个体资料中回收数码兽，或将可展示的个体移入展示栏。");
      return;
    }
    sound.play(item);
    closeInspection();
    save();
    renderer.draw(selected);
  }

  function placeWithButton(item: Placement) {
    if (!active) return;
    fieldPlacement = item;
    canvas.setAttribute("aria-label", `点击空地投放${item === "egg" ? "数码蛋" : "肉"}，点击个体查看资料`);
    place(item, {
      x: field.left + (field.right - field.left) * (.23 + Math.random() * .54),
      y: field.top + (field.bottom - field.top) * (.24 + Math.random() * .52)
    });
    refresh();
  }
  function togglePause() {
    sound.play("toggle");
    manualPause = !manualPause;
    if (manualPause) {
      clock.advance(performance.now(), stepWorld);
      sound.follow(world.state.events);
      save("leave");
    }
    syncRunState();
  }
  function showVolumes(panel: typeof mainControls) {
    for (const channel of channels) {
      const slider = panel[channel];
      slider.valueAsNumber = levels[channel];
      slider.ownerDocument.getElementById(`${channel}-value`)!.textContent = `${levels[channel]}%`;
    }
    panel.volumeButton.toggleAttribute("data-muted", levels.music === 0 && levels.effects === 0);
  }

  function bindPanel(panel: typeof mainControls) {
    const { spawn, dropMeat, pause, rebirth } = panel;
    showVolumes(panel);
    for (const channel of channels) {
      const slider = panel[channel];
      slider.addEventListener("input", () => {
        levels[channel] = slider.valueAsNumber;
        sound.setVolumes(levels.music / 100, levels.effects / 100);
        panels.forEach(showVolumes);
      });
      slider.addEventListener("change", () => {
        try {
          localStorage.setItem(VOLUME_KEY, JSON.stringify(levels));
        } catch {
          // Volume changes still apply for this session.
        }
      });
    }
    spawn.addEventListener("click", () => placeWithButton("egg"));
    dropMeat.addEventListener("click", () => placeWithButton("meat"));
    pause.addEventListener("click", togglePause);
    rebirth.checked = world.rebirthOnDefeat;
    rebirth.addEventListener("change", () => {
      if (otherTab) return;
      sound.play("toggle");
      clock.advance(performance.now(), stepWorld);
      world.setRebirthOnDefeat(rebirth.checked);
      for (const panel of panels) panel.rebirth.checked = world.rebirthOnDefeat;
      save();
      refresh();
      renderer.draw(selected);
    });
  }
  bindPanel(mainControls);
  function updateVisibility() {
    clock.advance(performance.now(), stepWorld);
    sound.follow(world.state.events, true);
    sound.updateVisibility();
    updateEvolutionSound();
    if (allHidden()) {
      cancelGesture();
      save("leave");
    } else {
      saveProgress();
      refresh();
      renderer.draw(selected);
    }
    scheduleTick();
  }
  document.addEventListener("visibilitychange", updateVisibility);
  window.addEventListener("pagehide", () => {
    clock.advance(performance.now(), stepWorld);
    save("leave");
  });
  function redraw() {
    updateInspection();
    renderer.draw(selected);
  }
  window.addEventListener("resize", redraw);
  window.addEventListener("scroll", updateInspection, { passive: true });
  inspection.addEventListener("toggle", updateInspection, true);
  favoriteButton.addEventListener("click", () => {
    if (!active || selected === undefined || !world.toggleFavorite(selected)) return;
    pastureLog.reset();
    save();
    redraw();
  });

  function recycleCreature(id: number) {
    if (!active || !world.recycle(id)) return false;
    if (recycleDialog.open) recycleDialog.close();
    sound.play("death");
    closeInspection();
    save();
    refresh();
    return true;
  }

  recycleButton.addEventListener("click", () => {
    if (!active || recycleDialog.open) return;
    const entity = world.state.entities.find(body => body.id === selected);
    if (entity?.kind !== "creature" || entity.target?.jogress || entity.target?.armor || entity.landing) return;
    if (world.showcaseStatus(entity) !== "first") {
      recycleCreature(entity.id);
      return;
    }
    recycleRequest = { id: entity.id, formId: entity.formId };
    recycleMessage.textContent = `确认回收${world.form(entity).name}?此操作无法撤销。`;
    recycleStatus.hidden = true;
    confirmRecycle.disabled = false;
    recycleDialog.showModal();
  });
  get("cancel-recycle").addEventListener("click", () => recycleDialog.close());
  recycleDialog.addEventListener("click", event => {
    if (event.target === recycleDialog) recycleDialog.close();
  });
  recycleDialog.addEventListener("close", () => {
    if (!recycleDialog.open) recycleRequest = undefined;
  });
  confirmRecycle.addEventListener("click", () => {
    const request = recycleRequest;
    if (!recycleDialog.open || !request) return;
    const entity = world.state.entities.find(body => body.id === request.id);
    if (entity?.formId !== request.formId || !recycleCreature(request.id)) {
      recycleStatus.textContent = "当前已无法回收这个形态，请关闭后重新查看个体资料。";
      recycleStatus.hidden = false;
      confirmRecycle.disabled = true;
    }
  });
  const gmConsole = config.settings.gm.enabled ? platform.enableGm?.(world, () => otherTab, () => {
    save();
    refresh();
    renderer.draw(selected);
  }) : undefined;
  function bindInput(doc: Document) {
    doc.addEventListener("keydown", event => {
      if (event.key === "Escape" && (pointer?.source || pointer?.armor)) cancelGesture();
    });
    if (gmConsole) doc.addEventListener("keydown", gmConsole.handleKey);
    doc.addEventListener("pointerdown", event => {
      if (event.isTrusted && event.pointerType === "mouse") sound.unlock();
    }, true);
    doc.addEventListener("pointerup", event => {
      if (event.isTrusted) sound.unlock();
    }, true);
    doc.addEventListener("keydown", event => {
      if (event.isTrusted && !event.repeat) sound.unlock();
    }, true);
    doc.addEventListener("click", event => {
      if (!event.isTrusted) return;
      sound.unlock();
      const control = (event.target as Element | null)?.closest?.("button, summary");
      if (!control || control.matches(":disabled, [role='tab'], .field-modes button, #spawn, #drop-meat, #pause, #recycle-creature")) return;
      sound.play("click");
    }, true);
    doc.addEventListener("pointerdown", event => {
      if (pastureLog.dismissOutside(event) && event.target === canvas && pointer?.id === event.pointerId
        && !pointer.entity && !pointer.armor) {
        // A tap on empty ground dismisses the log without spending energy or dropping food.
        pointer.canceledTap = true;
      }
      if (inspectionPopup.hidden || inspectionPopup.contains(event.target as Node) || recycleDialog.contains(event.target as Node)
        || (active && event.target === canvas)) return;
      closeInspection();
    });
    doc.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.defaultPrevented && !recycleDialog.open && !inspectionPopup.hidden) closeInspection();
    });
  }
  bindInput(document);
  const rift = bindRift(world, config, sprites, sound, () => {
    closeInspection();
    syncRunState();
  }, () => save("milestone"));
  const fieldOverlays = [inspectionPopup, dragPreview, energyToast.parentElement!, recycleDialog, rift.dialog];
  if (gmConsole) fieldOverlays.push(gmConsole.panel);
  platform.enableFieldWindow?.(fieldOverlays, host => {
    fieldHost = host;
    if (rift.dialog.open) rift.dialog.close();
    panels.length = 1;
    gmConsole?.close();
    if (recycleDialog.open) recycleDialog.close();
    cancelGesture();
    closeInspection();
    if (host !== window) {
      const controls = fieldControls(host.document);
      panels.push(controls);
      bindPanel(controls);
      bindInput(host.document);
      host.addEventListener("resize", redraw);
      host.addEventListener("scroll", updateInspection, { passive: true });
      host.document.addEventListener("visibilitychange", updateVisibility);
    }
    updateVisibility();
  }, report);
  function lock(message: string) {
    otherTab = true;
    if (rift.dialog.open) rift.dialog.close();
    session.stop?.(message);
    syncRunState();
    report(message);
  }
  session.bindManager?.(() => save("manual"), () => world.state);
  bindSaveFiles(world, session, () => otherTab);
  if (session.snapshot?.rift && session.snapshot.riftExpiresAt === undefined) save("milestone");
  window.addEventListener("storage", event => {
    if (event.key === session.key && event.newValue) lock("另一个标签页已保存进度。刷新本页即可继续。");
  });
  showcaseList.addEventListener("dragstart", event => event.preventDefault());
  showcaseList.addEventListener("pointermove", event => {
    if (!pointer?.source || pointer.id !== event.pointerId) return;
    const { card, entry } = pointer.source;
    if (!pointer.canceledTap) {
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) <= 7) return;
      suppressCardClick = true;
      pointer.canceledTap = true;
      sound.play("grab");
      card.classList.add("returning");
      // The pasture preview normally follows its detached window, but registration stays here.
      if (dragPreview.ownerDocument !== document) document.body.append(dragPreview);
      dragImage.src = assetPath(entry.frame);
      dragImage.style.removeProperty("--drag-sprite-scale");
      dragPreview.hidden = false;
    }
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    dragPreview.style.left = `${pointer.x}px`;
    dragPreview.style.top = `${pointer.y}px`;
    updateDragPreview();
  });
  showcaseList.addEventListener("pointerup", event => {
    if (!pointer?.source || pointer.id !== event.pointerId) return;
    const { source: { entry, card }, canceledTap } = pointer;
    cancelGesture();
    if (!canceledTap) return;
    if (arena.lobbyOpen) {
      if (overArena(event.clientX, event.clientY) && arena.joinShowcase(entry.id)) sound.play("land");
    } else {
      returnToField(entry, card, renderer.toWorld(event.clientX, event.clientY));
    }
  });
  function returnToField(entry: ShowcaseEntry, card: HTMLElement, point?: Point) {
    if (otherTab) return showToast("请刷新页面后继续。");
    if (!active) return showToast("请先解除暂停。");
    if (fieldHost !== window) return showToast("请先收回牧场小窗。");
    if (!arenaPanel.hidden) return showToast("请先切换到数码牧场。");
    const result = world.returnFromShowcase(entry.id, point);
    if (result === "cancelled") {
      if (!point) showToast("暂时无法继续养成，请重新打开个体资料后重试。");
      return;
    }
    if (result !== "returned") return showToast(returnMessages[result]);
    if (historyDialog.open) historyDialog.close();
    card.remove();
    arena.withdraw(entry.id);
    sound.play("land");
    save("milestone");
    refresh();
    renderer.draw(selected);
    if (!point) canvas.scrollIntoView({ block: "nearest" });
  }
  showcaseReturn.addEventListener("click", () => {
    if (historyDialog.open && openEntry) returnToField(openEntry.entry, openEntry.card);
  });
  historyDialog.addEventListener("close", () => {
    if (!historyDialog.open) openEntry = undefined;
  });
  showcaseList.addEventListener("pointercancel", cancelPointer);
  showcaseList.addEventListener("lostpointercapture", cancelPointer);
  window.addEventListener("blur", () => {
    if (pointer?.source || pointer?.armor) cancelGesture();
  });
  // A click listener also keeps touch browsers from redirecting edge taps to the nearby scrollable log.
  canvas.addEventListener("click", pastureLog.dismissOutside);
  canvas.addEventListener("pointerdown", event => {
    if (!active || pointer || event.button !== 0) return;
    const point = renderer.toWorld(event.clientX, event.clientY);
    const name = armorAt(world, point);
    if (name) closeInspection();
    const entity = name ? undefined : renderer.hit(point);
    pointer = {
      id: event.pointerId, entity, armor: name, x: event.clientX, y: event.clientY, canceledTap: false
    };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 7) pointer.canceledTap = true;
    if (!pointer.canceledTap) return;
    if (pointer.armor) {
      const name = pointer.armor;
      if (!world.canDragArmor(name)) return cancelGesture();
      if (!renderer.armorDrag) sound.play("grab");
      renderer.armorDrag = { name, point: renderer.toWorld(event.clientX, event.clientY) };
      return;
    }
    if (pointer.entity?.kind !== "creature") return;
    if (!world.dragged) {
      if (!world.beginDrag(pointer.entity.id)) return cancelGesture();
      sound.play("grab");
      closeInspection();
    }
    dragPreview.style.left = `${event.clientX}px`;
    dragPreview.style.top = `${event.clientY}px`;
    world.moveDrag(renderer.toWorld(event.clientX, event.clientY));
    updateDragPreview();
  });
  canvas.addEventListener("pointerup", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const gesture = pointer;
    const point = renderer.toWorld(event.clientX, event.clientY);
    if (gesture.armor) {
      const name = gesture.armor;
      const dragging = !!renderer.armorDrag;
      cancelGesture();
      if (!gesture.canceledTap && armorAt(world, point) === name) {
        const sources = [...config.forms.values()].filter(form => armorTarget(config, form, name));
        showToast(`${name}装甲 · 适配${sources.map(form => form.name).join("、")}`);
      } else if (dragging) {
        const recipient = world.state.entities.filter(entity => world.armorRoute(entity, name))
          .map(entity => ({ entity, gap: Math.hypot(entity.x - point.x, entity.y - 31 - point.y) }))
          .sort((a, b) => a.gap - b.gap)[0];
        if (recipient && recipient.gap <= 44 && world.useArmor(name, recipient.entity.id)) {
          sound.play("land");
          save("milestone");
        }
      }
      refresh();
      renderer.draw(selected);
      return;
    }
    const result = world.releaseDrag(point);
    cancelGesture();
    if (!result && !gesture.canceledTap && world.insideField(point)) {
      if (gesture.entity) selected = gesture.entity.id;
      else if (!inspectionPopup.hidden) closeInspection();
      else place(fieldPlacement, point);
    }
    refresh();
    if (result) {
      sound.play(result === "showcase" ? "showcase" : "land");
      save(result === "showcase" ? "milestone" : "auto");
    }
    if (result === "showcase" && fieldHost === window) {
      bestiary.showShowcase();
      get("collection").scrollIntoView({ block: "nearest" });
    }
  });
  function cancelPointer(event: PointerEvent) {
    if (pointer?.id === event.pointerId) cancelGesture();
  }
  canvas.addEventListener("pointercancel", cancelPointer);
  canvas.addEventListener("lostpointercapture", cancelPointer);
  get("close-history").addEventListener("click", () => historyDialog.close());
  historyDialog.addEventListener("click", event => {
    if (event.target === historyDialog) historyDialog.close();
  });
  const arena = bindArena(world, config, sprites, sound, () => {
    cancelGesture();
    closeInspection();
    updateShowcase();
    updateRegistrations();
  }, updateRegistrations);
  syncRunState();
}

export function launch(platform: Platform) {
  bindAbout();
  void start(platform).then(() => bindAnnouncements()).catch((error: unknown) => {
    get("session").textContent = "加载失败";
    report(error instanceof Error ? error.message : "无法加载养成区");
  });
}
