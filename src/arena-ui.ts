import { ARENA_HEIGHT, ARENA_SEATS, ARENA_WIDTH, ArenaMatch, arenaMinimumEntries, prepareArenaBattle, type ArenaBattle, type ArenaEntry, type ArenaFighter } from "./arena.js";
import { ARENA_CODE_MAX, encodeArenaBattle, readArenaCode, showcaseArenaEntry } from "./arena-code.js";
import { ARENA_SPRITE_SIZE, arenaFrame, drawArena, pickArenaFighter } from "./arena-view.js";
import { get, text } from "./dom.js";
import { positionInspection, renderIndividual } from "./individual.js";
import { SimulationClock } from "./simulation-clock.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";
import type { ShowcaseEntry, World } from "./world.js";
import { passiveDescription, type ArenaConfig } from "./arena-skills.js";
import type { SoundEffects } from "./sound.js";

interface LobbyPlayer {
  entry: ArenaEntry;
  showcaseId?: number;
}

function registrationStage(world: World, players: readonly LobbyPlayer[], limitStage: boolean) {
  return limitStage && players.length ? world.config.forms.get(players[0].entry.formId)!.stage : undefined;
}

function registrationError(world: World, players: readonly LobbyPlayer[], stage: number | undefined, formId: string, showcaseId?: number) {
  if (players.length >= ARENA_SEATS) return "阵容已满，请先移除一位选手。";
  if (showcaseId !== undefined && players.some(player => player.showcaseId === showcaseId)) {
    return "这只数码兽已加入阵容。";
  }
  const form = world.config.forms.get(formId);
  if (form?.dp == null) return "这只数码兽暂时无法参赛。";
  if (stage !== undefined && stage !== form.stage) {
    return "请选择同阶数码兽，或关闭「限制阶级」。";
  }
}

function canJoinShowcase(world: World, players: readonly LobbyPlayer[], stage: number | undefined, item: ShowcaseEntry) {
  return item.dp !== null && !registrationError(world, players, stage, item.formId, item.id);
}

export function arenaShowcaseChoices(world: World, players: readonly LobbyPlayer[], limitStage = true) {
  const stage = registrationStage(world, players, limitStage);
  return world.state.showcase.filter(item => canJoinShowcase(world, players, stage, item));
}

