import { ARENA_HEIGHT, ARENA_WIDTH, arenaFloor, type ArenaFighter, type ArenaMatch } from "./arena.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";
import { drawCombat, drawFighterAura, drawWarnings } from "./arena-effects.js";

export const ARENA_SPRITE_SIZE = 74;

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

export function drawArena(canvas: HTMLCanvasElement, sprites: SpriteAssets, match?: ArenaMatch, fraction = 1, finishAge = 0, hideWinner = false) {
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
  if (match && match.combat.events.some(e => e.kind === "damage" && e.amount! >= match.config.settings.arena.heavyDamage
    && time - e.tick < .13 * match.tickRate) && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    ctx.translate(2 * Math.sin(time * 3), 2 * Math.cos(time * 4));
  }
  ctx.fillStyle = "#081216";
  ctx.fillRect(left - 19, top - 14, w + 38, h + 46);
  ctx.fillStyle = "#25515a";
  ctx.fillRect(left - 14, top - 12, w + 28, h + 37);
  ctx.fillStyle = "#17373e";
  ctx.fillRect(left, top, w, h);
  ctx.strokeStyle = "#335c63";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = left + 30; x < right; x += 30) { ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
  for (let y = top + 30; y < bottom; y += 30) { ctx.moveTo(left, y); ctx.lineTo(right, y); }
  ctx.stroke();
  ctx.strokeStyle = "#54908d";
  ctx.strokeRect(439, 232, 82, 82);
  ctx.strokeRect(454, 247, 52, 52);

  if (match && match.elapsed >= match.config.settings.arena.shrinkSeconds) {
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

  ctx.strokeStyle = "#7ad6c8";
  ctx.lineWidth = 3;
  for (const offset of [-16, -9, -2]) ctx.strokeRect(left - 4, top + offset, w + 8, h + 1);
  for (const [x, y] of [[left - 5, top], [right + 5, top], [left - 5, bottom], [right + 5, bottom]]) {
    ctx.fillStyle = "#10232b";
    ctx.fillRect(x - 8, y - 22, 16, 28);
    ctx.fillStyle = "#a3e4da";
    ctx.fillRect(x - 5, y - 22, 10, 6);
  }
  if (!match) return;
  drawWarnings(ctx, match, time);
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
  const { dataCap } = match.config.settings.arena;
  const presentation = match.config.settings.presentation;
  const fighters = match.fighters.filter(fighter => fighter.data > 0 && !(hideWinner && match.winner === fighter))
    .map(fighter => arenaPosition(fighter, fraction)).sort((a, b) => a.y - b.y);
  for (const { x, y, fighter } of fighters) {
    const { form } = fighter;
    ctx.fillStyle = "#07151bbb";
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 20, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    const index = arenaFrame(match, fighter);
    const image = sprites.image(form.frames[index]);
    if (image.complete && image.naturalWidth) {
      const size = ARENA_SPRITE_SIZE / Math.max(image.naturalWidth, image.naturalHeight);
      const w = image.naturalWidth * size, h = image.naturalHeight * size;
      ctx.save();
      const cast = fighter.cast;
      const rise = cast?.skill.effect === "gaia" ? 10 * (time - cast.start) / (cast.release - cast.start) : 0;
      ctx.translate(x, y - rise);
      ctx.scale(spriteMirror(fighter.facing, presentation.spriteSourceFacing), 1);
      if (cast?.skill.type === "dash" && time >= cast.release) {
        for (let i = 3; i > 0; i--) {
          ctx.globalAlpha = .39 - i * .09;
          ctx.drawImage(image, -w / 2 + i * 12, -h - Math.sin(cast.angle) * i * 13, w, h);
        }
        ctx.globalAlpha = 1;
      }
      if (time - fighter.hitTick < .085 * match.tickRate) ctx.filter = "brightness(4)";
      ctx.drawImage(image, -w / 2, -h, w, h);
      ctx.restore();
    }
    drawFighterAura(ctx, fighter, time, x, y);
  }
  drawCombat(ctx, match, sprites, time);
  for (const { x, y, fighter } of fighters) {
    const { lastCast } = fighter;
    const color = fighter.proteinUntil > match.tick ? "#ffd589" : fighter.bot ? "#a9c1cd" : "#80f0d0";
    ctx.fillStyle = "#0a1820";
    ctx.fillRect(x - 28, y + 8, 56, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x - 28, y + 8, 56 * fighter.data / dataCap, 5);
    if (lastCast && !match.winner && fighter.cooldownUntil > time) {
      ctx.fillStyle = "#0c1a22";
      ctx.fillRect(x - 28, y + 14, 56, 2);
      ctx.fillStyle = lastCast.skill.color;
      ctx.fillRect(x - 28, y + 14, 56 * Math.max(0, (time - lastCast.start) / (fighter.cooldownUntil - lastCast.start)), 2);
    }
    if (!lastCast || match.winner || time >= lastCast.start + match.tickRate * .7) continue;
    ctx.fillStyle = "#07151bf5";
    const label = lastCast.skill.name;
    ctx.font = "bold 17px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labelWidth = Math.min(176, ctx.measureText(label).width + 10);
    const lift = fighter.cast?.skill.effect === "gaia" ? 50 : 0;
    const top = Math.max(y - 88 - lift, Math.abs(x - ARENA_WIDTH / 2) < 156 ? 49 : 4);
    ctx.fillRect(x - labelWidth / 2, top, labelWidth, 21);
    ctx.fillStyle = lastCast.skill.color;
    ctx.fillRect(x - labelWidth / 2, top + 20, labelWidth, 2);
    ctx.fillText(label, x, top + 11, labelWidth - 8);
  }
}
