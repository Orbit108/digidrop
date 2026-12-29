import { along, destination, type Cast, type Position } from "./arena-combat.js";
import { ARENA_WIDTH, arenaFloor, type ArenaMatch, type ArenaFighter } from "./arena.js";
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

function compression(ctx: Context, c: Cast, p: number, reduced: boolean) {
  const s = c.skill, storm = s.solarStorm!;
  const phase = reduced ? 0 : p;
  ctx.setLineDash([]);
  const well = ctx.createRadialGradient(0, 0, 12, 0, 0, s.radius);
  well.addColorStop(0, "#ffba3590");
  well.addColorStop(.38, "#180e36b0");
  well.addColorStop(1, "#21113832");
  circle(ctx, 0, 0, s.radius);
  ctx.fillStyle = well; ctx.fill();
  for (const r of [s.radius, storm.middleRadius, storm.innerRadius]) {
    circle(ctx, 0, 0, r);
    ctx.strokeStyle = r === s.radius ? "#fff09f" : "#ffbd50b0";
    ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "#ffbb3511"; ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, s.radius - 4, -Math.PI / 2, tau * p - Math.PI / 2);
  ctx.strokeStyle = "#ffb730"; ctx.lineWidth = 4; ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const t = (phase * 2 + i / 3) % 1;
    circle(ctx, 0, 0, 26 + (s.radius - 26) * (1 - t));
    ctx.lineWidth = 1 + 3 * t; ctx.strokeStyle = "#ffe89d70"; ctx.stroke();
  }
  ctx.rotate(phase * 1.6);
  for (let i = 0; i < 24; i++) {
    ctx.rotate(tau / 24);
    const t = (phase * 2.5 + i * .618) % 1;
    const x = pixel(25 + (s.radius - 42) * (1 - t));
    ctx.fillStyle = "#ffb52399"; ctx.fillRect(x, -1, 17, 2);
    ctx.fillStyle = "#fff7ca"; ctx.fillRect(x, -2, 5, 4);
    if (i % 3 === 0) {
      ctx.beginPath();
      ctx.moveTo(s.radius - 8, -7); ctx.lineTo(s.radius - 19, 0); ctx.lineTo(s.radius - 8, 7);
      ctx.lineWidth = 3; ctx.strokeStyle = "#ffd567"; ctx.stroke();
    }
  }
}

function plasmaStreams(ctx: Context, c: Cast, time: number, reduced: boolean) {
  const phase = reduced ? 0 : (time - c.release) / (c.end - c.release);
  const radius = c.skill.radius, fans = 5, sector = tau / fans;
  ctx.save();
  ctx.translate(c.x, c.y - 24);
  ctx.rotate(c.angle);
  // Spread the same short, rectangular particles as a breath attack around the caster.
  for (let fan = 0; fan < fans; fan++) {
    ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius, -sector * .48, sector * .48);
    ctx.closePath(); ctx.fillStyle = "#ffc32f36"; ctx.fill();
    for (let i = 0; i < 42; i++) {
      const a = Math.sin(i * 13.5 + fan) * sector * .46;
      const t = (i * .378 + fan * .233 + phase * 6) % 1;
      const d = 18 + t * (radius - 24);
      ctx.fillStyle = i % 3 === 0 ? "#fff7c0" : i % 2 ? "#ffb628" : "#ffdc54";
      ctx.fillRect(pixel(Math.cos(a) * d), pixel(Math.sin(a) * d), 4 + i % 4 * 2, 4);
    }
    ctx.rotate(sector);
  }
  ctx.restore();
}

