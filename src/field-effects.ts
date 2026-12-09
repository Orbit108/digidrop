import { clamp, type Point } from "./world.js";

const dataColors = ["#44d9ba", "#76f4d7", "#bdfff1"];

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
