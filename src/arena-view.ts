import { ARENA_HEIGHT, ARENA_WIDTH, arenaFloor, type ArenaFighter, type ArenaMatch } from "./arena.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";
import { dragonFlight, drawCombat, drawDragonCracks, drawDragonPressure, drawFighterAura, drawKickTrail, drawWarnings } from "./arena-effects.js";
import { drawEvolutionEgg } from "./field-effects.js";
import { drawMiracleEggs, goldenAura, type MiraclePhase } from "./miracle-effects.js";
import { independentRemaining, shieldState, skillGuard, skillProgress } from "./arena-combat.js";

export const ARENA_SPRITE_SIZE = 74;

// The ring is shared by the lobby and every match, in logical arena coordinates.
let backdrop: HTMLCanvasElement | undefined;
let motionQuery: MediaQueryList | undefined;
function arenaBackdrop() {
  if (backdrop) return backdrop;
  backdrop = document.createElement("canvas");
  backdrop.width = ARENA_WIDTH;
  backdrop.height = ARENA_HEIGHT;
  const ctx = backdrop.getContext("2d")!;
  const { left, right, top, bottom } = arenaFloor;
  const w = right - left, h = bottom - top;
  const cx = left + w / 2, cy = top + h / 2;
  ctx.fillStyle = "#08151c";
  ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
  // Recessed stands, banks of LEDs and hazard stripes on the apron.
  for (const side of [1, -1]) {
    ctx.save();
    if (side < 0) { ctx.translate(ARENA_WIDTH, 0); ctx.scale(-1, 1); }
    for (let y = 8; y < ARENA_HEIGHT; y += 14) {
      for (let x = 4; x < 255; x += 12) {
        ctx.fillStyle = ((x + y * 3) % 19 < 5 ? "#255058" : "#112b35");
        ctx.fillRect(x, y, 6, 4);
      }
    }
    const light = ctx.createRadialGradient(50, 36, 10, 50, 36, 228);
    light.addColorStop(0, "#48dac855");
    light.addColorStop(1, "#22536800");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 280, 270);
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = i < 6 ? "#84e5d7" : "#4b827f";
      ctx.fillRect(25 + 15 * i, 29, 11, 6);
      ctx.fillRect(25 + 15 * i, 39, 11, 3);
    }
    ctx.fillStyle = "#142c34";
    ctx.fillRect(24, 102, 27, 326);
    for (let i = 0; i < 13; i++) {
      ctx.fillStyle = i % 5 < 3 ? "#72cfc1" : "#356168";
      ctx.fillRect(34, 114 + i * 24, 7, 15);
    }
    ctx.transform(1, 0, -.65, 1, 0, 0);
    ctx.fillStyle = "#b99152";
    for (let i = 0; i < 7; i++) ctx.fillRect(445 + i * 17, 487, 9, 11);
    ctx.restore();
  }
  ctx.fillStyle = "#061015";
  ctx.fillRect(left - 25, top - 27, w + 50, h + 48);
  ctx.fillStyle = "#25434a";
  ctx.fillRect(left - 18, top - 20, w + 36, h + 34);
  const mat = ctx.createRadialGradient(cx, cy, 10, cx, cy, w * .56);
  mat.addColorStop(0, "#1e4247");
  mat.addColorStop(1, "#10282f");
  ctx.fillStyle = mat;
  ctx.fillRect(left, top, w, h);
  ctx.strokeStyle = "#639a9d38";
  ctx.beginPath();
  for (let x = cx - 360; x < right; x += 30) { ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
  for (let y = top + 30; y < bottom; y += 30) { ctx.moveTo(left, y); ctx.lineTo(right, y); }
  ctx.stroke();
  ctx.strokeStyle = "#66bfb74d";
  ctx.lineWidth = 3;
  for (const radius of [67, 78]) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i + .5) * Math.PI / 4;
      ctx.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.strokeStyle = "#79bcb84d";
  ctx.strokeRect(left + 12, top + 12, w - 24, h - 24);
  for (const offset of [-16, -9, -2]) {
    ctx.strokeStyle = offset === -16 ? "#86e0cc" : "#468887";
    ctx.strokeRect(left - 4, top + offset, w + 8, h + 1);
  }
  for (const x of [left - 5, right + 5]) for (const y of [top, bottom]) {
    ctx.fillStyle = "#10232b";
    ctx.fillRect(x - 12, y - 28, 24, 38);
    ctx.fillStyle = "#64807d";
    ctx.fillRect(x - 8, y - 24, 16, 29);
    ctx.fillStyle = "#ffcf78";
    ctx.fillRect(x - 8, y - 24, 16, 9);
  }
  return backdrop;
}