function warning(ctx: Context, c: Cast, time: number, reduced: boolean) {
  const s = c.skill, progress = c.charge && time < c.release ? c.charge.filled / c.charge.maximum
    : (time - c.start) / (c.release - c.start);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color + "24";
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = -progress * 18;
  ctx.beginPath();
  if (s.solarStorm) {
    compression(ctx, c, Math.max(0, progress), reduced);
  } else if (s.missiles) {
    circle(ctx, 0, 0, s.range);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = s.color;
    for (let i = 0; i < s.count; i++) {
      ctx.rotate(tau / s.count);
      ctx.fillRect(42 + (1 - progress) * 26, -2, 11, 4);
    }
  } else if (s.type === "targetArea" || s.type === "chargedProjectile" || s.type === "nova") {
    const x = s.type === "nova" ? 0 : c.distance;
    const radius = c.charge?.radius ?? s.radius;
    if (s.contactRadius) {
      ctx.fillRect(0, -s.contactRadius, x, s.contactRadius * 2);
      ctx.moveTo(0, 0); ctx.lineTo(x, 0); ctx.stroke();
    }
    circle(ctx, x, 0, radius);
    ctx.fill(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, 0, Math.max(0, radius - 4), -Math.PI / 2, tau * progress - Math.PI / 2);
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
    ctx.moveTo(-(c.backstep ?? 0), -s.radius);
    ctx.lineTo(c.dashReach ?? s.range, -width);
    ctx.lineTo(c.dashReach ?? s.range, width);
    ctx.lineTo(-(c.backstep ?? 0), s.radius);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

export function drawWarnings(ctx: Context, m: ArenaMatch, time: number, reduced = false) {
  if (m.winner) return;
  for (const f of m.fighters) {
    if (f.cast && f.cast.release > time) warning(ctx, f.cast, time, reduced);
    else if (f.cast?.skill.channel) plasmaStreams(ctx, f.cast, time, reduced);
    if (f.cast?.diveStart !== undefined) drawDragonRifts(ctx, f, f.cast, time);
  }
  for (const shot of m.combat.shots) {
    if (shot.cast.skill.type === "chargedProjectile") warning(ctx, shot.cast, shot.cast.release, reduced);
  }
  for (const { cast, target, tick } of m.combat.blasts) {
    const { radius } = cast.skill.delayedBlast!;
    const p = Math.max(0, (time - cast.release) / (tick - cast.release));
    ctx.save();
    ctx.translate(target.x, target.y);
    circle(ctx, 0, 0, radius);
    ctx.fillStyle = cast.skill.color + "33";
    ctx.fill();
    ctx.strokeStyle = cast.skill.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, radius, -Math.PI / 2, tau * p - Math.PI / 2);
    ctx.stroke();
    ctx.restore();
  }
}

// Approach from the caster's side unless the wall leaves too little room for the rift.
export function dragonFlight(c: Cast, time: number, height: number, width = height * 8 / 7) {
  if (c.diveStart === undefined || time < c.diveStart) return;
  const end = destination(c);
  const p = Math.min(1, (time - c.diveStart) / (c.release - c.diveStart));
  const sign = Math.cos(c.angle) < 0 ? -1 : 1;
  const room = sign > 0 ? end.x : ARENA_WIDTH - end.x;
  const entryScale = 1.45;
  const margin = (width * Math.cos(.28) + height * Math.sin(.28)) * entryScale / 2 + 8;
  const facing = room < margin + 70 ? -sign : sign;
  // Hold for 0.3s, press down for 1s, then cover almost half the distance in the final 0.2s.
  const press = Math.min(1, Math.max(0, (p - .2) * 1.5));
  const slam = Math.max(0, (p * 15 - 13) / 2);
  const remaining = 1 - (.55 * press ** 1.5 + .11 * slam + .34 * slam ** 2);
  const offset = Math.min(180, Math.max(100, width * .65, end.y * .44),
    (facing > 0 ? end.x : ARENA_WIDTH - end.x) - margin);
  const x = end.x - facing * offset * remaining;
  const rise = Math.min(145, end.y * .38);
  const y = end.y - rise * remaining;
  const tilt = facing * (.28 + .2 * press) * Math.min(1, remaining * 5);
  // Keep the rift and torso on screen without shrinking large wings to fit the available headroom.
  const scale = 1 + (entryScale - 1) * remaining;
  const clearance = Math.min(end.y * .45, height * entryScale * .6 + 6);
  const startCenter = Math.max(clearance, end.y - rise - height * entryScale / 2);
  const centerY = startCenter * remaining + (end.y - height / 2) * (1 - remaining);
  return { x, y, centerY, scale, tilt, facing, shadow: end, p, slam };
}

function rift(ctx: Context, x: number, y: number, size: number, open: number, phase: number) {
  if (open <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(.35);
  ctx.scale(size / 100, size / 100);
  const aperture = Math.sin(Math.min(1, open) * Math.PI / 2);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    for (let i = 0; i <= 12; i++) {
      const t = side < 0 ? i / 12 : 1 - i / 12;
      const edge = Math.sin(t * Math.PI) * (33 + 8 * Math.sin(i * 7 + phase));
      ctx.lineTo(side * edge * aperture + 6 * Math.sin(t * Math.PI * 6), (t - .5) * 152 * Math.sqrt(aperture));
    }
  }
  ctx.closePath();
  ctx.shadowColor = "#b642ff"; ctx.shadowBlur = 16;
  ctx.strokeStyle = "#9e4bff"; ctx.lineWidth = 12; ctx.stroke();
  ctx.fillStyle = "#100b20"; ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#fff1ff"; ctx.lineWidth = 3; ctx.stroke();
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4;
    const r = (i % 3 ? 1.25 : .48) + .18 * Math.sin(phase + i);
    ctx.fillStyle = i % 2 ? "#df96ff" : "#fff5cf";
    ctx.fillRect(pixel(Math.cos(a) * 40 * r * aperture), pixel(Math.sin(a) * 56 * r * aperture), 3, i % 3 + 3);
  }
  ctx.restore();
}

