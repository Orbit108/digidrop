import type { ArenaFighter, ArenaMatch } from "./arena.js";
import { drawDigitama, drawDisintegration } from "./field-effects.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";

type Context = CanvasRenderingContext2D;
const unit = (n: number) => Math.min(1, Math.max(0, n));
const gold = "#ffcb43";
export interface MiraclePhase {
  age: number;
  gather: number;
  evolve: number;
  reveal: number;
}

// Run on the presentation clock only. Let the last fallen ally finish turning into an egg.
export function miraclePhase(match: ArenaMatch, age: number): MiraclePhase {
  const { presentation, evolution } = match.config.settings;
  let wait = 0;
  for (const f of match.fighters) {
    if (f.eggTick !== undefined) {
      wait = Math.max(wait, presentation.effects.deathSeconds - (match.tick - f.eggTick) / match.tickRate);
    }
  }
  const transfer = 2.2;
  const duration = match.ticks(evolution.durationSeconds) / match.tickRate;
  const complete = match.ticks(presentation.effectSeconds) / match.tickRate;
  const elapsed = age - wait - transfer;
  return { age, gather: unit((age - wait) / transfer), evolve: unit(elapsed / duration),
    reveal: unit((elapsed - duration) / complete) };
}

function light(ctx: Context, x: number, y: number, radius: number) {
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius);
  halo.addColorStop(0, "#fffde1");
  halo.addColorStop(.3, "#ffdc58ce");
  halo.addColorStop(.65, "#ffac1275");
  halo.addColorStop(1, "#f9b01400");
  ctx.fillStyle = halo;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export function goldenAura(ctx: Context, x: number, y: number, seconds: number) {
  ctx.save();
  light(ctx, x, y, 76);
  for (let i = 0; i < 24; i++) {
    const p = (i * .381 + seconds * .76) % 1;
    const dx = (i % 2 ? -1 : 1) * (23 + i % 7 * 4 + 5 * Math.sin(i + p * 6));
    ctx.globalAlpha = Math.sin(p * Math.PI);
    ctx.fillStyle = i % 3 ? gold : "#fffed9";
    ctx.fillRect(x + dx, y + 46 - p * 98, 3, i % 4 ? 10 : 26);
    ctx.fillRect(x + dx - 4, y + 50 - p * 98, 11, 2);
  }
  ctx.restore();
}

export function drawMiracleEggs(ctx: Context, match: ArenaMatch, sprites: SpriteAssets, time: number,
  reduced: boolean, phase?: MiraclePhase) {
  const { awakening, tickRate } = match;
  const { spriteSourceFacing, effects } = match.config.settings.presentation;
  for (const f of match.fighters) {
    if (f.eggTick === undefined) continue;
    const donated = awakening && f.eggTick <= awakening.tick;
    const elapsed = (time - f.eggTick) / tickRate + (phase?.age ?? 0);
    const p = reduced || (donated && !phase) ? 1 : unit(elapsed / effects.deathSeconds);
    if (p < 1) {
      const image = sprites.image(f.form.frames[0]);
      const { naturalWidth: width, naturalHeight: height } = image;
      if (width && height) {
        const scale = 74 / Math.max(width, height);
        drawDisintegration(ctx, f, { image, source: { x: 0, y: 0, width, height },
          width: width * scale, height: height * scale, mirror: spriteMirror(f.facing, spriteSourceFacing) }, p, f.slot, gold);
      }
    }
    if (p < .74) continue;
    const energy = donated ? unit(1 - (phase?.gather ?? 1) / .72) : 1;
    const seconds = reduced ? 0 : time / tickRate + (phase?.age ?? 0);
    ctx.save();
    ctx.translate(f.x, f.y - 19);
    const opacity = unit((p - .74) / .26);
    ctx.globalAlpha = opacity;
    drawDigitama(ctx, gold);
    if (energy > 0) {
      ctx.globalAlpha = opacity * energy * .45;
      light(ctx, 0, 0, 42);
      for (let i = 0; i < 14; i++) {
        const seed = i + f.slot * 17;
        const u = (seconds * (.48 + i % 3 * .09) + seed * .618) % 1;
        const dx = (i % 2 ? 1 : -1) * (16 + seed * 11 % 18 + 4 * Math.sin(seed + u * 5));
        ctx.globalAlpha = opacity * energy * Math.min(1, Math.sin(u * Math.PI) * 1.7);
        bit(ctx, dx, 28 - u * 68, 4 + i % 3 * 2, seed);
      }
    }
    ctx.restore();
    if (donated && phase && phase.gather > 0 && phase.gather < 1) {
      stream(ctx, f, match.fighters[awakening.slot], phase.gather, reduced);
    }
  }
  if (awakening && phase && phase.gather > .32 && phase.evolve < .45) {
    const f = match.fighters[awakening.slot];
    ctx.save();
    ctx.globalAlpha = unit((phase.gather - .32) / .68) * (1 - phase.evolve / .45);
    light(ctx, f.x, f.y - 35, 78);
    ctx.restore();
  }
}

function bit(ctx: Context, x: number, y: number, size: number, seed: number) {
  const color = seed % 3 ? "#ffcc36" : "#fff7b0";
  const left = Math.round(x - size / 2), top = Math.round(y - size / 2);
  ctx.fillStyle = "#ffad1440";
  ctx.fillRect(left - 2, top - 2, size + 4, size + 4);
  if (seed % 4 === 0 && size >= 7) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(left, top, size, size);
  } else {
    ctx.fillStyle = color;
    ctx.fillRect(left, top, size, size);
  }
}

// Interleave packets of squares and binary digits on parallel paths. Both ends stay on the field.
function stream(ctx: Context, egg: ArenaFighter, hero: ArenaFighter, p: number, reduced: boolean) {
  const dx = hero.x - egg.x, dy = hero.y - 35 - (egg.y - 19);
  const length = Math.hypot(dx, dy);
  const bend = (egg.slot % 2 ? -1 : 1) * (34 + egg.slot * 6);
  const lift = Math.min(85, Math.min(egg.y, hero.y) * .55);
  const count = Math.ceil((length + Math.abs(bend) + lift) / 7);
  ctx.save();
  ctx.translate(egg.x, egg.y - 19);
  ctx.font = "bold 16px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 0; i < count; i++) {
    const seed = i + egg.slot * 59;
    const t = reduced ? i / count : (p - .54 * i / count) / .46;
    if (t < 0 || t > 1) continue;
    const arc = 4 * t * (1 - t);
    const x = dx * t + bend * arc;
    const y = dy * t - lift * arc;
    const vx = dx + 4 * (1 - 2 * t) * bend;
    const vy = dy - 4 * (1 - 2 * t) * lift;
    const speed = Math.max(1, Math.hypot(vx, vy));
    const lane = (seed % 3 - 1) * 10 * arc / speed;
    ctx.globalAlpha = reduced ? Math.sin(Math.PI * p) : Math.min(1, arc * 4);
    if (i % 5 === 0) {
      ctx.fillStyle = "#fff39c";
      ctx.fillText(i % 2 ? "1" : "0", x - vy * lane, y + vx * lane);
    } else {
      bit(ctx, x - vy * lane, y + vx * lane, 4 + seed * 7 % 6, seed);
    }
    if (i % 3 === 1) {
      ctx.strokeStyle = "#ffcb3ad9";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + vx * 13 / speed, y + vy * 13 / speed);
      ctx.stroke();
    }
  }
  ctx.restore();
}
