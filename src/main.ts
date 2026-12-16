import { bindAbout } from "./about.js";
import { bindAnnouncements } from "./announcements.js";
import { bindArena } from "./arena-ui.js";
import { encodeArenaEntry } from "./arena-code.js";
import { Bestiary } from "./bestiary.js";
import { spriteScaleForData } from "./body-size.js";
import { loadConfig, type Form } from "./config.js";
import { get, text } from "./dom.js";
import { evolutionBranches } from "./evolution.js";
import { enableFieldWindow } from "./field-window.js";
import { jogressPhase } from "./field-effects.js";
import { bindGmConsole, executeGmCommand } from "./gm-console.js";
import { Renderer } from "./renderer.js";
import { decodeSave, SAVE_KEY } from "./save.js";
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

async function start() {
  const config = await loadConfig();
  let snapshot;
  let localSaveAvailable = true;
  try {
    const input = localStorage.getItem(SAVE_KEY);
    if (input) snapshot = decodeSave(input, config);
  } catch {
    localSaveAvailable = false;
    report("存档无法读取。本次可继续养成，刷新前请保留旧存档数据。");
  }
  const world = new World(config, crypto.getRandomValues(new Uint32Array(1))[0], snapshot);
  let fieldHost: Window = window;
  const allHidden = () => document.hidden && fieldHost.document.hidden;
  const evolutionDuration = world.ticks(config.settings.evolution.durationSeconds);
  const revealDuration = world.ticks(config.settings.presentation.effectSeconds);
  const sound = new SoundEffects(config.settings.sound, {
    chargeSeconds: evolutionDuration / world.state.tickRate,
    revealSeconds: revealDuration / world.state.tickRate
  }, world.state.events.at(-1)?.id, allHidden);
  const levels = readVolumes(config.settings.sound.music.volume, config.settings.sound.volume);
  sound.setVolumes(levels.music / 100, levels.effects / 100);
  const sprites = new SpriteAssets(config.settings.presentation);
  const bestiary = new Bestiary(world, sprites, config.profiles, () => sound.play("toggle"));
  const canvas = get<HTMLCanvasElement>("field");
  const arenaPanel = get("arena-panel");
  const renderer = new Renderer(canvas, world, sprites);
  const { energy, field, simulation, presentation } = config.settings;
  const clock = new SimulationClock(simulation.ticksPerSecond);
  const stepWorld = world.step.bind(world);
  const mainControls = fieldControls(document);
  const panels = [mainControls];
  const meatCooldownDuration = world.ticks(config.settings.food.cooldownSeconds);
  get<HTMLImageElement>("meat-icon").src = config.settings.food.sprite;
  mainControls.dropMeat.title = `每块肉提供 ${formatData(config.settings.food.data)} 数码资料`;
  const empty = get("empty");
  const layer = get("paused-layer");
  const totalEnergy = get("energy");
  const levelLabel = get("pasture-level");
  const experience = get<HTMLProgressElement>("pasture-xp");
  const experienceCount = get("pasture-xp-count");
  const fieldCountDigits = String(Math.max(field.capacity, world.usedCapacity)).length;
  get("field-status").style.setProperty("--field-count-width", `${fieldCountDigits}ch`);
  const saved = get("saved");
  const inspection = get("inspection");
  const inspectionPopup = get("inspection-popup");
  const recycleButton = get<HTMLButtonElement>("recycle-creature");
  const recycleDialog = get<HTMLDialogElement>("recycle-dialog");
  const recycleMessage = get("recycle-message");
  const recycleStatus = get("recycle-status");
  const confirmRecycle = get<HTMLButtonElement>("confirm-recycle");
  const showcaseList = get("showcase-list");
  const showcaseCount = get("showcase-count");
  const showcaseEmpty = get("showcase-empty");
  const historyDialog = get<HTMLDialogElement>("history-dialog");
  const showcaseDetails = get("showcase-details");
  const historyList = get("history-list");
  const historyNote = get("history-note");
  const showcaseShare = get("showcase-share");
  const showcaseCode = get<HTMLInputElement>("showcase-code");
  const showcaseCopy = get<HTMLButtonElement>("showcase-copy");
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
  let pointer: {
    id: number; entity?: Entity; x: number; y: number; canceledTap: boolean;
  } | undefined;

  function save() {
    if (!localSaveAvailable || otherTab) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(world.state));
      lastSave = world.state.tick;
      lastSavedEvent = world.state.events.at(-1)?.id;
      saved.textContent = "进度已保存";
    } catch {
      localSaveAvailable = false;
      saved.textContent = "无法保存";
      report("当前浏览器无法保存进度。保持此页面打开可继续养成。");
    }
  }

  function saveProgress() {
    if (world.state.events.at(-1)?.id !== lastSavedEvent
      || world.state.tick - lastSave >= world.ticks(simulation.autosaveSeconds)) save();
  }

  function updateShowcase() {
    const entries = world.state.showcase;
    if (entries.length === shownEntries) return;
    for (const entry of entries.slice(shownEntries)) {
      const card = text("li", "", "showcase-card");
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-label", `查看${entry.name}的个体资料`);
      button.addEventListener("click", () => openShowcaseDetails(entry));
      const form = config.forms.get(entry.formId);
      const image = sprites.portrait(entry.frame, form);
      const stageName = form?.stageName ?? entry.stageName;
      const dp = entry.dp === null ? "—" : formatData(entry.dp);
      button.append(image, text("strong", entry.name), text("span", `${stageName} · 战斗 DP ${dp}`, "form-meta"),
        text("span", `数码资料 ${formatData(entry.data)}`, "form-meta"));
      card.append(button);
      showcaseList.prepend(card);
    }
    showcaseList.hidden = false;
    showcaseList.scrollLeft = 0;
    showcaseEmpty.hidden = true;
    showcaseCount.textContent = `${entries.length} 只`;
    shownEntries = entries.length;
  }

  function openShowcaseDetails(entry: ShowcaseEntry) {
    renderIndividual(showcaseDetails, entry);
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

  function renderIndividual(container: HTMLElement, individual: Omit<ShowcaseEntry, "id" | "history">) {
    const form = config.forms.get(individual.formId);
    const identity = text("div", "", "identity");
    const screen = text("span", "", "profile-screen");
    screen.append(sprites.portrait(individual.frame, form, "", "icon"));
    const name = document.createElement("div");
    const attribute = form?.attribute ? config.settings.combat.attributes[form.attribute].label :
      form?.dp === null ? "自然成长" : "";
    const metadata = [form?.stageName ?? individual.stageName, attribute].filter(Boolean).join(" · ");
    name.append(text("strong", individual.name), text("span", metadata, "form-meta"));
    if (form?.dp != null) name.append(text("span", `基础 DP ${formatData(form.dp)}`, "form-meta"));
    identity.append(screen, name);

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
    const margin = 12;
    const gap = 10;
    const width = inspectionPopup.offsetWidth;
    const height = inspectionPopup.offsetHeight;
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
    inspectionPopup.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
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
      const updateStats = renderIndividual(inspection, {
        formId: form.id, name: form.name, frame: form.frames[0], stageName: form.stageName,
        dp: world.combatDp(entity), data: entity.data
      });
      inspection.append(evolution);
      inspectionView = { formId: form.id, evolution, updateStats };
      inspectedId = entity.id;
    }
    const canRecycle = !entity.target?.jogress && !entity.landing;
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
    if (entity.target) {
      const targetName = bestiary.isUnlocked(entity.target.id) ? ` · ${config.forms.get(entity.target.id)!.name}` : "";
      const progressLabel = entity.target.jogress ? "联展进化中" : "进化中";
      container.append(text("p", `${progressLabel}${targetName}`, "muted"));
      return;
    }
    if (entity.landing) {
      container.append(text("p", "联展进化完成，正在落地。", "muted"));
      return;
    }
    const options = evolutionBranches(config, form);
    if (!options.length) return;
    const thresholds = options.flatMap(option => option.partner ? [] : [option.threshold]).sort((a, b) => a - b);
    const progressLabel = options.some(option => option.partner) ? "普通分支达标" : "分支达标";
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
    recycleButton.disabled = !active;
    empty.hidden = world.state.entities.length > 0 || world.meat.length > 0 || !active;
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
        sound.updateEvolution(1, age / revealDuration);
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
    const elapsed = clamp(evolutionDuration - (target.completesAt - world.state.tick), 0, evolutionDuration);
    sound.updateEvolution(elapsed / evolutionDuration);
  }

  function updateDragPreview() {
    const drag = world.dragged;
    const leaving = world.draggingOut;
    dragPreview.hidden = !leaving;
    const state = leaving ? "showcase" : drag ? "placing" : "idle";
    for (const { dropZone } of panels) {
      if (dropZone.dataset.state !== state) dropZone.dataset.state = state;
    }
    if (drag && leaving) {
      const form = world.form(drag.entity);
      const frame = form.frames[0];
      if (dragImage.getAttribute("src") !== frame) dragImage.src = frame;
      dragImage.style.setProperty("--drag-sprite-scale", String(spriteScaleForData(form, drag.entity.data)));
    }
  }

  function cancelGesture() {
    const id = pointer?.id;
    pointer = undefined;
    world.cancelDrag();
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    updateDragPreview();
  }

  function syncRunState() {
    active = !manualPause && !otherTab;
    sound.setRunning(active);
    if (active) clock.resume(performance.now());
    else clock.pause();
    scheduleTick();
    layer.hidden = active;
    layer.textContent = otherTab ? "请刷新以继续养成" : "已暂停";
    for (const { session, pause, rebirth } of panels) {
      session.dataset.paused = String(!active);
      session.textContent = active ? "在线运行" : "已暂停";
      pause.textContent = manualPause ? "继续" : "暂停";
      pause.disabled = otherTab;
      rebirth.checked = world.rebirthOnDefeat;
      rebirth.disabled = otherTab;
    }
    if (!active) cancelGesture();
    updateEvolutionSound();
    refresh();
    renderer.draw(selected);
  }

  function place(item: Placement, point: Point) {
    if (!active) return;
    if (item === "meat") {
      if (!world.placeMeat(point)) return;
    } else if (!world.drop(point)) {
      energyToast.textContent = world.usedCapacity >= world.capacity
        ? "养成容量已满。"
        : "能量不足。可在个体资料中回收数码兽，或将可展示的个体移入展示栏。";
      window.clearTimeout(energyToastTimeout);
      energyToastTimeout = window.setTimeout(() => { energyToast.textContent = ""; }, presentation.energyToastSeconds * 1000);
      return;
    }
    sound.play(item);
    if (localSaveAvailable) notice.hidden = true;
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
      save();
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
      save();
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
    save();
  });
  function redraw() {
    updateInspection();
    renderer.draw(selected);
  }
  window.addEventListener("resize", redraw);
  window.addEventListener("scroll", updateInspection, { passive: true });
  inspection.addEventListener("toggle", updateInspection, true);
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
    if (entity?.kind !== "creature" || entity.target?.jogress || entity.landing) return;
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
  const gmConsole = config.settings.gm.enabled ? bindGmConsole(config.forms, command => {
    if (otherTab) return { ok: false, message: "另一个标签页正在养成，请刷新本页后再执行。" };
    const result = executeGmCommand(world, command);
    if (result.ok) {
      save();
      refresh();
      renderer.draw(selected);
    }
    return result;
  }) : undefined;
  function bindInput(doc: Document) {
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
      if (!control || control.matches(":disabled, [role='tab'], #spawn, #drop-meat, #pause, #recycle-creature")) return;
      sound.play("click");
    }, true);
    doc.addEventListener("pointerdown", event => {
      if (inspectionPopup.hidden || inspectionPopup.contains(event.target as Node) || recycleDialog.contains(event.target as Node)
        || (active && event.target === canvas)) return;
      closeInspection();
    });
    doc.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.defaultPrevented && !recycleDialog.open && !inspectionPopup.hidden) closeInspection();
    });
  }
  bindInput(document);
  const fieldOverlays = [inspectionPopup, dragPreview, energyToast.parentElement!, recycleDialog];
  if (gmConsole) fieldOverlays.push(gmConsole.panel);
  enableFieldWindow(fieldOverlays, host => {
    fieldHost = host;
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
  window.addEventListener("storage", event => {
    if (event.key === SAVE_KEY && event.newValue) {
      otherTab = true;
      syncRunState();
      report("另一个标签页已保存进度。刷新本页即可继续。");
    }
  });
  canvas.addEventListener("pointerdown", event => {
    if (!active || pointer || event.button !== 0) return;
    const entity = renderer.hit(renderer.toWorld(event.clientX, event.clientY));
    pointer = {
      id: event.pointerId, entity, x: event.clientX, y: event.clientY, canceledTap: false
    };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 7) pointer.canceledTap = true;
    if (!pointer.canceledTap || pointer.entity?.kind !== "creature") return;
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
      save();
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
  if (!localSaveAvailable) saved.textContent = "无法保存";
  bindArena(world, config, sprites, sound, () => {
    cancelGesture();
    closeInspection();
    sound.play("toggle");
  });
  syncRunState();
}

bindAbout();
bindAnnouncements();
void start().catch((error: unknown) => {
  get("session").textContent = "加载失败";
  report(error instanceof Error ? error.message : "无法加载养成区");
});
