import { along, type Cast, type Position } from "./arena-combat.js";
import type { ArenaMatch, ArenaFighter } from "./arena.js";
import { drawDisintegration, drawLoot } from "./field-effects.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";

type Context = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const pixel = (n: number) => Math.round(n / 2) * 2;

function circle(ctx: Context, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
}

function sparks(ctx: Context, p: number, radius: number, color: string, count = 14) {
  for (let i = 0; i < count; i++) {
    const angle = i * 2.4 + p * .54;
    const d = radius * p * (.58 + (i * 13 % 23) / 50);
    const size = 2 + i % 3 * 2;
    ctx.fillStyle = i % 4 === 0 ? "#fffde7" : color;
    ctx.fillRect(pixel(Math.cos(angle) * d), pixel(Math.sin(angle) * d), size, size);
  }
}

function orb(ctx: Context, size: number, color: string) {
  circle(ctx, 0, 0, size * 1.4);
  ctx.fillStyle = color + "35";
  ctx.fill();
  for (const k of [1, .76, .52]) {
    const r = size * k;
    ctx.fillStyle = k === 1 ? color : k === .76 ? "#fff6c3" : "#ffffff";
    for (let y = -r; y < r; y += 4) {
      const w = Math.sqrt(Math.max(0, r * r - y * y));
      ctx.fillRect(pixel(-w), pixel(y), pixel(w * 2), 4);
    }
  }
}