function drawDragonRifts(ctx: Context, f: ArenaFighter, c: Cast, time: number) {
  const start = c.diveStart!;
  const t = (time - start) / (start - c.start);
  if (t < -.55 || t > 1.2) return;
  const height = f.grownSprite?.height ?? 56;
  const entry = dragonFlight(c, start, height)!;
  const size = Math.min(158, Math.max(84, height * .85));
  rift(ctx, c.x, Math.max(size * .8, c.y - height / 2), size, Math.min((t + .55) * 2, 1 - t * 3), t * 8);
  rift(ctx, entry.x, entry.centerY, Math.min(size, entry.centerY * 1.1),
    Math.min((t + .38) * 3, (1.2 - t) * 1.5), t * 9);
}

export function drawDragonPressure(ctx: Context, c: Cast, p: number) {
  const end = destination(c);
  const radius = c.skill.radius;
  const wave = p * (c.skill.dive!.pulses + 1) % 1;
  ctx.save();
  ctx.translate(end.x, end.y);
  ctx.fillStyle = "#1b071c66";
  circle(ctx, 0, 0, radius); ctx.fill();
  ctx.strokeStyle = "#ffb86e";
  ctx.lineWidth = 2;
  for (let i = 0; i < 16; i++) {
    const a = i * tau / 16;
    const x = Math.cos(a) * radius * .92;
    const y = Math.sin(a) * radius * .92;
    const top = y - (1 - wave) * (1 - p * .55) * (54 + i % 4 * 9);
    ctx.globalAlpha = .35 + .55 * wave;
    ctx.beginPath(); ctx.moveTo(x - 4, top - 12); ctx.lineTo(x, top); ctx.lineTo(x + 4, top - 12); ctx.stroke();
  }
  ctx.restore();
}

// Ground layer: branching fractures persist after the flash and cool from white to ember.
export function drawDragonCracks(ctx: Context, m: ArenaMatch, time: number, reducedMotion: boolean) {
  for (const e of m.combat.events) {
    if (e.kind !== "impact" || !e.cast?.skill.dive) continue;
    const age = Math.max(0, time - e.tick) / m.tickRate;
    if (age >= 1.2) continue;
    const radius = e.cast.skill.radius;
    const reach = radius * (reducedMotion ? 1 : Math.min(1, .4 + age * 6));
    ctx.save();
    const { left, right, top, bottom } = arenaFloor;
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    ctx.translate(e.x, e.y);
    ctx.globalAlpha = Math.min(1, (1.2 - age) * 2);
    const scorch = ctx.createRadialGradient(0, 0, 0, 0, 0, reach * 1.2);
    scorch.addColorStop(0, "#0c0712ef");
    scorch.addColorStop(.6, "#1d0e19ac");
    scorch.addColorStop(1, "#28101900");
    ctx.fillStyle = scorch;
    ctx.fillRect(-reach * 1.2, -reach * 1.2, reach * 2.4, reach * 2.4);
    ctx.lineJoin = "bevel";
    for (let i = 0; i < 11; i++) {
      const a = e.cast.angle + i * tau / 11 + .12 * Math.sin(i * 4);
      ctx.save();
      ctx.rotate(a);
      const d = reach * (.74 + (i * 7 % 11) * .035);
      const bend = d * (i % 2 ? -1 : 1) * (.05 + i * 3 % 7 * .011);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(d * .32, -bend);
      ctx.lineTo(d * .56, bend); ctx.lineTo(d * .77, -bend * .4); ctx.lineTo(d, bend * Math.cos(i));
      if (i % 3) {
        ctx.moveTo(d * .56, bend); ctx.lineTo(d * .62, bend * 2); ctx.lineTo(d * .85, bend * 2.4);
      }
      ctx.strokeStyle = "#080911"; ctx.lineWidth = 7; ctx.stroke();
      ctx.strokeStyle = age < .13 ? "#fff1ae" : "#ff762f";
      ctx.lineWidth = Math.max(.6, 3 - age * 3); ctx.stroke();
      ctx.restore();
      if (reducedMotion || age > .5) continue;
      const t = age * 2, size = 4 + i % 3 * 2;
      ctx.save();
      const travel = d * (.5 + t * .66);
      ctx.translate(Math.cos(a) * travel, Math.sin(a) * travel - 4 * t * (1 - t) * (28 + i % 4 * 9));
      ctx.rotate(t * 7 + i);
      ctx.fillStyle = "#101a24"; ctx.fillRect(-size, -size / 2, size * 2, size);
      ctx.fillStyle = "#ed9453"; ctx.fillRect(-size, -size / 2, size * 2, 2);
      ctx.restore();
    }
    ctx.restore();
  }
}

