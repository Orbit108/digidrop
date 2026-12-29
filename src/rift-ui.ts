import { armors, type Armor } from "./armor.js";
import { armorAtlasPath } from "./armor-effects.js";
import { ARENA_HEIGHT, ARENA_WIDTH, ArenaMatch } from "./arena.js";
import type { ArenaConfig } from "./arena-skills.js";
import { drawArena, drawBossAura } from "./arena-view.js";
import { playDestiny } from "./destiny-ui.js";
import type { Destiny, Pair } from "./destiny.js";
import type { Form } from "./config.js";
import { get, text } from "./dom.js";
import { miraclePhase } from "./miracle-effects.js";
import { SimulationClock } from "./simulation-clock.js";
import type { SoundEffects } from "./sound.js";
import type { SpriteAssets } from "./sprites.js";
import { formatData, type World } from "./world.js";

export function bindRift(world: World, config: ArenaConfig, sprites: SpriteAssets, sound: SoundEffects,
  onToggle: () => void, save: () => void) {
  const portal = get<HTMLButtonElement>("rift");
  const countdown = get("rift-countdown");
  const viewport = get("viewport");
  const dialog = get<HTMLDialogElement>("rift-dialog");
  const title = get("rift-title");
  const close = get("rift-close");
  const boss = get("rift-boss");
  const abandon = get("rift-abandon");
  const confirm = get<HTMLDialogElement>("rift-confirm");
  const confirmTitle = get("rift-confirm-title");
  const confirmMessage = get("rift-confirm-message");
  const portrait = get<HTMLImageElement>("rift-portrait");
  const name = get("rift-name");
  const risk = get("rift-risk");
  const selection = get("rift-selection");
  const rule = get("rift-rule");
  const party = get("rift-party");
  const stage = get("rift-stage");
  const destiny = get("destiny");
  const pair = get("destiny-pair");
  let stopDestiny: (() => void) | undefined;
  const drop = get("rift-drop");
  const loot = get<HTMLImageElement>("rift-armor");
  loot.src = sprites.image(armorAtlasPath).src;
  const summary = get("rift-result");
  const feature = get("rift-feature");
  const star = get<HTMLImageElement>("rift-star");
  const starName = get("rift-star-name");
  const damage = get("rift-damage");
  const record = get("rift-awakening");
  const rewards = get("rift-rewards");
  const prize = get("rift-prize");
  const gain = get("rift-gain");
  const aura = get<HTMLCanvasElement>("rift-aura");
  const canvas = get<HTMLCanvasElement>("rift-arena");
  const action = get<HTMLButtonElement>("rift-action");
  const status = get("rift-status");
  const { partySize, reward } = config.settings.rift;
  const chosen = new Set<number>();
  let stopPlayback: (() => void) | undefined;
  let stopAura: (() => void) | undefined;
  let expiryTimer: number | undefined;
  let displayedSeconds = -1;

  // Keep trial dialogs over the pasture even with the collection open to its right.
  function position() {
    if (!dialog.open) return;
    const field = viewport.getBoundingClientRect();
    const host = dialog.ownerDocument.defaultView!;
    for (const panel of [dialog, confirm]) {
      if (!panel.open) continue;
      panel.style.maxWidth = Math.min(field.width, host.innerWidth - 16) + "px";
      const { offsetWidth: w, offsetHeight: h } = panel;
      panel.style.left = Math.max(8, Math.min(host.innerWidth - w - 8, field.left + (field.width - w) / 2)) + "px";
      panel.style.top = Math.max(8, Math.min(host.innerHeight - h - 8, field.top + (field.height - h) / 2)) + "px";
    }
  }
  const layout = new ResizeObserver(position);

  // Recheck wall time after sleep even when the simulation is paused.
  function checkPausedRift() {
    // Completed attempts can finish their replay or result screen.
    const pending = dialog.dataset.view === "selection" || !!world.state.destiny;
    if (!world.expireRift()) {
      const deadline = world.state.riftExpiresAt;
      if (deadline !== undefined) expiryTimer = window.setTimeout(checkPausedRift, Math.min(1000, deadline - Date.now()));
      return;
    }
    save();
    if (dialog.open && pending) {
      confirm.close();
      dialog.close();
    } else onToggle();
  }

  function update(active: boolean) {
    const armor = world.state.rift;
    portal.hidden = !armor || !active;
    if (expiryTimer !== undefined) {
      window.clearTimeout(expiryTimer);
      expiryTimer = undefined;
    }
    if (!armor) return;
    if (!active) return checkPausedRift();
    const seconds = world.riftSecondsLeft;
    if (seconds !== displayedSeconds) {
      displayedSeconds = seconds;
      countdown.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      countdown.classList.toggle("urgent", seconds <= 60);
    }
    const label = (world.state.destiny ? "继续" : "") + armor + "试炼";
    if (portal.getAttribute("aria-label") !== label) {
      portal.dataset.armor = armor;
      portal.setAttribute("aria-label", label);
    }
  }

  function selectParty(size: number) {
    const candidates = world.riftCandidates();
    chosen.clear();
    function count() {
      action.disabled = chosen.size !== size;
      status.textContent = candidates.length < size
        ? `可出战 ${candidates.length} 只，还需 ${size - candidates.length} 只。关闭后仍可参加试炼。`
        : `已选 ${chosen.size} / ${size}`;
      for (const button of party.querySelectorAll("button")) {
        button.disabled = chosen.size === size && button.getAttribute("aria-pressed") !== "true";
        if (world.dungeon?.armor === "命运") {
          const index = [...chosen].indexOf(Number(button.dataset.id));
          button.dataset.side = ["左", "右"][index] ?? "";
        }
      }
    }
    party.replaceChildren(...candidates.map(body => {
      const form = world.form(body);
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.id = String(body.id);
      button.setAttribute("aria-pressed", "false");
      const image = new Image();
      image.src = sprites.image(form.frames[0]).src;
      image.alt = "";
      const info = document.createElement("span");
      const identity = text("strong", form.name);
      identity.append(text("small", form.stageName));
      info.append(identity, text("span", `${formatData(body.data)} 资料 · ${world.combatDp(body)} DP`, "form-meta"));
      button.append(image, info);
      button.onclick = () => {
        if (chosen.has(body.id)) chosen.delete(body.id);
        else if (chosen.size < size) chosen.add(body.id);
        button.setAttribute("aria-pressed", String(chosen.has(body.id)));
        count();
      };
      return button;
    }));
    count();
  }

  type Result = NonNullable<ReturnType<World["challengeRift"]>>;

  function showResult(result: Result | { won: boolean; destiny: Destiny; forms: Pair<Form> }, armor: Armor, bossId: string) {
    const { won } = result;
    const mvp = "mvp" in result ? result.mvp : undefined;
    const form = config.forms.get(mvp?.formId ?? bossId)!;
    stage.hidden = true;
    dialog.dataset.view = won ? "victory" : "defeat";
    title.textContent = armor + "试炼 · " + (won ? "挑战成功" : "挑战失败");
    summary.hidden = close.hidden = false;
    feature.textContent = won ? "MVP" : "试炼首领";
    star.src = sprites.image(form.frames[0]).src;
    starName.textContent = won ? form.name : `${form.name}（${form.stageName}）`;
    damage.hidden = !mvp;
    if (mvp) damage.textContent = `对首领造成 ${formatData(mvp.damage)} 点伤害`;
    pair.hidden = true;
    star.hidden = false;
    record.hidden = true;
    if ("destiny" in result) {
      const { destiny: run, forms } = result;
      record.hidden = false;
      record.textContent = `交换 ${run.choices.filter(Boolean).length} 次 · 命运共鸣 ${Number(run.rescued)} 次`;
      if (won) {
        feature.textContent = "共同生还";
        star.hidden = true;
        pair.hidden = false;
        const crest = text("span", "");
        const atlas = sprites.image(armorAtlasPath).cloneNode() as HTMLImageElement;
        atlas.style.left = -100 * armors.indexOf("命运") + "%";
        atlas.alt = "命运徽章";
        crest.append(atlas);
        pair.replaceChildren(sprites.image(forms[0].frames[0]).cloneNode(), crest, sprites.image(forms[1].frames[0]).cloneNode());
        starName.textContent = forms.map(f => f.name).join(" · ");
      } else {
        damage.hidden = false;
        damage.textContent = `第 ${run.choices.length} 轮未能通过`;
      }
    } else if (result.awakening) {
      record.hidden = false;
      const { from, to } = result.awakening;
      record.textContent = `奇迹觉醒 · ${from.name} → ${to.name}`;
    }
    aura.hidden = won;
    drop.hidden = !won;
    drop.style.removeProperty("left");
    drop.style.removeProperty("top");
    rewards.prepend(drop);
    prize.textContent = won ? `${armor}装甲 ×1` : "全体参战数码兽退化一阶";
    gain.textContent = won ? `每只参战数码兽获得 ${formatData(reward)} 点资料` : "已保留原有数码资料";
    if (won) {
      sound.play("land");
    } else {
      const ctx = aura.getContext("2d")!;
      const host = dialog.ownerDocument.defaultView!;
      const reduced = host.matchMedia("(prefers-reduced-motion: reduce)").matches;
      let frame: number;
      function draw(now: number) {
        ctx.clearRect(0, 0, aura.width, aura.height);
        drawBossAura(ctx, 80, 81, now / 1000);
        if (!reduced) frame = host.requestAnimationFrame(draw);
      }
      draw(0);
      if (!reduced) stopAura = () => host.cancelAnimationFrame(frame);
    }
    status.textContent = "";
    action.textContent = "返回牧场";
    action.onclick = () => dialog.close();
    dialog.scrollTop = 0;
    position();
    action.focus({ preventScroll: true });
  }

  function play(result: Result, armor: Armor) {
    const match = new ArenaMatch(config, result.battle);
    const enemy = match.fighters.find(f => f.team === "boss")!;
    const host = dialog.ownerDocument.defaultView!;
    const clock = new SimulationClock(match.tickRate);
    let frame: number;
    let endedAt: number | undefined;
    let gatheringAt: number | undefined;
    let revealed = false;
    if (result.awakening) sprites.preload(result.awakening.to);
    stopPlayback = () => {
      host.cancelAnimationFrame(frame);
      sound.updateEvolution();
      sound.setMiracleMusic(false);
    };
    dialog.dataset.view = "battle";
    loot.style.left = -100 * armors.indexOf(armor) + "%";
    selection.hidden = boss.hidden = close.hidden = true;
    stage.hidden = false;
    action.textContent = "跳过战斗";
    action.onclick = finish;
    position();
    dialog.scrollTop = 0;
    function finish() {
      stopPlayback?.();
      stopPlayback = undefined;
      showResult(result, armor, enemy.formId);
    }
    function animate(now: number) {
      if (!match.winner && gatheringAt === undefined) {
        clock.advance(now, () => {
          if (gatheringAt !== undefined) return;
          match.step();
          for (const cue of match.combat.sounds) sound.play(cue);
          if (match.awakening && !revealed) {
            gatheringAt = now;
            sound.setMiracleMusic(true);
            status.textContent = "奇迹觉醒 · 数据汇聚";
          }
        });
      }
      // Only pause the presentation. No attacks, zone ticks or cooldowns elapse during the reveal.
      if (gatheringAt !== undefined) {
        const phase = miraclePhase(match, (now - gatheringAt) / 1000);
        if (phase.gather === 1) {
          sound.updateEvolution(phase.evolve, phase.reveal);
          const { from, to, cap, slot } = match.awakening!;
          revealed = phase.evolve === 1;
          const message = revealed
            ? `${to.name} · 资料回满 ${formatData(cap)} · 伤害 ×${match.fighters[slot].damageScale}`
            : from.name + " · 跃迁进化中";
          if (status.textContent !== message) status.textContent = message;
        }
        if (phase.reveal < 1) {
          drawArena(canvas, sprites, match, 1, 0, false, phase);
          frame = host.requestAnimationFrame(animate);
          return;
        }
        gatheringAt = undefined;
        clock.resume(now);
      }
      if (match.winner) {
        endedAt ??= now;
        const age = (now - endedAt) / 1000;
        if (result.won && age >= .35 && drop.hidden) {
          stage.append(drop);
          drop.style.left = 100 * enemy.x / ARENA_WIDTH + "%";
          drop.style.top = 100 * Math.max(70, enemy.y - 35) / ARENA_HEIGHT + "%";
          drop.hidden = false;
        }
        if (age >= 1.25) return finish();
        drawArena(canvas, sprites, match, 1, age);
      } else drawArena(canvas, sprites, match, clock.interpolation);
      const alive = match.fighters.filter(f => f.team === "party" && f.data).length;
      const meter = `我方 ${alive}/${partySize} · ${enemy.form.name} ${formatData(enemy.data)} 资料`;
      if (status.textContent !== meter) status.textContent = meter;
      frame = host.requestAnimationFrame(animate);
    }
    const now = host.performance.now();
    clock.resume(now);
    animate(now);
  }

  function continueDestiny(bossForm: Form) {
    dialog.dataset.view = "destiny";
    selection.hidden = boss.hidden = action.hidden = status.hidden = true;
    destiny.hidden = false;
    loot.style.left = -100 * armors.indexOf("命运") + "%";
    dialog.scrollTop = 0;
    close.before(abandon);
    stopDestiny = playDestiny(world, sprites, sound, bossForm, () => {
      abandon.hidden = !world.state.destiny;
      save();
    }, (run, forms) => {
      stopDestiny?.();
      stopDestiny = undefined;
      destiny.hidden = true;
      action.hidden = status.hidden = action.disabled = false;
      showResult({ won: run.result === "won", destiny: run, forms }, "命运", bossForm.id);
    });
    position();
  }

  portal.onclick = () => {
    const dungeon = world.dungeon;
    if (!dungeon || dialog.open || portal.hidden) return;
    const form = config.forms.get(dungeon.boss)!;
    const armor = dungeon.armor;
    sprites.preload(form);
    title.textContent = armor + "试炼";
    const isDestiny = armor === "命运";
    dialog.classList.toggle("fate", isDestiny);
    const size = isDestiny ? 2 : partySize;
    name.textContent = isDestiny ? form.name + "（装甲体） · 命运交换" : `${form.name}（${form.stageName}） · ${formatData(dungeon.data)} 资料`;
    portrait.src = sprites.image(form.frames[0]).src;
    risk.textContent = `胜利掉落${armor}装甲 ×1，每只 +${formatData(reward)} 资料。失败全队退化一阶。`;
    rule.textContent = isDestiny
      ? "选择 2 只成长期或成熟期数码兽，按选择顺序分左右。交换命运卡，让双方共同活过 7 轮。关闭后可继续。"
      : `选择 ${partySize} 只成长期或成熟期数码兽，可混编。`;
    dialog.dataset.view = "selection";
    boss.append(abandon);
    abandon.hidden = false;
    close.hidden = boss.hidden = selection.hidden = false;
    summary.hidden = stage.hidden = drop.hidden = destiny.hidden = true;
    action.hidden = status.hidden = false;
    action.textContent = "开始试炼";
    selectParty(size);
    action.onclick = () => {
      if (!dialog.open || world.dungeon !== dungeon) return;
      if (isDestiny) {
        if (!world.startDestiny([...chosen])) {
          selectParty(size);
          status.textContent = "队伍已变化，请重新选择。";
          return;
        }
        save();
        continueDestiny(form);
        return;
      }
      const result = world.challengeRift([...chosen]);
      if (!result) {
        selectParty(size);
        status.textContent = "队伍已变化，请重新选择。";
        return;
      }
      save();
      play(result, armor);
    };
    if (world.state.destiny) continueDestiny(form);
    dialog.showModal();
    layout.observe(viewport);
    layout.observe(dialog);
    position();
    dialog.scrollTop = 0;
    onToggle();
  };
  close.onclick = () => dialog.close();
  abandon.onclick = () => {
    if (!dialog.open || !world.dungeon) return;
    confirmTitle.textContent = `放弃${world.state.rift}试炼？`;
    confirmMessage.textContent = world.state.destiny
      ? "裂隙将立即消失，本局进度会清除。两名队员将恢复养成，不会退化。"
      : "裂隙将立即消失，无法再挑战本次试炼。";
    confirm.showModal();
    position();
  };
  get("rift-cancel").onclick = () => confirm.close();
  get("rift-confirm-abandon").onclick = () => {
    if (!dialog.open || !confirm.open || !world.abandonRift()) return;
    save();
    confirm.close();
    dialog.close();
  };
  dialog.oncancel = event => {
    if (stopPlayback) {
      event.preventDefault();
      action.click();
    }
  };
  dialog.onclose = () => {
    confirm.close();
    layout.disconnect();
    stopDestiny?.();
    stopDestiny = undefined;
    stopAura?.();
    stopAura = undefined;
    action.onclick = null;
    party.replaceChildren();
    stopPlayback?.();
    stopPlayback = undefined;
    onToggle();
  };
  return { dialog, update };
}