function label(ctx: Context, text: string, x: number, y: number, color: string) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 17px monospace";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#07151b";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function warning(ctx: Context, c: Cast, time: number) {
  const s = c.skill, progress = (time - c.start) / (c.release - c.start);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color + "24";
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = -progress * 18;
  ctx.beginPath();
  if (s.type === "targetArea" || s.type === "chargedProjectile" || s.type === "nova") {
    const x = s.type === "nova" ? 0 : c.distance;
    circle(ctx, x, 0, s.radius);
    ctx.fill(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, 0, Math.max(0, s.radius - 4), -Math.PI / 2, tau * progress - Math.PI / 2);
    ctx.stroke();
    ctx.fillRect(x - 10, -2, 20, 4);
    ctx.fillRect(x - 2, -10, 4, 20);
  } else if (s.angle) {
    const a = s.angle * Math.PI / 360;
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, s.range, -a, a);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else {
    const width = s.radius + (s.type === "volley" ? Math.tan(s.spread * Math.PI / 360) * s.range : 0);
    ctx.moveTo(0, -s.radius);
    ctx.lineTo(s.range, -width);
    ctx.lineTo(s.range, width);
    ctx.lineTo(0, s.radius);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

export function drawWarnings(ctx: Context, m: ArenaMatch, time: number) {
  if (m.winner) return;
  for (const f of m.fighters) {
    if (f.cast && f.cast.release > time) warning(ctx, f.cast, time);
  }
  for (const shot of m.combat.shots) {
    if (shot.cast.skill.type === "chargedProjectile") warning(ctx, shot.cast, shot.cast.release);
  }
}

function burst(ctx: Context, c: Cast, p: number, impact: boolean) {
  const s = c.skill, color = s.color;
  ctx.globalAlpha = Math.min(1, (1 - p) * 2);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (impact || s.type === "nova") {
    const radius = s.radius * Math.sqrt(p);
    circle(ctx, 0, 0, radius);
    ctx.fillStyle = color + "42";
    ctx.fill(); ctx.lineWidth = 6 * (1 - p) + 1; ctx.stroke();
    if (s.effect === "quake") {
      for (let i = 0; i < 9; i++) {
        ctx.rotate(tau / 9);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(radius * .55, -9); ctx.lineTo(radius, 5); ctx.stroke();
      }
    }
    if (s.effect === "starfall") {
      for (let i = -3; i <= 3; i++) {
        ctx.fillStyle = i % 2 ? color : "#ffffff";
        ctx.fillRect(i * 19, -146 * (1 - p) + (i * i * 17 % 43), 5, 122 * (1 - p));
      }
    }
    sparks(ctx, p, s.radius * 1.35, color, 30);
    orb(ctx, Math.max(2, 32 * (1 - p)), color);
    return;
  }
  ctx.rotate(c.angle);
  if (s.type === "beam") {
    const half = s.radius * (1 - p * .8);
    ctx.fillStyle = color + "55";
    ctx.fillRect(0, -half * 1.55, s.range, 3.1 * half);
    ctx.fillStyle = color;
    ctx.fillRect(0, -half, s.range, half * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, -half * .45, s.range, half * .9);
    for (let i = 0; i < 14; i++) {
      const x = (i / 14 + p * .8) % 1 * s.range;
      const side = i % 2 ? 1 : -1;
      ctx.fillRect(pixel(x), side * (half + i % 4 * 4), 12, 3);
      if (s.effect === "cannon" && i % 3 === 0) {
        ctx.beginPath(); ctx.ellipse(x, 0, 9, half * 1.8, 0, 0, tau); ctx.lineWidth = 3; ctx.stroke();
      }
    }
  } else if (s.type === "slash") {
    const a = s.angle * Math.PI / 360;
    if (s.effect === "tyrant") {
      ctx.fillStyle = color + "62";
      ctx.fillRect(-10, -14, s.range * .85, 28);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, -3, s.range * .96, 6);
    }
    ctx.beginPath(); ctx.arc(0, 0, s.range, -a, a);
    ctx.quadraticCurveTo(s.range * (1.12 + p * .3), 0, s.range * Math.cos(a), -s.range * Math.sin(a));
    ctx.fillStyle = color + "cf"; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, s.range - 5, -a, a);
    ctx.strokeStyle = "#fffde6"; ctx.lineWidth = 4; ctx.stroke();
  } else if (s.type === "breath") {
    const a = s.angle * Math.PI / 360;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, s.range, -a, a); ctx.closePath();
    ctx.fillStyle = color + "40"; ctx.fill();
    for (let i = 0; i < 60; i++) {
      const angle = Math.sin(i * 13.5) * a, d = (i * .378 + p * 2) % 1 * s.range;
      const x = pixel(Math.cos(angle) * d), y = pixel(Math.sin(angle) * d);
      ctx.fillStyle = i % 3 === 0 ? "#ffffff" : color;
      ctx.fillRect(x, y, 4 + i % 4 * 2, 4);
      if (s.effect === "blizzard" && i % 4 === 0) ctx.fillRect(x + 2, y - 4, 3, 11);
    }
  } else if (s.type === "dash") {
    ctx.fillStyle = color + "77";
    for (let i = -2; i <= 2; i++) ctx.fillRect(p * 75, i * 9, s.range * .62, 4);
    if (s.effect === "tornado") {
      for (let i = 0; i < 6; i++) {
        ctx.beginPath(); ctx.ellipse(s.range * p - i * 9, 0, 10, 36 - i * 4, .2, p * tau + i, p * tau + i + 4);
        ctx.lineWidth = 4; ctx.stroke();
      }
    }
  } else if (s.type === "strike") {
    ctx.translate(Math.min(s.range, c.distance), 0);
    sparks(ctx, p, 43, color);
    ctx.rotate(-.7);
    for (let i = -1; i <= 1; i++) ctx.fillRect(-21, i * 10, 42, 4);
    if (s.effect !== "claws") ctx.fillRect(-3, -28, 6, 56);
  }
}

export function drawFighterAura(ctx: Context, f: ArenaFighter, time: number, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y - 28);
  if (f.burn || f.slowUntil > time) {
    for (let i = 0; i < 8; i++) {
      const step = (time + i * 13) % 23;
      if (f.burn) {
        ctx.fillStyle = i % 2 ? "#ff7c42" : "#ffee85";
        ctx.fillRect(i * 8 - 28, 24 - step, 4, 8);
      }
      if (f.slowUntil > time) {
        ctx.fillStyle = i % 2 ? "#baf1ff" : "#58c5ff";
        ctx.fillRect(i * 8 - 28, 26 - step / 2, 5, 5 + step / 2);
      }
    }
  }
  const c = f.cast;
  if (c && time < c.release) {
    const p = Math.max(0, (time - c.start) / (c.release - c.start));
    if (c.skill.type === "chargedProjectile") {
      if (c.skill.effect === "gaia") ctx.translate(0, -45 - 9 * p);
      else ctx.translate(Math.cos(c.angle) * 35, Math.sin(c.angle) * 35);
      sparks(ctx, 1 - p, 70, c.skill.color);
      orb(ctx, 5 + p * (c.skill.effect === "gaia" ? 25 : 14), c.skill.color);
    } else sparks(ctx, 1 - p * .72, 50, c.skill.color, 9);
  }
  ctx.restore();
}