function burst(ctx: Context, c: Cast, p: number, impact: boolean) {
  const s = c.skill, color = s.color;
  ctx.globalAlpha = Math.min(1, (1 - p) * 2);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (s.channel) return; // The continuous streams follow the active cast, including interruption.
  if (s.solarStorm) {
    const reach = s.radius * Math.min(1, p * 6);
    const width = (1 - p) * 12;
    ctx.rotate(c.angle);
    for (let i = 0; i < 20; i++) {
      const w = i % 2 ? width * .48 : width;
      ctx.fillStyle = "#ff8f2370"; ctx.fillRect(0, -w * 1.5, reach, w * 3);
      ctx.fillStyle = "#ffcd32"; ctx.fillRect(0, -w * .65, reach, w * 1.3);
      ctx.fillStyle = "#fffbe4"; ctx.fillRect(0, -w * .28, reach, w * .56);
      ctx.rotate(tau / 20);
    }
    for (const r of [s.solarStorm.innerRadius, s.solarStorm.middleRadius, s.radius]) {
      circle(ctx, 0, 0, r * Math.sqrt(p));
      ctx.lineWidth = width * .5 + 1; ctx.strokeStyle = "#ffec8e"; ctx.stroke();
    }
    sparks(ctx, p, s.radius * 1.25, "#ffcb36", 42);
    orb(ctx, 48 * (1 - p), "#ffd23f");
    return;
  }
  if (s.effect === "spin") {
    ctx.rotate(tau * p);
    for (const radius of [s.radius, s.radius * .73]) {
      for (let i = 0; i < 2; i++) {
        ctx.rotate(Math.PI);
        ctx.beginPath();
        ctx.arc(0, 0, radius, -2.45, 0);
        ctx.quadraticCurveTo(radius * .32, -radius * .97, radius * Math.cos(-2.45), radius * Math.sin(-2.45));
        ctx.fillStyle = color + "ac"; ctx.fill();
        ctx.beginPath(); ctx.arc(0, 0, radius, -2, 0);
        ctx.strokeStyle = "#f5ffff"; ctx.lineWidth = 3; ctx.stroke();
      }
      ctx.rotate(1.1);
    }
    sparks(ctx, p, s.radius, color);
    return;
  }
  if (impact && s.missiles) {
    circle(ctx, 0, 0, s.radius * Math.sqrt(p));
    ctx.fillStyle = color + "44"; ctx.fill();
    ctx.lineWidth = 4 * (1 - p); ctx.stroke();
    sparks(ctx, p, s.radius * 1.2, color, 9);
    orb(ctx, 13 * (1 - p), color);
    return;
  }
  if (impact || s.type === "nova") {
    const reach = c.charge?.radius ?? s.delayedBlast?.radius ?? s.radius;
    const radius = reach * Math.sqrt(p);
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
    sparks(ctx, p, reach * 1.35, color, 30);
    orb(ctx, Math.max(2, (c.charge?.orb ?? 32) * (1 - p)), color);
    return;
  }
  ctx.rotate(c.angle);
  if (s.delayedBlast) {
    ctx.fillStyle = color + "55";
    ctx.fillRect(0, -s.radius, s.range, 2 * s.radius);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, -3, s.range, 6);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, side * s.radius); ctx.lineTo(s.range * .7, side * s.radius);
      ctx.lineTo(s.range, 0); ctx.lineWidth = 4; ctx.stroke();
    }
    ctx.translate(c.distance, 0);
    sparks(ctx, p, 38, color);
  } else if (s.type === "beam") {
    const half = s.radius * (1 - p * .8);
    const offset = s.effect === "blizzard" ? 28 : 0;
    ctx.translate(offset, 0);
    const length = s.range - offset;
    if (offset) orb(ctx, half, color);
    ctx.fillStyle = color + "55";
    ctx.fillRect(0, -half * 1.55, length, 3.1 * half);
    ctx.fillStyle = color;
    ctx.fillRect(0, -half, length, half * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, -half * .45, length, half * .9);
    for (let i = 0; i < 14; i++) {
      const x = (i / 14 + p * .8) % 1 * length;
      const side = i % 2 ? 1 : -1;
      const y = side * (half + i % 4 * 4);
      ctx.fillRect(pixel(x), y, 12, 3);
      if (s.effect === "blizzard") ctx.fillRect(pixel(x) + 4, y - 4, 3, 11);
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
    if (s.effect === "tyrant") {
      ctx.translate(p * s.range, 0);
      ctx.fillStyle = "#ff602fcc";
      ctx.beginPath();
      ctx.moveTo(-52, -36); ctx.quadraticCurveTo(81, 0, -52, 36);
      ctx.quadraticCurveTo(40, 0, -52, -36); ctx.fill();
      ctx.strokeStyle = "#fff9d1"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(-52, -36); ctx.quadraticCurveTo(81, 0, -52, 36); ctx.stroke();
    }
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

function lightning(ctx: Context, length: number, phase: number, color: string) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let i = 1; i < 8; i++) {
    ctx.lineTo(pixel(length * (i + (i % 2 ? .6 : -.6)) / 8), pixel(Math.sin(i * 13 + phase) * 11));
  }
  ctx.lineTo(length, 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = "#fffde9";
  ctx.lineWidth = 2;
  ctx.stroke();
}

// Draw behind the sprite and use its interpolated position so a blocked kick stops at contact.
export function drawKickTrail(ctx: Context, c: Cast, time: number, x: number, y: number, rise: number) {
  const { color, effect } = c.skill;
  if (time < c.release) return;
  const start = c.backstep ? along(c, c.angle, -c.backstep) : c;
  const length = Math.min(140, Math.hypot(x - start.x, y - start.y));
  ctx.save();
  ctx.translate(x, y - 24 - rise);
  ctx.rotate(c.angle);
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  if (effect === "accelKick") {
    for (let i = -3; i <= 3; i++) {
      ctx.fillStyle = i % 2 ? color : "#e1ffff";
      const size = length * (1 - Math.abs(i) * .13);
      ctx.fillRect(-size, i * 6, size, i === 0 ? 5 : 2);
    }
    for (let i = 1; i <= 3; i++) {
      const dx = -i * length / 4;
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(dx - 14, -25); ctx.lineTo(dx, 0); ctx.lineTo(dx - 14, 25); ctx.stroke();
    }
  } else if (effect === "criticalKick") {
    for (const side of [-1, 1]) {
      ctx.strokeStyle = side > 0 ? color : "#ffdcf0";
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let i = 0; i <= length; i += 3) ctx.lineTo(-i, side * Math.sin(i * .08 + time * .6) * 15);
      ctx.stroke();
    }
  } else if (effect === "blitzKick") {
    for (let i = -1; i <= 1; i++) {
      ctx.save(); ctx.rotate(i * .18); lightning(ctx, -length, Math.floor(time) + i, color); ctx.restore();
    }
  }
  ctx.restore();
}

