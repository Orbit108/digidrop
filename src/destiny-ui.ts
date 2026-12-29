import { canExchange, chapters, decide, describe, exchanges, statusList, verdictInfo, verdictName,
  type Destiny, type Pair, type Fate } from "./destiny.js";
import { drawDestiny, type DestinyMotion } from "./destiny-scene.js";
import { armorAtlasPath } from "./armor-effects.js";
import { get, text } from "./dom.js";
import type { Form } from "./config.js";
import type { SpriteAssets } from "./sprites.js";
import type { SoundEffects } from "./sound.js";
import { formatData, type World } from "./world.js";

// Small, pixel-aligned marks mirror the sprites and stay legible at pasture scale.
const marks = {
  heal: "M3 2h3v1h1v1h2V3h1V2h3v1h2v2h1v4h-2v2h-2v2h-2v2H6v-2H4v-2H2V9H0V5h1V3h2z M3 4v1H2v2h2V6h1V4z",
  loss: "M9 0h5l-1 2h-1v2h-1v2h4L5 16H4l3-7H2z M1 2h2v1h1v2H3V4H1z M12 12h2v1h2v2h-2v-1h-2z",
  guard: "M7 0h2v1h3v1h3v7h-1v2h-2v2h-2v2H6v-2H4v-2H2V9H1V2h3V1h3z M8 3v10l2-2v-1h2V8h1V4h-3V3z",
  curse: "M5 1h6v1h2v2h2v7h-3v4h-2v-2H9v2H7v-2H6v2H4v-4H1V4h2V2h2z M3 6v3h4V7z M13 6 9 7v2h4z",
  bond: "M0 6h2V4h4v2h2v4H6V8H5V6H3v2H2v2h3v2H2v-1H0z M8 6h2v2h1v2h2V8h1V6h-3V4h3v1h2v5h-2v2h-4v-2H8z",
  rare: "M8 0l2 5 6 1-4 4 1 6-5-3-5 3 1-6-4-4 6-1z",
  final: "M8 0l3 5 5 3-5 3-3 5-3-5-5-3 5-3z M8 4 6 8l2 4 2-4z",
  eye: "M0 8Q8 -3 16 8Q8 19 0 8 M4 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M6 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0"
};

function mark(kind: keyof typeof marks) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", marks[kind]);
  path.setAttribute("fill-rule", "evenodd");
  svg.append(path);
  return svg;
}
const reversal = "虚弱转忍耐、中毒转再生、封印转恢复、破甲转护盾、倒计时转回馈，解除脆化。";