// A phase of 0, 1 or 2 lights the upper left, upper right or lower triangle.
export function hazardPhase(match: ArenaMatch) {
  const { arena, presentation } = match.config.settings;
  const ticks = match.tick - arena.shrinkSeconds * match.tickRate;
  return ticks < 0 ? undefined : (ticks / (presentation.effects.arena.triangleSeconds * match.tickRate)) % 3;
}

function drawHazard(ctx: CanvasRenderingContext2D, phase: number | undefined, reducedMotion: boolean) {
  const { left, right, top, bottom } = arenaFloor;
  const warning = phase !== undefined;
  ctx.save();
  ctx.translate((left + right) / 2, (top + bottom) / 2);
  ctx.strokeStyle = warning ? "#ee715bb0" : "#69bfb679";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 53, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = warning ? "#ff765f" : "#61aca4";
  ctx.globalAlpha = warning ? .9 : .65;
  ctx.beginPath();
  ctx.moveTo(-12.12, -7);
  ctx.lineTo(12.12, -7);
  ctx.lineTo(0, 14);
  ctx.fill();
  for (let i = 0; i < 3; i++) {
    ctx.rotate(Math.PI * 2 / 3);
    ctx.beginPath();
    ctx.moveTo(0, 14);
    ctx.lineTo(-18, 44);
    ctx.lineTo(18, 44);
    ctx.closePath();
    ctx.globalAlpha = warning ? .38 : .65;
    ctx.fill();
    if (phase === undefined) continue;
    const age = (phase - i + 3) % 3;
    // Hold the leading segment, then fade it as the next one comes on.
    const light = reducedMotion ? .7 : Math.max(0, Math.min(1, (1.35 - age) / .65));
    if (!light) continue;
    ctx.save();
    ctx.globalAlpha = light;
    ctx.shadowColor = "#ff5136";
    ctx.shadowBlur = 8;
    ctx.fillStyle = "#ff895d";
    ctx.strokeStyle = "#ffcf95";
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function arenaFrame(match: ArenaMatch, fighter: ArenaFighter) {
  const ticks = Math.max(1, Math.round(match.config.settings.presentation.animationSeconds * match.tickRate));
  return Math.floor((match.tick + fighter.slot) / ticks) % fighter.form.frames.length;
}

export function arenaPosition(fighter: ArenaFighter, fraction: number) {
  return {
    fighter,
    x: fighter.previousX + (fighter.x - fighter.previousX) * fraction,
    y: fighter.previousY + (fighter.y - fighter.previousY) * fraction
  };
}

interface FighterSprite {
  fighter: ArenaFighter;
  image: HTMLImageElement;
  x: number;
  y: number;
  width: number;
  height: number;
  mirror: number;
  tilt?: number;
}

// Test the displayed frame, front to back. A near miss never takes priority over a visible pixel.
export function pickArenaFighter(targets: readonly FighterSprite[], sprites: SpriteAssets, x: number, y: number, padding = 0) {
  let nearest: ArenaFighter | undefined;
  let distance = Infinity;
  for (let i = targets.length - 1; i >= 0; i--) {
    const hit = targets[i];
    const angle = hit.tilt ?? 0;
    const dx = (x - hit.x) * Math.cos(angle) + (y - hit.y) * Math.sin(angle);
    const dy = (y - hit.y) * Math.cos(angle) - (x - hit.x) * Math.sin(angle);
    const u = .5 + dx * hit.mirror / hit.width, v = .5 + dy / hit.height;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && sprites.hasVisiblePixel(hit.image, u, v)) return hit.fighter;
    if (padding > 0 && Math.abs(dx) <= hit.width / 2 + padding && Math.abs(dy) <= hit.height / 2 + padding) {
      const d = dx * dx + dy * dy;
      if (d < distance) { nearest = hit.fighter; distance = d; }
    }
  }
  return nearest;
}

export function drawBossAura(ctx: CanvasRenderingContext2D, x: number, y: number, seconds: number) {
  ctx.save();
  ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 8, 0, 0, 65);
  glow.addColorStop(0, "#edb4ff");
  glow.addColorStop(.55, "#9a33ffb0");
  glow.addColorStop(1, "#8027ff00");
  ctx.fillStyle = glow;
  ctx.fillRect(-65, -65, 130, 130);
  for (let i = 0; i < 20; i++) {
    const p = (seconds * .9 + i * .37) % 1;
    const side = i % 2 ? 1 : -1;
    const dx = side * (15 + i % 5 * 5 + Math.sin(p * 8 + i) * 7);
    const dy = 42 - p * 96;
    ctx.globalAlpha = Math.sin(p * Math.PI);
    ctx.fillStyle = i % 3 ? "#9432ff" : "#f4c1ff";
    ctx.beginPath();
    ctx.moveTo(dx - 5, dy);
    ctx.quadraticCurveTo(dx, dy + 10, dx + 5, dy);
    ctx.lineTo(dx + side * 7, dy - 14);
    ctx.lineTo(dx, dy - 9);
    ctx.lineTo(dx - side * 4, dy - 26);
    ctx.fill();
  }
  ctx.restore();
}

