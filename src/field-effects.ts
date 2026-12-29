import { clamp, type Point } from "./world.js";

const dataColors = ["#44d9ba", "#76f4d7", "#bdfff1"];

export function jogressPosition(from: Point, partner: Point, progress: number, height: number, turns: number): Point {
  const angle = progress * turns * 2 * Math.PI;
  const dx = (from.x - partner.x) / 2;
  const dy = (from.y - partner.y) / 2;
  const radius = 1 - progress;
  const spread = 1 + 2 * Math.sin(Math.PI * progress);
  const rise = progress * height;
  return {
    x: (from.x + partner.x) / 2 + (dx * Math.cos(angle) - dy * Math.sin(angle)) * radius * spread,
    y: (from.y + partner.y) / 2 - rise + (dx * Math.sin(angle) + dy * Math.cos(angle)) * radius * (1 - .5 * progress)
  };
}

export function jogressPhase(progress: number, riseShare: number, burstShare: number) {
  if (progress < riseShare) return { phase: "rise", progress: progress / riseShare } as const;
  const evolutionStart = riseShare + burstShare;
  if (progress < evolutionStart) return { phase: "burst", progress: (progress - riseShare) / burstShare } as const;
  return { phase: "evolve", progress: (progress - evolutionStart) / (1 - evolutionStart) } as const;
}

export function jogressScale(progress: number, endScale: number) {
  return endScale + (1 - endScale) * (1 - progress) ** 3;
}