// Keep the orb clear of the caster near the top wall and launch it from the same point.
function gaiaOffset(c: Cast, size: number) {
  const lift = 52 + size * .95;
  const missing = Math.max(0, lift + size + 32 - c.y);
  return { x: (c.x < ARENA_WIDTH / 2 ? 1 : -1) * missing, y: missing - lift };
}

function gaiaOrb(ctx: Context, size: number, color: string, time: number) {
  orb(ctx, size, color);
  ctx.strokeStyle = "#ffe077";
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    const a = time * .085 + i * tau / 3;
    ctx.beginPath(); ctx.arc(0, 0, size * 1.16, a, a + 1.4); ctx.stroke();
  }
}

export function drawFighterAura(ctx: Context, f: ArenaFighter, time: number, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y - 28);
  if (f.frozenUntil > time) {
    ctx.save();
    ctx.translate(0, 28);
    ctx.scale((f.grownSprite?.width ?? 74) / 74, (f.grownSprite?.height ?? 74) / 74);
    ctx.beginPath();
    ctx.moveTo(-34, 0); ctx.lineTo(-42, -44); ctx.lineTo(-23, -72);
    ctx.lineTo(2, -82); ctx.lineTo(32, -67); ctx.lineTo(42, -31); ctx.lineTo(31, 0);
    ctx.closePath();
    ctx.fillStyle = "#56d8ff66"; ctx.fill();
    ctx.strokeStyle = "#cbfdff"; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = "#e4ffff8c";
    ctx.beginPath(); ctx.moveTo(-42, -44); ctx.lineTo(2, -82); ctx.lineTo(-24, -30); ctx.fill();
    ctx.beginPath(); ctx.moveTo(31, 0); ctx.lineTo(32, -67); ctx.lineTo(11, -19); ctx.fill();
    ctx.restore();
    label(ctx, "冰冻", 0, 57, "#a3efff");
  }
  if (f.push?.collision) {
    ctx.save();
    ctx.rotate(f.push.angle);
    ctx.fillStyle = f.push.collision.skill.color;
    for (let i = -1; i <= 1; i++) ctx.fillRect(-56 + Math.abs(i) * 12, i * 10, 32, 3);
    ctx.restore();
  }
  if (f.stunUntil > time) {
    for (let i = 0; i < 3; i++) {
      const a = time * .22 + i * tau / 3;
      const dx = pixel(Math.cos(a) * 22), dy = pixel(-36 + Math.sin(a) * 6);
      ctx.fillStyle = "#ffcd39";
      ctx.fillRect(dx - 6, dy - 2, 12, 4); ctx.fillRect(dx - 2, dy - 6, 4, 12);
      ctx.fillStyle = "#fffde9"; ctx.fillRect(dx - 2, dy - 2, 4, 4);
    }
  }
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
    if (c.skill.dive && c.diveStart !== undefined && time < c.diveStart) {
      const height = f.grownSprite?.height ?? 56;
      ctx.translate(0, 28 - height / 2);
      sparks(ctx, 1 - p * .8, height * .85, c.skill.color, 22);
      orb(ctx, 5 + 15 * (time - c.start) / (c.diveStart - c.start), c.skill.color);
    } else if (c.charge) {
      const size = c.charge.orb, offset = gaiaOffset(c, size);
      ctx.translate(offset.x, offset.y);
      for (let i = 0; i < 22; i++) {
        const t = (time / 24 + i * .618) % 1;
        const a = i * 2.4 + t * .48;
        const d = size + 58 * (1 - t);
        ctx.fillStyle = i % 3 ? "#ffb644" : "#fff6cd";
        ctx.fillRect(pixel(Math.cos(a) * d), pixel(Math.sin(a) * d), 2 + t * 4, 2 + t * 4);
      }
      gaiaOrb(ctx, size, c.skill.color, time);
    } else if (c.skill.type === "chargedProjectile") {
      if (c.skill.effect === "gaia") ctx.translate(0, -45 - 9 * p);
      else if (!c.skill.contactRadius) ctx.translate(Math.cos(c.angle) * 35, Math.sin(c.angle) * 35);
      sparks(ctx, 1 - p, 70, c.skill.color);
      orb(ctx, 5 + p * (c.skill.effect === "gaia" ? 25 : 14), c.skill.color);
    } else sparks(ctx, 1 - p * .72, 50, c.skill.color, 9);
  }
  ctx.restore();
}