export function drawArena(canvas: HTMLCanvasElement, sprites: SpriteAssets, match?: ArenaMatch, fraction = 1, finishAge = 0, hideWinner = false, miracle?: MiraclePhase) {
  const display = canvas.getBoundingClientRect();
  const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const width = Math.max(1, Math.round(display.width * ratio));
  const height = Math.max(1, Math.round(display.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(width / ARENA_WIDTH, 0, 0, height / ARENA_HEIGHT, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const { left, right, top, bottom } = arenaFloor;
  const w = right - left, h = bottom - top;
  ctx.fillStyle = "#09171d";
  ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
  const time = match ? Math.max(0, match.tick - 1 + fraction) + finishAge * match.tickRate : 0;
  motionQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  const reducedMotion = motionQuery.matches;
  let shakeX = 0, shakeY = 0;
  if (match && !reducedMotion && !miracle) {
    let age = Infinity;
    for (const e of match.combat.events) {
      if (e.kind === "impact" && e.cast?.skill.dive) age = Math.max(0, time - e.tick) / match.tickRate;
    }
    if (age < .3) {
      const strength = (1 - age / .3) ** 2;
      shakeX = 5 * strength * Math.sin(age * 105);
      shakeY = 10 * strength * Math.cos(age * 85);
    } else if (match.combat.events.some(e => e.kind === "damage" && e.amount! >= match.config.settings.arena.heavyDamage
      && time - e.tick < .13 * match.tickRate)) {
      shakeX = 2 * Math.sin(time * 3);
      shakeY = 2 * Math.cos(time * 4);
    }
    ctx.translate(shakeX, shakeY);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(arenaBackdrop(), 0, 0);
  ctx.imageSmoothingEnabled = false;

  const targets: FighterSprite[] = [];
  if (!match) return targets;
  const phase = hazardPhase(match);
  drawHazard(ctx, phase, reducedMotion);
  if (phase !== undefined) {
    const ring = match.ring;
    ctx.fillStyle = "#ad505340";
    ctx.beginPath();
    ctx.rect(left, top, w, h);
    ctx.rect(ring.left, ring.top, ring.right - ring.left, ring.bottom - ring.top);
    ctx.fill("evenodd");
    ctx.strokeStyle = "#ffab96";
    ctx.lineWidth = 2;
    ctx.strokeRect(ring.left, ring.top, ring.right - ring.left, ring.bottom - ring.top);
  }

  drawDragonCracks(ctx, match, time, reducedMotion);
  drawWarnings(ctx, match, time, reducedMotion);
  const food = sprites.image(match.config.settings.food.sprite);
  for (const item of match.items) {
    if (item.kind === "meat" && food.complete && food.naturalWidth) {
      ctx.drawImage(food, item.x - 18, item.y - 18, 36, 36);
    } else {
      ctx.fillStyle = item.kind === "protein" ? "#f5d286" : "#eea482";
      ctx.fillRect(item.x - 9, item.y - 13, 18, 26);
      ctx.fillStyle = "#26363b";
      ctx.fillRect(item.x - 9, item.y - 7, 18, 3);
      if (item.kind === "protein") {
        ctx.fillRect(item.x - 4, item.y + 2, 8, 2);
        ctx.fillRect(item.x - 1, item.y - 1, 2, 8);
      }
    }
  }
  if (match.miracle) drawMiracleEggs(ctx, match, sprites, time, reducedMotion, miracle);
  const presentation = match.config.settings.presentation;
  const fighters = match.fighters.filter(fighter => fighter.data > 0 && !(hideWinner && match.winner === fighter))
    .map(fighter => {
      const cast = fighter.cast;
      const flight = !reducedMotion && cast?.diveStart !== undefined && match.tick >= cast.diveStart
        ? dragonFlight(cast, Math.max(time, cast.diveStart), fighter.grownSprite?.height ?? ARENA_SPRITE_SIZE, fighter.grownSprite?.width)
        : undefined;
      const { x, y } = flight ?? arenaPosition(fighter, fraction);
      return { fighter, x, y, flight };
    }).sort((a, b) => Number(!!a.flight) - Number(!!b.flight) || a.y - b.y);
  for (const { x, y, fighter, flight } of fighters) {
    const change = match.awakening?.slot === fighter.slot ? match.awakening : undefined;
    const before = change && miracle && miracle.evolve < 1;
    const progress = before && miracle.evolve > 0 ? (reducedMotion ? 1 : miracle.evolve) : 0;
    const form = before ? change.from : fighter.form;
    const grown = before ? undefined : fighter.grownSprite;
    ctx.fillStyle = "#07151bbb";
    ctx.beginPath();
    const shadowScale = (grown?.shadowScale ?? 1) * (flight?.scale ?? 1);
    ctx.ellipse(flight?.shadow.x ?? x, (flight?.shadow.y ?? y) + 2, 20 * shadowScale, 6 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    const index = arenaFrame(match, fighter);
    const image = sprites.image(form.frames[index % form.frames.length]);
    const cast = fighter.cast;
    let rise = cast?.charge ? 10 * cast.charge.filled / cast.charge.maximum
      : cast?.skill.effect === "gaia" ? 10 * (time - cast.start) / (cast.release - cast.start) : 0;
    if (!reducedMotion && cast?.skill.effect?.endsWith("Kick")) {
      const landing = cast.backstep ? cast.release - 1 : cast.start;
      if (time < landing) {
        const p = Math.max(0, (time - cast.start) / (landing - cast.start));
        rise = 4 * p * (1 - p) * 30;
      } else {
        rise = Math.sin((time - landing) / (cast.end - landing) * Math.PI) * 18;
      }
    }
    if (progress < .58 && image.complete && image.naturalWidth) {
      const size = ARENA_SPRITE_SIZE / Math.max(image.naturalWidth, image.naturalHeight);
      const w = (grown?.width ?? image.naturalWidth * size) * (flight?.scale ?? 1);
      const h = (grown?.height ?? image.naturalHeight * size) * (flight?.scale ?? 1);
      const centerY = flight?.centerY ?? y - rise - h / 2;
      if (change && !before) {
        ctx.save();
        ctx.translate(x, centerY);
        goldenAura(ctx, 0, 0, reducedMotion ? 0 : time / match.tickRate + (miracle?.age ?? 0));
        ctx.restore();
      }
      if (fighter.team === "boss") drawBossAura(ctx, x, centerY, reducedMotion ? 0 : time / match.tickRate);
      if (cast?.skill.effect?.endsWith("Kick")) drawKickTrail(ctx, cast, time, x, y, rise);
      if (flight && cast) drawDragonPressure(ctx, cast, flight.p);
      if (flight?.slam) {
        ctx.save();
        ctx.translate(x, centerY);
        ctx.rotate(Math.atan2(flight.shadow.y - y, flight.shadow.x - x));
        ctx.globalAlpha = flight.slam;
        for (let i = -3; i <= 3; i++) {
          const length = (55 + w * .45) * (1 - .13 * Math.abs(i));
          ctx.fillStyle = i % 2 ? "#ff913d" : "#fff5ae";
          ctx.fillRect(-w * .25 - length, i * w * .12, length, 3);
        }
        ctx.restore();
      }
      ctx.save();
      const mirror = spriteMirror(flight?.facing ?? fighter.facing, presentation.spriteSourceFacing);
      let tilt = flight?.tilt;
      const spin = fighter.lastCast;
      if (!reducedMotion && spin?.skill.effect === "spin" && !spin.cancelled
        && fighter.frozenUntil <= time && fighter.stunUntil <= time) {
        const p = (time - spin.release) / (spin.skill.recovery * match.tickRate);
        if (p > 0 && p < 1) tilt = p * Math.PI * 2;
      }
      targets.push({ fighter, image, x: x + shakeX, y: centerY + shakeY, width: w, height: h, mirror, tilt });
      ctx.translate(x, centerY);
      if (tilt) ctx.rotate(tilt);
      ctx.translate(0, h / 2);
      ctx.scale(mirror, 1);
      if (cast?.skill.type === "dash" && time >= cast.release) {
        for (let i = 3; i > 0; i--) {
          ctx.globalAlpha = .39 - i * .09;
          ctx.drawImage(image, -w / 2 + i * 12, -h - Math.sin(cast.angle) * i * 13, w, h);
        }
        ctx.globalAlpha = 1;
      }
      if (change && !before) {
        ctx.shadowColor = "#ffd33b";
        ctx.shadowBlur = 9;
      }
      if (!miracle && time - fighter.hitTick < .085 * match.tickRate) ctx.filter = "brightness(4)";
      ctx.drawImage(image, -w / 2, -h, w, h);
      ctx.restore();
    }
    if (progress) drawEvolutionEgg(ctx, { x, y }, ARENA_SPRITE_SIZE, progress);
    if (!flight) drawFighterAura(ctx, fighter, time, x, y - (cast?.backstep ? rise : 0));
  }
  drawCombat(ctx, match, sprites, time, miracle?.age);
  for (const { x, y, fighter, flight } of fighters) {
    if (flight) continue;
    const { lastCast } = fighter;
    const color = fighter.team === "boss" ? "#dd90ff" : fighter.proteinUntil > match.tick ? "#ffd589" : fighter.bot ? "#a9c1cd" : "#80f0d0";
    ctx.fillStyle = "#0a1820";
    ctx.fillRect(x - 28, y + 8, 56, 5);
    ctx.fillStyle = color;
    const pending = miracle && miracle.evolve < 1 && match.awakening?.slot === fighter.slot ? match.awakening : undefined;
    const ratio = pending ? (fighter.data - pending.bonus) / fighter.initialData : fighter.data / match.dataCap(fighter);
    ctx.fillRect(x - 28, y + 8, 56 * ratio, 5);
    const shield = skillGuard(fighter, match.tick) ? { guard: true, haste: false } : shieldState(fighter);
    if (shield && !match.winner) {
      ctx.save();
      ctx.translate(x - 38, y + 10);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#15202a";
      ctx.fillStyle = shield.guard ? "#ffdb78" : "#ff8048";
      ctx.beginPath();
      ctx.moveTo(-6, -5); ctx.lineTo(0, -7); ctx.lineTo(6, -5);
      ctx.lineTo(5, 3); ctx.lineTo(0, 8); ctx.lineTo(-5, 3); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      if (shield.haste) { ctx.moveTo(-3, 2); ctx.lineTo(0, -2); ctx.lineTo(3, 2); }
      else { ctx.moveTo(0, -4); ctx.lineTo(0, 4); }
      ctx.stroke();
      ctx.restore();
    }
    const charge = fighter.cast?.charge;
    if (charge && !match.winner) {
      ctx.fillStyle = "#0c1a22";
      ctx.fillRect(x - 28, y + 14, 56, 4);
      ctx.fillStyle = charge.filled < charge.minimum ? "#ff8245" : "#ffd568";
      ctx.fillRect(x - 28, y + 14, 56 * charge.filled / charge.maximum, 4);
    } else if (lastCast && !match.winner && fighter.skills.every(s => !s.cooldown && s.independentCooldown)) {
      const width = 58 / fighter.skills.length;
      fighter.skills.forEach((s, i) => {
        const remaining = independentRemaining(fighter, s, time);
        const progress = 1 - Math.min(1, remaining / match.ticks(s.independentCooldown!));
        ctx.fillStyle = "#0c1a22";
        ctx.fillRect(x - 28 + i * width, y + 14, width - 2, 3);
        ctx.fillStyle = s.color;
        ctx.fillRect(x - 28 + i * width, y + 14, (width - 2) * progress, 3);
      });
    } else if ((lastCast || fighter.chargeReset) && !match.winner && fighter.cooldownUntil > time) {
      ctx.fillStyle = "#0c1a22";
      ctx.fillRect(x - 28, y + 14, 56, 2);
      ctx.fillStyle = lastCast?.skill.color ?? color;
      ctx.fillRect(x - 28, y + 14, 56 * skillProgress(fighter, time, match.tickRate), 2);
    }
    if (miracle || !lastCast || lastCast.cancelled || fighter.stunUntil > time || fighter.frozenUntil > time || match.winner || time >= lastCast.start + match.tickRate * .7) continue;
    ctx.fillStyle = "#07151bf5";
    const label = lastCast.skill.name;
    ctx.font = "bold 17px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labelWidth = Math.min(176, ctx.measureText(label).width + 10);
    const effect = fighter.cast?.skill.effect;
    const lift = effect === "gaia" || lastCast.skill.missiles ? 50 : fighter.cast?.backstep ? 30 : effect?.endsWith("Kick") ? 18 : 0;
    const labelOffset = fighter.grownSprite ? fighter.grownSprite.height + 24 : 88;
    const top = Math.max(y - labelOffset - lift, Math.abs(x - ARENA_WIDTH / 2) < 156 ? 49 : 4);
    ctx.fillRect(x - labelWidth / 2, top, labelWidth, 21);
    ctx.fillStyle = lastCast.skill.color;
    ctx.fillRect(x - labelWidth / 2, top + 20, labelWidth, 2);
    ctx.fillText(label, x, top + 11, labelWidth - 8);
  }
  return targets;
}