export function playDestiny(world: World, sprites: SpriteAssets, sound: SoundEffects, boss: Form,
  save: () => void, finish: (state: Destiny, forms: Pair<Form>) => void) {
  const field = get("destiny-field");
  const host = field.ownerDocument.defaultView!;
  const canvas = field.querySelector("canvas")!;
  const reduced = host.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const accept = get<HTMLButtonElement>("destiny-accept");
  const swap = get<HTMLButtonElement>("destiny-swap");
  const cards = get("destiny-cards");
  const team = get("destiny-team");
  const impact = get("destiny-impact");
  const future = get("destiny-next");
  const final = get("destiny-final");
  const hint = get("destiny-hint");
  const steps = get("destiny-steps");
  const charges = get("destiny-charges");
  const chapter = get("destiny-chapter");
  let run = world.state.destiny!;
  const form = (id: number) => world.form(world.state.entities.find(f => f.id === id)!);
  const forms: Pair<Form> = [form(run.ids[0]), form(run.ids[1])];
  for (const f of forms) sprites.preload(f);
  const facing = world.config.settings.presentation.spriteSourceFacing;
  let preview: Destiny | undefined;
  let motion: DestinyMotion | undefined;
  let frame: number;
  let stopped = false;
  let touchChoice: boolean | undefined;
  let idle = "";

  function paint(now: number) {
    drawDestiny(canvas, sprites, forms, boss, facing, run, preview, motion, now, reduced);
  }

  function meters(state: Destiny, prediction?: Destiny) {
    const baseline = motion ? run : state;
    const target = prediction ?? state;
    impact.replaceChildren(...target.players.map((p, i) => {
      const change = Math.max(0, p.hp) - baseline.players[i].hp;
      const shield = p.shield - baseline.players[i].shield;
      const label = change ? (change > 0 ? "+" : "−") + formatData(Math.abs(change))
        : shield ? "◇ " + (shield > 0 ? "+" : "−") + formatData(Math.abs(shield)) : "";
      return text("b", label, change < 0 ? "loss" : change > 0 ? "gain" : "shield");
    }));
    impact.classList.toggle("applied", !!motion);
    const rescue = prediction?.rescued && !state.rescued;
    team.replaceChildren(...state.players.map((f,i) => {
      const box = document.createElement("div");
      const after = prediction?.players[i];
      const shown = after ?? f;
      box.classList.toggle("critical", shown.hp <= shown.max * .25);
      const label = text("strong", forms[i].name);
      const data = text("span", formatData(Math.max(0,shown.hp)) + " / " + formatData(shown.max));
      const bar = text("div", "", "fate-meter");
      const fill = text("i", "");
      fill.style.width = 100*Math.max(0,f.hp)/f.max + "%";
      bar.append(fill);
      if (motion && !reduced) {
        const before = baseline.players[i];
        fill.animate([{width: 100*before.hp/before.max + "%"}, {width: fill.style.width}], {duration: 390, easing: "ease-out"});
      }
      if (after) {
        const a = 100*f.hp/f.max, b = 100*Math.max(0,after.hp)/after.max;
        const delta = text("i", "", b < a ? "loss" : "gain");
        delta.style.left = Math.min(a,b) + "%";
        delta.style.width = Math.abs(b-a) + "%";
        bar.append(delta);
      }
      const effects = text("div", "", "fate-effects");
      if (shown.shield) {
        const shield = text("span", "◇ " + formatData(shown.shield));
        effects.append(shield);
      }
      if (shown.hp <= 0) effects.append(text("b","⚠ 倒下"));
      else effects.append(statusList(shown) || (rescue ? "共鸣救援" : ""));
      box.append(label, data, bar, effects);
      return box;
    }));
  }

  function inspect(choice?: boolean) {
    if (stopped || motion) return;
    preview = choice === undefined ? undefined : decide(run, choice);
    field.classList.toggle("swapped", !!choice && !!preview);
    field.classList.toggle("preview", !!preview);
    accept.classList.toggle("selected", !!preview && !choice);
    swap.classList.toggle("selected", !!preview && !!choice);
    meters(run,preview);
    const rescue = preview?.rescued && !run.rescued;
    hint.dataset.tone = preview?.result === "lost" ? "danger" : rescue ? "gold" : "";
    if (!preview) hint.textContent = idle;
    else {
      const effect = preview.result === "lost" ? "试炼失败" : rescue ? "命运共鸣将救起伙伴"
        : preview.result === "won" ? "双方存活，试炼通过" : "已显示双方结算结果";
      hint.textContent = (touchChoice !== undefined ? "再点一次确认" : choice ? "交换预览" : "接受预览") + " · " + effect;
    }
    if (reduced) paint(0);
  }

  function explain(button: HTMLButtonElement, description: string) {
    button.title = description;
    const show = () => {
      if (motion || stopped) return;
      touchChoice = undefined;
      inspect();
      hint.textContent = description;
    };
    button.onmouseenter = button.onfocus = button.onclick = show;
    button.onmouseleave = button.onblur = () => inspect();
  }

  function showRound() {
    const index = run.choices.length, round = run.deck[index];
    field.classList.remove("resolving", "swapped", "preview");
    field.classList.toggle("judgment", index === 6);
    chapter.textContent = (index+1) + "/7 · " + chapters[index];
    steps.replaceChildren(...chapters.map((_,i) => text("i", "", i < index ? "done" : i === index ? "current" : "")));
    charges.replaceChildren(...Array.from({length: exchanges}, (_,i) => text("i", "", i < run.left ? "lit" : "")));
    charges.setAttribute("aria-label", "剩余 " + run.left + " 次");
    const shared = round[0] === round[1];
    idle = shared ? "共同裁决 · 本轮无法交换" : run.rescued ? "命运共鸣已使用 · 两只都要存活"
      : "共鸣可用 · 致命时伙伴可分出一半资料救援一次";
    cards.replaceChildren(...round.map(c => {
      const { kind, label } = describe(run,c);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.kind = kind;
      const face = text("span", "", "fate-face");
      const title = text("strong", c);
      title.prepend(mark(kind));
      // Keep action words together at line breaks on compact cards.
      const caption = label.replace(/损失|恢复|护盾|资料|伤害|伙伴/g, word => word[0] + "\u2060" + word[1]);
      face.append(title, text("span", caption));
      btn.append(face);
      explain(btn, c === "逆转" ? reversal : c + " · " + label);
      return btn;
    }));
    future.hidden = index === 6;
    const eventLabel = (c: Fate) => c + " · " + describe(run,c).label;
    if (!future.hidden) {
      const pair = run.deck[index+1];
      const row = document.createElement("button");
      row.type = "button";
      const heading = text("b","下轮预知");
      heading.prepend(mark("eye"));
      row.append(heading, ...pair.map((c,i) => {
        const item = text("span", c);
        item.dataset.kind = describe(run,c).kind;
        item.prepend(text("small", i ? "右" : "左"));
        return item;
      }));
      explain(row, eventLabel(pair[0]) + " ｜ " + eventLabel(pair[1]));
      future.replaceChildren(row);
    }
    const verdict = text("b", "终局 · " + verdictName(run.deck[6]));
    verdict.prepend(mark("final"));
    const details = text("span", "");
    const [left, right] = verdictInfo(run).split("　右 ");
    details.append(text("span", left));
    if (right) details.append(text("span", "右 " + right));
    final.replaceChildren(verdict, details);
    accept.disabled = false;
    swap.disabled = !canExchange(run);
    swap.textContent = shared ? "共同裁决" : run.left ? "交换命运" : "交换已用尽";
    inspect();
  }

  function choose(exchange: boolean) {
    if (motion || stopped) return;
    const after = world.chooseDestiny(run,exchange);
    if (!after) return;
    save();
    touchChoice = preview = undefined;
    meters(run);
    field.classList.remove("preview");
    field.classList.toggle("swapped", exchange);
    field.classList.add("resolving");
    accept.classList.remove("selected");
    swap.classList.remove("selected");
    const round = run.deck[run.choices.length];
    const effects = exchange ? [...round].reverse() : round;
    const rescue = run.rescued ? undefined : after.rescuedSide;
    const giver = effects.findIndex(c => c === "奉献" || c === "最后奉献");
    const taker = effects.indexOf("索取");
    const donor = giver >= 0 ? giver : taker >= 0 ? 1-taker : undefined;
    const duration = reduced ? .55 : (after.result ? 2.1 : rescue !== undefined ? 1.95 : 1.15);
    motion = { after, start: host.performance.now(), duration, rescue, donor };
    // Disabling the focused action fires blur, which must not reset the card positions.
    accept.disabled = swap.disabled = true;
    hint.dataset.tone = "";
    hint.textContent = exchange ? "命运交换 · 两张命运卡互换" : "接受命运";
    sound.play(exchange ? "toggle" : "click");
    if (reduced) frame = host.requestAnimationFrame(loop);
  }

  let applied = false;
  function loop(now: number) {
    if (stopped) return;
    if (motion) {
      const elapsed = (now-motion.start)/1000;
      const { after, rescue, duration } = motion;
      if (!applied && elapsed >= (reduced ? 0 : .48)) {
        applied = true;
        meters(after);
        const title = rescue !== undefined ? "命运共鸣 · 伙伴分出一半资料救援" :
          after.result === "won" ? "命运裁决 · 共同生还" : after.result === "lost" ? "羁绊断裂 · 试炼失败"
            : after.players.map((f,i) => {
              const n = f.hp - run.players[i].hp;
              return forms[i].name + (n >= 0 ? " +" : " −") + formatData(Math.abs(n));
            }).join("　");
        hint.textContent = title;
        hint.dataset.tone = rescue !== undefined ? "gold" : after.result === "lost" ? "danger" : "";
        sound.play(rescue !== undefined ? "hatch" : after.result === "lost" ? "death" : "pulse");
      }
      if (elapsed >= duration) {
        motion = undefined;
        applied = false;
        if (after.result) { finish(after,forms); return; }
        run = after;
        showRound();
      }
    }
    paint(now);
    if (motion || !reduced) frame = host.requestAnimationFrame(loop);
  }

  for (const btn of [accept, swap]) {
    const choice = btn === swap;
    btn.onpointerenter = e => { if (e.pointerType === "mouse") inspect(choice); };
    btn.onpointerleave = e => { if (e.pointerType === "mouse") inspect(); };
    btn.onfocus = () => inspect(choice);
    btn.onblur = () => { touchChoice = undefined; inspect(); };
    btn.onclick = e => {
      if ((e as PointerEvent).pointerType === "touch" && touchChoice !== choice) {
        touchChoice = choice;
        inspect(choice);
      } else choose(choice);
    };
  }
  // A resumed game can open before the first sprite frames are loaded.
  // Reduced motion does not keep a frame loop running while idle.
  const pending = reduced ? [armorAtlasPath, boss.frames[0], ...forms.map(f => f.frames[0])]
    .map(path => sprites.image(path)).filter(image => !image.complete) : [];
  const refresh = () => paint(host.performance.now());
  for (const image of pending) image.addEventListener("load", refresh, { once: true });
  showRound();
  loop(host.performance.now());
  return () => {
    stopped = true;
    host.cancelAnimationFrame(frame);
    for (const image of pending) image.removeEventListener("load", refresh);
    for (const btn of [accept,swap]) {
      btn.onpointerenter = btn.onpointerleave = btn.onfocus = btn.onblur = btn.onclick = null;
    }
    team.replaceChildren();
    cards.replaceChildren();
    future.replaceChildren();
  };
}