export function drawCombat(ctx: Context, m: ArenaMatch, sprites: SpriteAssets, time: number, miracleAge?: number) {
  const presentation = m.config.settings.presentation;
  for (const { cast, target, tick } of m.winner ? [] : m.combat.blasts) {
    const p = Math.max(0, (time - cast.release) / (tick - cast.release));
    ctx.save();
    ctx.translate(target.x, target.y - (target.grownSprite?.height ?? 56) / 2);
    orb(ctx, 5 + p * 7, cast.skill.color);
    sparks(ctx, 1 - p, 34, cast.skill.color, 8);
    ctx.restore();
  }
  for (const shot of m.winner ? [] : m.combat.shots) {
    const c = shot.cast, s = c.skill;
    const travel = Math.max(0, shot.travel - s.speed * (m.tick - time) / m.tickRate);
    if (shot.missile) {
      ctx.save();
      const curve = shot.missile.curve;
      if (curve) {
        const { trail, previousAngle } = curve, prev = trail[trail.length - 1];
        const back = m.tick - time;
        const x = shot.x + (prev.x - shot.x) * back, y = shot.y + (prev.y - shot.y) * back;
        ctx.translate(0, -24);
        ctx.lineCap = "round";
        ctx.strokeStyle = s.color;
        for (let i = 0; i < trail.length; i++) {
          const next = trail[i + 1] ?? { x, y };
          const strength = (i + 1) / trail.length;
          ctx.globalAlpha = strength * .68;
          ctx.lineWidth = strength * 5;
          ctx.beginPath(); ctx.moveTo(trail[i].x, trail[i].y); ctx.lineTo(next.x, next.y); ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.translate(x, y);
        const turn = shot.angle - previousAngle;
        ctx.rotate(shot.angle - back * Math.atan2(Math.sin(turn), Math.cos(turn)));
      } else {
        const pos = along(shot, shot.angle, travel - shot.travel);
        ctx.translate(pos.x, pos.y - 24);
        ctx.rotate(shot.angle);
        ctx.fillStyle = s.color + "7f"; ctx.fillRect(-29, -3, 21, 6);
      }
      ctx.fillStyle = "#fffadb"; ctx.fillRect(-20, -1, 12, 2);
      ctx.fillStyle = "#102945"; ctx.fillRect(-9, -5, 16, 10);
      ctx.fillStyle = "#c6ebff"; ctx.fillRect(-7, -3, 13, 6);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(-6, -3, 9, 2);
      ctx.fillStyle = s.color; ctx.fillRect(-9, -6, 4, 12);
      ctx.fillStyle = "#ff693e"; ctx.fillRect(4, -3, 4, 6); ctx.fillRect(8, -2, 3, 4);
      ctx.restore();
      continue;
    }
    const pos = along(c, shot.angle, travel);
    const p = travel / (shot.length || 1);
    if (c.charge) {
      const offset = gaiaOffset(c, c.charge.orb);
      ctx.save();
      ctx.translate(pos.x + offset.x * (1 - p), pos.y - 28 + offset.y * (1 - p));
      gaiaOrb(ctx, c.charge.orb, s.color, time);
      ctx.restore();
      continue;
    }
    const height = s.type !== "chargedProjectile" || s.contactRadius ? 0 :
      (s.effect === "gaia" ? 54 * (1 - p) : 0) + Math.sin(Math.PI * p) * 44;
    ctx.save();
    ctx.translate(pos.x, pos.y - 25 - height);
    ctx.rotate(shot.angle);
    ctx.fillStyle = s.color + "98";
    ctx.fillRect(-34, -3, 34, 6);
    if (s.contactRadius) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = "#81eeff";
        ctx.fillRect(-42, side * 8 - 1, 38, 3);
        const start = time * .3 + side * Math.PI / 2;
        ctx.beginPath(); ctx.arc(0, 0, s.contactRadius + 4, start, start + 2.2);
        ctx.strokeStyle = "#affaff"; ctx.lineWidth = 3; ctx.stroke();
      }
    }
    orb(ctx, s.contactRadius ?? (s.type === "chargedProjectile" ? (s.effect === "gaia" ? 29 : 18) : s.radius * .85), s.color);
    ctx.restore();
  }
  const numbers = new Map<number, { loss: number; gain: number; age: number; at: Position }>();
  for (const e of m.combat.events) {
    // Let the triggering hit fade during the pause without replaying it on resume.
    const previous = m.awakening && e.tick <= m.awakening.tick;
    if (previous && miracleAge === undefined) continue;
    const age = Math.max(0, time - e.tick) / m.tickRate + (miracleAge ?? 0);
    const f = m.fighters[e.slot];
    if (e.kind === "out") {
      if (f.eggTick !== undefined) continue;
      const progress = age / presentation.effects.deathSeconds;
      if (progress >= 1) continue;
      const image = sprites.image(f.form.frames[0]);
      if (!image.complete || !image.naturalWidth) continue;
      const { naturalWidth: width, naturalHeight: height } = image;
      const scale = 74 / Math.max(width, height);
      drawDisintegration(ctx, e, { image, source: { x: 0, y: 0, width, height },
        width: f.grownSprite?.width ?? width * scale, height: f.grownSprite?.height ?? height * scale,
        mirror: spriteMirror(f.facing, presentation.spriteSourceFacing) }, progress, f.slot);
      continue;
    }
    if (age > .8) continue;
    if (e.kind === "damage" || e.kind === "gain") {
      if (e.kind === "damage" && e.source !== undefined && m.fighters[e.source].data && e.amount! >= 100) {
        const progress = age / presentation.effects.lootSeconds;
        if (progress < 1) drawLoot(ctx, e, m.fighters[e.source], progress, e.tick + e.slot);
      }
      const pulse = e.kind === "damage" && e.cast?.skill.dive && e.tick < e.cast.release;
      if (e.collision || pulse || e.frozenBonus) {
        ctx.save();
        ctx.globalAlpha = pulse ? Math.min(1, Math.max(0, (.45 - age) * 5)) : Math.min(1, (.8 - age) * 4);
        const bonus = e.frozenBonus ? "×" + e.frozenBonus + " " : "";
        const rise = pulse ? 45 + age * 90 : (e.frozenBonus ? 114 : 84) + age * 34;
        label(ctx, bonus + "−" + e.amount, e.x, Math.max(12, e.y - rise), "#ffe16c");
        ctx.restore();
      } else {
        const info = numbers.get(e.slot) ?? { loss: 0, gain: 0, age, at: e };
        info.age = age;
        if (e.kind === "damage") info.loss += e.amount!;
        else info.gain += e.amount!;
        numbers.set(e.slot, info);
      }
    }
    ctx.save();
    const ground = e.kind === "pulse" || (e.kind === "impact" && e.cast?.skill.dive);
    ctx.translate(e.x, ground ? e.y : e.y - 24);
    if (e.kind === "cost") {
      ctx.globalAlpha = Math.min(1, (.8 - age) * 4);
      label(ctx, "消耗 " + e.amount, 0, 56 + age * 20, "#ffd368");
    } else if (e.kind === "pulse" && e.cast && age < .3) {
      const p = age / .3;
      ctx.globalAlpha = 1 - p;
      circle(ctx, 0, 0, e.cast.skill.radius * (.65 + p * .35));
      ctx.fillStyle = "#ff87462b"; ctx.fill();
      ctx.strokeStyle = "#ffdda1"; ctx.lineWidth = 5 - 4 * p; ctx.stroke();
    } else if (e.kind === "interrupt" || e.kind === "refund" || e.kind === "stun" || e.kind === "chargeLoss") {
      const color = e.kind === "refund" ? "#ff89b3" : e.kind === "stun" ? "#ffdf62" : "#46efff";
      ctx.globalAlpha = Math.min(1, (.8 - age) * 3);
      if (e.kind === "refund" && age < .4) {
        const p = age / .4;
        ctx.lineWidth = 4; ctx.strokeStyle = color;
        ctx.beginPath(); ctx.arc(0, 0, 46 - p * 20, -Math.PI / 2, Math.PI / 2); ctx.stroke();
        sparks(ctx, 1 - p, 58, color);
      }
      if (e.kind === "stun" && age < .28) sparks(ctx, age / .28, 65, color, 24);
      const text = e.kind === "interrupt" ? "打断" : e.kind === "stun" ? "眩晕"
        : e.kind === "refund" ? "回充 " + e.amount + "%" : "技能 −" + e.amount + "%";
      label(ctx, text, 0, 54 + age * 18, color);
    } else if (e.kind === "damage" && age < .22) {
      sparks(ctx, age / .22, 41, e.cast?.skill.color ?? "#ff9354");
      if (e.cast?.skill.effect === "blitzKick" && !e.collision) {
        ctx.globalAlpha = 1 - age / .22;
        for (let i = 0; i < 6; i++) {
          ctx.rotate(tau / 6); lightning(ctx, 28 + age * 130, i + Math.floor(time), e.cast.skill.color);
        }
      }
      if (e.cast?.skill.effect === "tyrant") {
        ctx.rotate(.77); ctx.fillStyle = "#fff4d3";
        ctx.fillRect(-38, -3, 76, 6); ctx.fillRect(-3, -38, 6, 76);
      }
    } else if (e.kind === "evade" && age < .28) {
      ctx.globalAlpha = 1 - age / .28; ctx.fillStyle = "#aeefff";
      for (let i = -1; i <= 1; i++) ctx.fillRect(-15, i * 9, 38, 2);
    } else if (e.cast && (e.kind === "release" || e.kind === "impact")) {
      const s = e.cast.skill;
      const duration = s.solarStorm ? .5 : s.effect === "spin" ? s.recovery : s.type === "breath" ? s.count * s.interval
        : s.type === "dash" ? s.range / s.speed : .34;
      if (age < duration && !s.effect?.endsWith("Kick") && !e.cast.cancelled && !(s.dive && e.kind === "release")) {
        burst(ctx, e.cast, age / duration, e.kind === "impact");
      }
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