export function drawJogressTrail(ctx: CanvasRenderingContext2D, sample: (progress: number) => Point, progress: number, color: string) {
  const samples = 16;
  const history = Math.min(progress, .26);
  const points = Array.from({ length: samples + 1 }, (_, i) => sample(progress - history * (1 - i / samples)));
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  const head = points[samples];
  const aura = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, 23);
  aura.addColorStop(0, color);
  aura.addColorStop(1, "transparent");
  ctx.fillStyle = aura;
  ctx.globalAlpha = Math.min(.45, progress * 3);
  ctx.fillRect(head.x - 23, head.y - 23, 46, 46);

  for (let i = 1; i <= samples; i++) {
    const tail = i / samples;
    ctx.beginPath();
    ctx.moveTo(points[i - 1].x, points[i - 1].y);
    ctx.lineTo(points[i].x, points[i].y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = tail * .035;
    ctx.lineWidth = 8 + 15 * tail;
    ctx.stroke();
    ctx.globalAlpha = tail * .11;
    ctx.lineWidth = 4 + 6 * tail;
    ctx.stroke();
    ctx.globalAlpha = tail * .65;
    ctx.lineWidth = 1 + 3 * tail;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawJogressBurst(ctx: CanvasRenderingContext2D, { x, y }: Point, size: number, progress: number,
  colors: readonly [string, string], reduced: boolean) {
  const expansion = 1 - (1 - progress) ** 3;
  const fade = (1 - progress) ** 1.4;
  const radius = size * (reduced ? .66 : .5 + expansion * .82);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, "#fffdf0");
  glow.addColorStop(.22, "#d8fff3");
  glow.addColorStop(.52, "#86e7f57a");
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.globalAlpha = fade * (reduced ? .28 : .89);
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);

  if (!reduced) {
    const rays = 16;
    for (let i = 0; i < rays; i++) {
      const angle = i / rays * Math.PI * 2 + .08 * (i % 3);
      const reach = radius * (i % 4 === 0 ? 1.12 : .56 + (i % 5) * .081);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      const beam = ctx.createLinearGradient(0, 0, reach, 0);
      beam.addColorStop(0, "#ffffff");
      beam.addColorStop(.35, colors[i % 2]);
      beam.addColorStop(1, "transparent");
      const width = (i % 4 === 0 ? 6 : 3) * (1 - progress * .7);
      ctx.globalAlpha = fade * .88;
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(0, -width);
      ctx.lineTo(reach, 0);
      ctx.lineTo(0, width);
      ctx.fill();
      ctx.fillStyle = i % 3 === 0 ? "#f9ffed" : colors[i % 2];
      ctx.fillRect(reach * (.54 + progress * .47), (i % 3 - 1) * 5, 4 - 2 * progress, 4 - 2 * progress);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(x, y, radius * .58, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#d1fff3";
    ctx.globalAlpha = Math.sin(Math.PI * progress) * .47;
    ctx.stroke();
  }
  ctx.restore();
}

function pixelNoise(seed: number) {
  return ((Math.imul(seed ^ 0x9e3779b9, 0x45d9f3b) ^ (seed << 15)) >>> 0) / 0x100000000;
}

export function drawLoot(ctx: CanvasRenderingContext2D, from: Point, to: Point, progress: number, seed: number) {
  ctx.save();
  for (let pixel = 0; pixel < 26; pixel++) {
    const noise = pixelNoise(seed + pixel * 71);
    const start = (pixel % 7) * .034;
    const age = (progress - start) / (.76 - start / 3);
    if (age < 0 || age >= 1) continue;
    const travel = age * age * (3 - 2 * age);
    const fan = Math.sin(Math.PI * age) * (noise - .5);
    const x = from.x + (to.x - from.x) * travel + fan * 57;
    const y = from.y + (to.y - from.y) * travel - 29 - Math.sin(Math.PI * age) * (12 + noise * 42);
    const size = pixel % 4 === 0 ? 5 : 3;
    ctx.globalAlpha = Math.min(1, age * 12, (1 - age) * 8);
    ctx.fillStyle = dataColors[pixel % dataColors.length];
    ctx.fillRect(Math.round(x / 2) * 2, Math.round(y / 2) * 2, size, size);
  }
  const pulse = Math.max(0, (progress - .62) / .38);
  if (pulse > 0) {
    const edge = 8 + pulse * 17;
    ctx.globalAlpha = (1 - pulse) * .8;
    ctx.strokeStyle = dataColors[1];
    ctx.lineWidth = 2;
    ctx.strokeRect(to.x - edge, to.y - 29 - edge, edge * 2, edge * 2);
  }
  ctx.restore();
}

interface SpritePieces {
  image: HTMLImageElement;
  source: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  mirror: number;
}

export function drawDisintegration(ctx: CanvasRenderingContext2D, position: Point, sprite: SpritePieces, progress: number, seed: number, eggColor?: string) {
  const { image, source, width, height, mirror } = sprite;
  const grid = 9;
  const w = width / grid;
  const h = height / grid;
  const sw = source.width / grid;
  const sh = source.height / grid;
  const scatter = eggColor ? Math.min(progress, .46) : progress;
  const gather = eggColor ? clamp((progress - .4) / .5, 0, 1) : 0;
  const merge = gather * gather * (3 - 2 * gather);
  const pixels = clamp((merge - .42) / .45, 0, 1);
  const fade = Math.min(1, (1 - progress) / (eggColor ? .19 : .25));
  ctx.save();
  ctx.translate(position.x, position.y);
  ctx.scale(mirror, 1);
  for (let row = 0; row < grid; row++) {
    for (let col = 0; col < grid; col++) {
      const noise = pixelNoise(seed + (row * grid + col) * 29);
      const spread = Math.max(0, scatter - (1 - row / grid) * .15);
      const dx = (col - (grid - 1) / 2) * (10 + noise * 12) * spread;
      const dy = -spread * (15 + noise * 75) + spread * spread * 44;
      const originX = col * w - width / 2 + dx;
      const originY = row * h - height + dy;
      const vertical = (row - 4) / 4.6;
      const eggX = (col - 4) * 3.25 * Math.sqrt(1 - vertical * vertical);
      const eggY = -19 + vertical * 20;
      const x = Math.round(originX + (eggX - originX) * merge);
      const y = Math.round(originY + (eggY - originY) * merge);
      const dw = w + (3.5 - w) * merge;
      const dh = h + (4.5 - h) * merge;
      if (pixels < 1) {
        ctx.globalAlpha = (1 - spread * .95) * (1 - pixels) * fade;
        ctx.drawImage(image, source.x + col * sw, source.y + row * sh, sw, sh, x, y, dw, dh);
      }
      if (eggColor && pixels > 0) {
        ctx.globalAlpha = pixels * fade;
        ctx.fillStyle = row >= 4 && row <= 6 ? eggColor : "#f2fae5";
        ctx.fillRect(x, y, dw, dh);
      }
    }
  }
  ctx.restore();
}

export function drawDigitama(ctx: CanvasRenderingContext2D, color: string) {
  ctx.save();
  ctx.fillStyle = "#f2fae5"; ctx.strokeStyle = "#112c24"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(0, 0, 15, 20, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.clip();
  ctx.fillStyle = color; ctx.fillRect(-15, -2, 30, 14);
  ctx.fillStyle = "#31594c67"; ctx.fillRect(-5, 0, 6, 6); ctx.fillRect(8, 8, 6, 5); ctx.fillRect(-16, 8, 5, 5);
  ctx.restore();
}

export function drawEvolutionEgg(ctx: CanvasRenderingContext2D, { x, y }: Point, size: number, progress: number) {
  const height = size * 1.18;
  const radius = height * .375;
  const bottom = y + 4;
  const top = bottom - height;
  const shell = new Path2D();
  shell.ellipse(x, top + height / 2, radius, height / 2, 0, 0, Math.PI * 2);

  ctx.save();
  const cover = Math.max(0, Math.min(1, (progress - .26) / .32));
  if (cover > 0) {
    ctx.globalAlpha = cover;
    ctx.fillStyle = "#133d3b";
    ctx.fill(shell);
    ctx.strokeStyle = "#9fffe8";
    ctx.lineWidth = 2;
    ctx.stroke(shell);
    ctx.save();
    ctx.clip(shell);
    const pitch = Math.max(7, size * .14);
    for (let row = 0; row < 12; row++) {
      const bandY = top + (row - 1 + (progress * 8) % 1) * pitch;
      ctx.strokeStyle = dataColors[row % dataColors.length];
      ctx.lineWidth = Math.max(2, size * .047);
      ctx.beginPath();
      ctx.moveTo(x - radius, bandY + pitch * .6);
      ctx.quadraticCurveTo(x, bandY + pitch, x + radius, bandY - pitch * .4);
      ctx.stroke();
    }
    ctx.restore();
  }

  for (let strip = 0; strip < 21; strip++) {
    const lift = (strip / 21 + progress * 2.1) % 1;
    const angle = strip * 2.4 + progress * 17;
    const orbit = radius * Math.sin(Math.PI * lift) * (.35 + Math.min(1, progress * 2));
    const px = x + Math.cos(angle) * orbit;
    const py = bottom - lift * height * 1.1 + Math.sin(angle) * 6;
    ctx.globalAlpha = Math.sin(Math.PI * lift) * Math.min(1, progress * 8);
    ctx.fillStyle = dataColors[strip % dataColors.length];
    const width = 7 + (strip % 4) * 3;
    const left = Math.round(px - width / 2);
    ctx.fillRect(left, Math.round(py), width, 3);
    ctx.fillRect(left + width + 3, Math.round(py), 3, 3);
  }
  ctx.restore();
}
