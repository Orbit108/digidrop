import { ARENA_HEIGHT, ARENA_SEATS, ARENA_WIDTH, ArenaMatch, prepareArenaBattle, type ArenaBattle, type ArenaEntry } from "./arena.js";
import { ARENA_CODE_MAX, encodeArenaBattle, readArenaCode, showcaseArenaEntry } from "./arena-code.js";
import { ARENA_SPRITE_SIZE, arenaFrame, drawArena } from "./arena-view.js";
import { get, text } from "./dom.js";
import { SimulationClock } from "./simulation-clock.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";
import type { World } from "./world.js";
import type { ArenaConfig } from "./arena-skills.js";
import type { SoundEffects } from "./sound.js";

export function bindArena(world: World, config: ArenaConfig, sprites: SpriteAssets, sound: SoundEffects, onSwitch: () => void) {
  const field = get("habitat");
  const title = get("field-name");
  const panel = get("arena-panel");
  const toggle = get<HTMLButtonElement>("arena-switch");
  const canvas = get<HTMLCanvasElement>("arena-field");
  const source = get<HTMLSelectElement>("arena-source");
  const add = get<HTMLButtonElement>("arena-add");
  const victory = get<HTMLDialogElement>("victory-dialog");
  const champion = get<HTMLImageElement>("victory-sprite");
  const start = get<HTMLButtonElement>("arena-start");
  const setup = get("arena-setup");
  const running = get("arena-running");
  const entryList = get("arena-entries");
  const fighters = get("arena-fighters");
  const meter = get("arena-meter");
  const status = get("arena-status");
  const input = get<HTMLInputElement>("arena-input");
  const output = get("arena-output");
  const outputCode = get<HTMLInputElement>("arena-code");
  const players: { entry: ArenaEntry; local: boolean }[] = [];
  let battle: ArenaBattle | undefined;
  let match: ArenaMatch | undefined;
  let clock: SimulationClock | undefined;
  let frame: number | undefined;
  let finishAge = 0;
  let finishFrame: number | undefined;
  let rows: HTMLElement[] = [];
  input.maxLength = ARENA_CODE_MAX;

  function updateChoices() {
    const selected = source.value;
    const options = world.state.showcase.filter(item => item.dp !== null && config.forms.get(item.formId)?.dp != null);
    source.replaceChildren(...options.map(item => {
      const option = text("option", item.name + " · " + item.dp + " DP · " + item.data + " 资料") as HTMLOptionElement;
      option.value = String(item.id);
      return option;
    }));
    if (!options.length) source.append(text("option", "展示栏暂无可参赛的数码兽"));
    else if (options.some(item => String(item.id) === selected)) source.value = selected;
    source.disabled = !options.length;
    add.disabled = !options.length || players.length >= ARENA_SEATS || players.some(player => player.local);
  }

  function selectedEntry() {
    const entry = showcaseArenaEntry(world, Number(source.value));
    if (!entry) {
      updateChoices();
      throw new Error("请先将数码兽移入展示栏，再选择参赛个体。");
    }
    return entry;
  }

  function updateLobby() {
    entryList.replaceChildren(...players.map(({ entry, local }, index) => {
      const name = config.forms.get(entry.formId)!.name;
      const remove = text("button", "×") as HTMLButtonElement;
      remove.type = "button";
      remove.setAttribute("aria-label", "移除第 " + (index + 1) + " 位选手 " + name);
      remove.addEventListener("click", () => { players.splice(index, 1); updateLobby(); });
      const row = document.createElement("li");
      row.append(text("span", (index + 1) + " · " + name + (local ? "（本地）" : "")), remove);
      return row;
    }));
    start.disabled = !players.length;
    meter.textContent = "已报名 " + players.length + "/" + ARENA_SEATS;
    updateChoices();
  }

  function addPlayer(entry: ArenaEntry, local: boolean) {
    if (players.length >= ARENA_SEATS) throw new Error("阵容已满，请先移除一位选手。");
    if (local && players.some(player => player.local)) throw new Error("已加入一只本地参赛数码兽。");
    const first = players[0]?.entry;
    if (first && config.forms.get(first.formId)!.stage !== config.forms.get(entry.formId)!.stage) {
      throw new Error("请选择与首位选手同一养成阶段的数码兽。");
    }
    players.push({ entry, local });
    updateLobby();
  }

  function reportError(error: unknown) {
    status.textContent = error instanceof Error ? error.message : "无法处理对战码。";
  }

  function showCode(code: string) {
    outputCode.value = code;
    output.hidden = false;
    outputCode.focus();
    outputCode.select();
  }

  function celebrate(game: ArenaMatch) {
    const winner = game.winner;
    if (!winner || victory.open) return;
    const { form, facing, x, y } = winner;
    const bounds = canvas.getBoundingClientRect();
    const scale = bounds.width / ARENA_WIDTH;
    const image = sprites.image(form.frames[arenaFrame(game, winner)]);
    const size = ARENA_SPRITE_SIZE * scale;
    const height = size * image.naturalHeight / (Math.max(image.naturalWidth, image.naturalHeight) || 1);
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

  function paint(updateStats = true) {
    drawArena(canvas, sprites, match, match?.winner ? 1 : clock?.interpolation, finishAge, victory.open);
    if (!match || !updateStats) return;
    const alive = match.fighters.filter(fighter => fighter.data > 0).length;
    const value = "剩余 " + alive + "/" + ARENA_SEATS + " · " + Math.floor(match.elapsed) + " 秒";
    if (meter.textContent !== value) meter.textContent = value;
    for (const fighter of match.fighters) {
      const row = rows[fighter.slot];
      row.toggleAttribute("data-out", fighter.data === 0);
      const seconds = Math.ceil((fighter.proteinUntil - match.tick) / match.tickRate);
      const summary = fighter.data > 0 ? fighter.data + " 资料 · " + match.combatDp(fighter) + " DP"
        + (seconds > 0 ? " · 蛋白质 " + seconds + "s" : "") : "已淘汰";
      const stats = row.lastElementChild!;
      if (stats.textContent !== summary) stats.textContent = summary;
    }
    if (match.winner) status.textContent = "胜利者 · " + match.winner.form.name;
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
    battle = next;
    finishAge = 0;
    match = new ArenaMatch(config, next);
    clock = new SimulationClock(match.tickRate);
    rows = match.fighters.map(fighter => {
      sprites.preload(fighter.form);
      const row = document.createElement("li");
      row.title = fighter.skills.map(s => s.name + " · " + s.label + " · 冷却 " + s.cooldown + " 秒").join("\n");
      const portrait = sprites.portrait(fighter.form.frames[0], fighter.form, fighter.form.name, "icon");
      row.append(portrait, text("span", ""));
      return row;
    });
    fighters.replaceChildren(...rows);
    output.hidden = setup.hidden = true;
    running.hidden = false;
    status.textContent = "";
    syncPlayback();
  }

  toggle.disabled = false;
  toggle.addEventListener("click", () => {
    const open = panel.hidden;
    if (open) onSwitch();
    panel.hidden = !open;
    field.dataset.mode = open ? "arena" : "pasture";
    title.textContent = open ? "生存角斗场" : "数码牧场";
    toggle.textContent = open ? "返回牧场" : "角斗场";
    toggle.setAttribute("aria-expanded", String(open));
    if (open && !match) updateLobby();
    syncPlayback();
  });
  window.addEventListener("resize", () => { if (!panel.hidden) paint(); });
  document.addEventListener("visibilitychange", syncPlayback);
  source.addEventListener("focus", updateChoices);
  add.addEventListener("click", () => {
    try { addPlayer(selectedEntry(), true); status.textContent = ""; } catch (error) { reportError(error); }
  });
  get("arena-import").addEventListener("submit", event => {
    event.preventDefault();
    try {
      const result = readArenaCode(config, input.value);
      if ("battle" in result) begin(result.battle);
      else { addPlayer(result.entry, false); status.textContent = ""; }
      input.value = "";
    } catch (error) { reportError(error); }
  });
  start.addEventListener("click", () => {
    try {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      begin(prepareArenaBattle(config, players.map(player => player.entry), seed));
    } catch (error) { reportError(error); }
  });
  get("arena-return").addEventListener("click", () => {
    battle = match = clock = undefined;
    output.hidden = running.hidden = true;
    setup.hidden = false;
    status.textContent = "";
    updateLobby();
    syncPlayback();
  });
  get("arena-share").addEventListener("click", () => { if (battle) showCode(encodeArenaBattle(config, battle)); });
  get("arena-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(outputCode.value);
      if (!match?.winner) status.textContent = "已复制。";
    } catch {
      outputCode.focus();
      outputCode.select();
    }
  });
}