export function drawCombat(ctx: Context, m: ArenaMatch, sprites: SpriteAssets, time: number) {
  const presentation = m.config.settings.presentation;
  for (const shot of m.winner ? [] : m.combat.shots) {
    const c = shot.cast, s = c.skill;
    const travel = Math.max(0, shot.travel - s.speed * (m.tick - time) / m.tickRate);
    const pos = along(c, shot.angle, travel);
    const p = travel / (shot.length || 1);
    const height = s.type !== "chargedProjectile" ? 0 :
      (s.effect === "gaia" ? 54 * (1 - p) : 0) + Math.sin(Math.PI * p) * 44;
    ctx.save();
    ctx.translate(pos.x, pos.y - 25 - height);
    ctx.rotate(shot.angle);
    ctx.fillStyle = s.color + "98";
    ctx.fillRect(-34, -3, 34, 6);
    orb(ctx, s.type === "chargedProjectile" ? (s.effect === "gaia" ? 29 : 18) : s.radius * .85, s.color);
    ctx.restore();
  }
  const numbers = new Map<number, { loss: number; gain: number; age: number; at: Position }>();
  for (const e of m.combat.events) {
    const age = Math.max(0, time - e.tick) / m.tickRate;
    const f = m.fighters[e.slot];
    if (e.kind === "out") {
      const progress = age / presentation.effects.deathSeconds;
      if (progress >= 1) continue;
      const image = sprites.image(f.form.frames[0]);
      if (!image.complete || !image.naturalWidth) continue;
      const { naturalWidth: width, naturalHeight: height } = image;
      const scale = 74 / Math.max(width, height);
      drawDisintegration(ctx, e, { image, source: { x: 0, y: 0, width, height }, width: width * scale,
        height: height * scale, mirror: spriteMirror(f.facing, presentation.spriteSourceFacing) }, progress, f.slot);
      continue;
    }
    if (age > .8) continue;
    if (e.kind === "damage" || e.kind === "gain") {
      if (e.kind === "damage" && e.source !== undefined && m.fighters[e.source].data && e.amount! >= 100) {
        const progress = age / presentation.effects.lootSeconds;
        if (progress < 1) drawLoot(ctx, e, m.fighters[e.source], progress, e.tick + e.slot);
      }
      const info = numbers.get(e.slot) ?? { loss: 0, gain: 0, age, at: e };
      info.age = age;
      if (e.kind === "damage") info.loss += e.amount!;
      else info.gain += e.amount!;
      numbers.set(e.slot, info);
    }
    ctx.save();
    ctx.translate(e.x, e.y - 24);
    if (e.kind === "damage" && age < .22) {
      sparks(ctx, age / .22, 41, e.cast?.skill.color ?? "#ff9354");
      if (e.cast?.skill.effect === "tyrant") {
        ctx.rotate(.77); ctx.fillStyle = "#fff4d3";
        ctx.fillRect(-38, -3, 76, 6); ctx.fillRect(-3, -38, 6, 76);
      }
    } else if (e.kind === "evade" && age < .28) {
      ctx.globalAlpha = 1 - age / .28; ctx.fillStyle = "#aeefff";
      for (let i = -1; i <= 1; i++) ctx.fillRect(-15, i * 9, 38, 2);
    } else if (e.cast) {
      const s = e.cast.skill;
      const duration = s.type === "breath" ? s.count * s.interval : s.type === "dash" ? s.range / s.speed : .34;
      if (age < duration && (e.kind === "release" || e.kind === "impact")) burst(ctx, e.cast, age / duration, e.kind === "impact");
    }
    ctx.restore();
  }
  for (const { loss, gain, age, at } of numbers.values()) {
    ctx.save(); ctx.globalAlpha = Math.min(1, (.8 - age) * 4);
    if (loss) label(ctx, "−" + loss, at.x - 29, at.y - 42 - age * 34, "#ff9885");
    if (gain) label(ctx, "+" + gain, at.x + 30, at.y - 26 - age * 34, "#85ffb0");
    ctx.restore();
  }
}