export function bindArena(world: World, config: ArenaConfig, sprites: SpriteAssets, sound: SoundEffects,
  onViewChange: () => void, onRegistrationChange: () => void) {
  const field = get("habitat");
  const panel = get("arena-panel");
  panel.style.setProperty("--stand-sweep", config.settings.presentation.effects.arena.standSweepSeconds + "s");
  const pastureButton = get<HTMLButtonElement>("pasture-switch");
  const arenaButton = get<HTMLButtonElement>("arena-switch");
  const canvas = get<HTMLCanvasElement>("arena-field");
  const source = get<HTMLSelectElement>("arena-source");
  const add = get<HTMLButtonElement>("arena-add");
  const victory = get<HTMLDialogElement>("victory-dialog");
  const champion = get<HTMLImageElement>("victory-sprite");
  const autoFill = get<HTMLInputElement>("arena-auto-fill");
  const limitStage = get<HTMLInputElement>("arena-limit-stage");
  const start = get<HTMLButtonElement>("arena-start");
  const lobby = get("arena-lobby");
  const hint = get("arena-hint");
  const setup = get("arena-setup");
  const running = get("arena-running");
  const entryList = get("arena-entries");
  const fighters = get("arena-fighters");
  const inspection = get("arena-inspection");
  const details = get("arena-individual");
  const fighterState = get("arena-fighter-state");
  const count = get("arena-count");
  const timer = get("arena-time");
  const lights = Array.from({ length: ARENA_SEATS }, () => document.createElement("i"));
  get("arena-lights").append(...lights);
  const status = get("arena-status");
  const input = get<HTMLInputElement>("arena-input");
  const output = get("arena-output");
  const share = get("arena-share");
  const copy = get("arena-copy");
  const outputCode = get<HTMLInputElement>("arena-code");
  const players: LobbyPlayer[] = [];
  const requiredStage = () => registrationStage(world, players, limitStage.checked);
  let battle: ArenaBattle | undefined;
  let match: ArenaMatch | undefined;
  let clock: SimulationClock | undefined;
  let frame: number | undefined;
  let finishAge = 0;
  let finishFrame: number | undefined;
  let rows: ReturnType<typeof fighterRow>[] = [];
  let targets: ReturnType<typeof drawArena> = [];
  let pressed: ArenaFighter | undefined;
  let inspected: { fighter: ArenaFighter; update: ReturnType<typeof renderIndividual> } | undefined;
  input.maxLength = ARENA_CODE_MAX;

  function updateChoices() {
    const selected = source.value;
    const options = arenaShowcaseChoices(world, players, limitStage.checked);
    source.replaceChildren(...options.map(item => {
      const option = text("option", item.name + " · " + item.dp + " DP · " + item.data + " 资料") as HTMLOptionElement;
      option.value = String(item.id);
      return option;
    }));
    if (!options.length) {
      const message = players.length >= ARENA_SEATS ? "阵容已满"
        : !players.length ? "展示栏暂无选手" : limitStage.checked ? "暂无其他同阶选手" : "暂无其他选手";
      source.append(text("option", message));
    } else if (options.some(item => String(item.id) === selected)) source.value = selected;
    source.disabled = add.disabled = !options.length;
  }

  function updateMeter(total: number, seconds?: number) {
    const capacity = match?.fighters.length ?? ARENA_SEATS;
    const label = (seconds === undefined ? "已报名 " : "存活 ") + total + "/" + capacity;
    if (count.textContent !== label) {
      count.textContent = label;
      lights.forEach((light, index) => {
        light.hidden = index >= capacity;
        light.toggleAttribute("data-lit", index < total);
      });
    }
    if (timer.hidden !== (seconds === undefined)) timer.hidden = seconds === undefined;
    if (seconds !== undefined) {
      const clock = [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
      if (timer.textContent !== clock) timer.textContent = clock;
    }
  }

  function updateStart() {
    const minimum = arenaMinimumEntries(autoFill.checked);
    const stage = requiredStage();
    const mismatch = stage !== undefined && players.some(player => config.forms.get(player.entry.formId)!.stage !== stage);
    start.disabled = players.length < minimum || mismatch;
    if (mismatch) {
      hint.textContent = "请移除不同阶选手，或关闭「限制阶级」";
    } else if (players.length === ARENA_SEATS) {
      hint.textContent = "阵容已满，准备开赛";
    } else if (!autoFill.checked) {
      hint.textContent = start.disabled ? `至少加入 ${minimum} 只${limitStage.checked ? "同阶" : ""}数码兽才能开赛` : `仅已报名的 ${players.length} 只数码兽参赛`;
    } else if (!limitStage.checked) {
      hint.textContent = !players.length ? "可跨阶报名，按报名选手的阶级随机补位"
        : `按报名选手的阶级随机补入 ${ARENA_SEATS - players.length} 只对手`;
    } else {
      hint.textContent = !players.length ? "加入至少 1 只数码兽开赛，空位由同阶对手补齐"
        : "开赛时将自动补入 " + (ARENA_SEATS - players.length) + " 只同阶对手";
    }
  }

  function updateLobby() {
    const stage = requiredStage();
    entryList.replaceChildren(...Array.from({ length: ARENA_SEATS }, (_, index) => {
      const row = document.createElement("li");
      const player = players[index];
      if (!player) {
        row.className = "vacant";
        row.setAttribute("aria-label", "空位");
        row.append(text("span", String(index + 1).padStart(2, "0"), "mono"));
        return row;
      }
      const { entry, showcaseId } = player;
      const local = showcaseId !== undefined;
      const form = config.forms.get(entry.formId)!;
      const name = form.name;
      const mismatch = stage !== undefined && form.stage !== stage;
      row.title = name + " · " + form.stageName + " · " + entry.data + " 资料";
      row.toggleAttribute("data-mismatch", mismatch);
      row.toggleAttribute("data-local", local);
      const remove = text("button", "×") as HTMLButtonElement;
      remove.type = "button";
      remove.setAttribute("aria-label", "移除第 " + (index + 1) + " 位选手 " + name);
      remove.addEventListener("click", () => { removePlayer(index); updateLobby(); });
      row.append(sprites.portrait(form.frames[0], form, "", "icon"), text("strong", name),
        text("small", mismatch ? "不同阶" : local ? "本地" : "导入"), remove);
      return row;
    }));
    status.textContent = "";
    updateStart();
    updateMeter(players.length);
    updateChoices();
  }

  function addPlayer(entry: ArenaEntry, showcaseId?: number) {
    const error = registrationError(world, players, requiredStage(), entry.formId, showcaseId);
    if (error) throw new Error(error);
    players.push({ entry, showcaseId });
    onRegistrationChange();
    updateLobby();
  }

  function removePlayer(index: number) {
    players.splice(index, 1);
    onRegistrationChange();
  }

  function reportError(error: unknown) {
    status.textContent = error instanceof Error ? error.message : "无法处理对战码。";
  }

  function showCode(code?: string) {
    output.hidden = !code;
    share.setAttribute("aria-expanded", String(!!code));
    if (!code) return;
    copy.textContent = "复制";
    outputCode.value = code;
    outputCode.focus();
    outputCode.select();
  }

  function celebrate(game: ArenaMatch) {
    const winner = game.winner;
    if (!winner || victory.open) return;
    closeDetails();
    const { form, facing, x, y } = winner;
    const bounds = canvas.getBoundingClientRect();
    const scale = bounds.width / ARENA_WIDTH;
    const image = sprites.image(form.frames[arenaFrame(game, winner)]);
    const size = (winner.grownSprite ? Math.max(winner.grownSprite.width, winner.grownSprite.height) : ARENA_SPRITE_SIZE) * scale;
    const height = winner.grownSprite ? winner.grownSprite.height * scale
      : size * image.naturalHeight / (Math.max(image.naturalWidth, image.naturalHeight) || 1);
    const mirror = spriteMirror(facing, config.settings.presentation.spriteSourceFacing);
    champion.src = image.src;
    champion.style.transform = "scaleX(" + mirror + ")";
    get("victory-name").textContent = form.name;
    victory.showModal();
    paint(false);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const dest = champion.getBoundingClientRect();
      const dx = bounds.left + x * scale - dest.left - dest.width / 2;
      const dy = bounds.top + y * bounds.height / ARENA_HEIGHT - height / 2 - dest.top - dest.height / 2;
      champion.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${mirror * size / dest.width}, ${size / dest.width})` },
        { transform: `scaleX(${mirror})` }
      ], { duration: 650, easing: "cubic-bezier(.2,.78,.22,1)" });
    }
    sound.play("showcase");
  }

  get("victory-dismiss").addEventListener("click", () => victory.close());
  victory.addEventListener("close", () => {
    for (const animation of champion.getAnimations()) animation.cancel();
    if (!panel.hidden) paint(false);
  });

  function positionDetails() {
    if (inspected) positionInspection(inspection, panel.getBoundingClientRect());
  }

  function updateDetails(game: ArenaMatch) {
    if (!inspected) return;
    const { fighter, update } = inspected;
    update(game.combatDp(fighter), fighter.data);
    const seconds = Math.ceil((fighter.proteinUntil - game.tick) / game.tickRate);
    const state = fighter.data === 0 ? "已淘汰" : fighter === game.winner ? "胜利者"
      : seconds > 0 ? "蛋白质 " + seconds + "s" : "战斗中";
    if (fighterState.textContent !== state) fighterState.textContent = state;
  }

  function inspect(fighter: ArenaFighter) {
    if (!match || panel.hidden || victory.open || match.fighters[fighter.slot] !== fighter) return;
    closeDetails();
    const { form } = fighter;
    const update = renderIndividual(config, sprites, details, {
      formId: form.id, name: form.name, frame: form.frames[0], stageName: form.stageName,
      dp: match.combatDp(fighter), data: fighter.data
    });
    inspected = { fighter, update };
    rows[fighter.slot].button.setAttribute("aria-expanded", "true");
    updateDetails(match);
    inspection.showPopover();
    inspection.scrollTop = 0;
    positionDetails();
  }

  function closeDetails() {
    if (inspected) inspection.hidePopover();
  }

  inspection.addEventListener("beforetoggle", event => {
    if (event.newState === "closed" && inspected) {
      rows[inspected.fighter.slot].button.setAttribute("aria-expanded", "false");
      inspected = undefined;
    }
  });
  window.addEventListener("scroll", positionDetails, { passive: true });

  // Remember the sprite under the finger before a fast dash can move it away.
  canvas.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const scale = ARENA_WIDTH / rect.width;
    pressed = pickArenaFighter(targets, sprites, (event.clientX - rect.left) * scale,
      (event.clientY - rect.top) * ARENA_HEIGHT / rect.height, event.pointerType === "touch" ? 5 * scale : 0);
  });
  canvas.addEventListener("pointercancel", () => { pressed = undefined; });
  canvas.addEventListener("click", () => {
    if (pressed) {
      inspect(pressed);
      sound.play("click");
    }
    pressed = undefined;
  });

  function fighterRow(fighter: ArenaFighter) {
    sprites.preload(fighter.form);
    const row = document.createElement("li");
    row.title = fighter.skills.map(s => {
      const effect = s.refundOnHit ? "命中回充至 " + Math.round(s.refundOnHit * 100) + "%"
        : s.launch ? "击退，撞墙时目标、撞人时双方受到 " + Math.round(s.launch.impactRatio * 100)
          + "% 撞击伤害并眩晕 " + s.launch.stunSeconds + " 秒" : s.label;
      const travel = s.backstep ? " · 后跳 " + s.backstep + " 再突进" : s.pierceBodies ? " · 穿过 " + s.pierceBodies + " 个身位" : "";
      const drain = s.idleChargeDrain ? " · 未施法时扣除 " + Math.round(s.idleChargeDrain * 100) + "% 技能条" : "";
      const cooldown = s.independentCooldown ? "共享冷却 " + s.cooldown + " 秒 · 独立冷却 " + s.independentCooldown + " 秒"
        : (s.refundOnHit ? "基础" : "") + "冷却 " + s.cooldown + " 秒";
      return s.name + " · " + effect + travel + drain + " · " + cooldown;
    }).join("\n");
    const passive = fighter.form.arenaPassive;
    if (passive) row.title += "\n" + passive.name + "（被动） · " + passiveDescription(passive);
    row.toggleAttribute("data-player", !fighter.bot);
    const portrait = sprites.portrait(fighter.form.frames[0], fighter.form, fighter.form.name, "icon");
    const bar = document.createElement("progress");
    bar.max = config.settings.arena.dataCap;
    bar.setAttribute("aria-label", "数码资料");
    const data = text("b", "");
    const dp = text("span", "");
    const buff = text("small", "");
    buff.title = "蛋白质剩余时间";
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", "查看" + fighter.form.name + "的个体资料");
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", inspection.id);
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => inspect(fighter));
    row.append(portrait, data, bar, dp, buff, button);
    return { row, data, bar, dp, buff, button };
  }

  function paint(updateStats = true) {
    targets = drawArena(canvas, sprites, match, match?.winner ? 1 : clock?.interpolation, finishAge, victory.open);
    if (!match || !updateStats) return;
    updateDetails(match);
    const alive = match.fighters.filter(fighter => fighter.data > 0).length;
    updateMeter(alive, Math.floor(match.elapsed));
    for (const fighter of match.fighters) {
      const { row, data, dp, bar, buff } = rows[fighter.slot];
      row.toggleAttribute("data-out", fighter.data === 0);
      row.toggleAttribute("data-winner", fighter === match.winner);
      const seconds = Math.ceil((fighter.proteinUntil - match.tick) / match.tickRate);
      const boost = seconds > 0 && fighter.data > 0 ? "+" + seconds + "s" : "";
      const power = fighter.data > 0 ? match.combatDp(fighter) + " DP" : "已淘汰";
      if (bar.value !== fighter.data) bar.value = fighter.data;
      if (data.textContent !== String(fighter.data)) data.textContent = String(fighter.data);
      if (dp.textContent !== power) dp.textContent = power;
      if (buff.textContent !== boost) buff.textContent = boost;
    }
  }

  function animate(now: number) {
    frame = undefined;
    if (!match || !clock || panel.hidden || document.hidden) return;
    if (match.winner) {
      finishAge += (now - (finishFrame ?? now)) / 1000;
      finishFrame = now;
      paint(false);
      if (finishAge < 1) frame = requestAnimationFrame(animate);
      else celebrate(match);
      return;
    }
    const changed = clock.advance(now, () => {
      match!.step();
      for (const cue of match!.combat.sounds) sound.play(cue);
    });
    paint(changed);
    frame = requestAnimationFrame(animate);
  }

  function syncPlayback() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    finishFrame = undefined;
    if (panel.hidden || document.hidden) { clock?.pause(); return; }
    if (match && (!match.winner || finishAge < 1)) {
      clock!.resume(performance.now());
      frame = requestAnimationFrame(animate);
    }
    paint();
  }

  function begin(next: ArenaBattle) {
    closeDetails();
    battle = next;
    finishAge = 0;
    match = new ArenaMatch(config, next);
    clock = new SimulationClock(match.tickRate);
    rows = match.fighters.map(fighterRow);
    fighters.style.setProperty("--fighter-count", String(rows.length));
    fighters.replaceChildren(...rows.map(item => item.row));
    lobby.hidden = setup.hidden = true;
    running.hidden = false;
    status.textContent = "";
    onViewChange();
    syncPlayback();
  }

  function selectMode(open: boolean) {
    if (open === !panel.hidden) return;
    closeDetails();
    sound.play("toggle");
    panel.hidden = !open;
    field.dataset.mode = open ? "arena" : "pasture";
    field.setAttribute("aria-labelledby", open ? arenaButton.id : pastureButton.id);
    pastureButton.setAttribute("aria-pressed", String(!open));
    arenaButton.setAttribute("aria-pressed", String(open));
    if (open && !match) updateLobby();
    onViewChange();
    syncPlayback();
  }
  pastureButton.disabled = arenaButton.disabled = false;
  pastureButton.addEventListener("click", () => selectMode(false));
  arenaButton.addEventListener("click", () => selectMode(true));
  window.addEventListener("resize", () => {
    if (!panel.hidden) { paint(); positionDetails(); }
  });
  document.addEventListener("visibilitychange", syncPlayback);
  source.addEventListener("focus", updateChoices);
  function joinShowcase(id: number) {
    if (panel.hidden || match) return false;
    const entry = showcaseArenaEntry(world, id);
    if (!entry) {
      updateChoices();
      status.textContent = "这只数码兽暂时无法参赛，请重新选择。";
      return false;
    }
    try {
      addPlayer(entry, id);
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  }
  add.addEventListener("click", () => joinShowcase(Number(source.value)));
  get("arena-import").addEventListener("submit", event => {
    event.preventDefault();
    try {
      const result = readArenaCode(config, input.value);
      if ("battle" in result) begin(result.battle);
      else addPlayer(result.entry);
      input.value = "";
    } catch (error) { reportError(error); }
  });
  autoFill.addEventListener("change", updateStart);
  limitStage.addEventListener("change", () => {
    onRegistrationChange();
    updateLobby();
  });
  start.addEventListener("click", () => {
    try {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      begin(prepareArenaBattle(config, players.map(player => player.entry), seed, autoFill.checked, limitStage.checked));
    } catch (error) { reportError(error); }
  });
  get("arena-return").addEventListener("click", () => {
    closeDetails();
    battle = match = clock = undefined;
    showCode();
    running.hidden = true;
    lobby.hidden = setup.hidden = false;
    updateLobby();
    onViewChange();
    syncPlayback();
  });
  share.addEventListener("click", () => {
    if (battle) showCode(output.hidden ? encodeArenaBattle(config, battle) : undefined);
  });
  get("arena-close-code").addEventListener("click", () => { showCode(); share.focus(); });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(outputCode.value);
      copy.textContent = "已复制";
    } catch {
      outputCode.focus();
      outputCode.select();
    }
  });
  return {
    get lobbyOpen() { return !panel.hidden && !match; },
    get stage() { return requiredStage(); },
    isRegistered: (id: number) => players.some(player => player.showcaseId === id),
    canJoin: (entry: ShowcaseEntry) => canJoinShowcase(world, players, requiredStage(), entry),
    joinShowcase,
    // An ongoing match keeps its own snapshot. Rebuild the lobby on the next visit.
    withdraw(id: number) {
      const index = players.findIndex(player => player.showcaseId === id);
      if (index >= 0) removePlayer(index);
    }
  };
}
