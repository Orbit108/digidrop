import { armors, type Armor } from "./armor.js";
import { caveSprite } from "./relic-cave.js";
import { clamp, type Point, type World } from "./world.js";

type Context = CanvasRenderingContext2D;
const tau = 2 * Math.PI;
// Each column follows the order in armors. Row 0 holds armor, row 1 its crest.
export const armorAtlasPath = "items/armor.png";
export const armorCellSize = 48;
// The 520-unit field floor ends at y=467. Keep drawing and hit testing below it.
export const armorBarHeight = 52;
const glow: Record<Armor, string> = {
  勇气: "#ff914b", 友情: "#68b6ff", 爱心: "#ff7092", 纯真: "#adf255", 知识: "#d697ff", 诚实: "#d2d3e4",
  希望: "#ffd753", 光明: "#ffb4e2", 温柔: "#e692fb", 奇迹: "#ffe25d", 命运: "#ffbc57"
};

function shape(ctx: Context, path: string, color: string, outline?: string) {
  const p = new Path2D(path);
  ctx.fillStyle = color;
  ctx.fill(p, "evenodd");
  if (outline) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = outline;
    ctx.stroke(p);
  }
}

export function icon(ctx: Context, atlas: HTMLImageElement, name: Armor, x: number, y: number, size: number, crest = false) {
  if (!atlas.complete || !atlas.naturalWidth || size <= 0) return;
  const cell = armorCellSize;
  const side = Math.round(size);
  ctx.drawImage(atlas, armors.indexOf(name) * cell, crest ? cell : 0, cell, cell,
    Math.round(x - side / 2), Math.round(y - side / 2), side, side);
}

export function formatRiftCountdown(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

// Paint the rift and timer together behind creatures, labels and dragging effects.
let riftEdge: Path2D | undefined, riftLines: Path2D | undefined;
const riftBits = [[-72, -10, 5], [-52, -18, 3], [-42, 19, 4], [-24, -24, 3],
  [33, -20, 5], [52, 12, 4], [68, 8, 3], [22, 22, 3], [-81, 19, 2], [80, -18, 2]];

export function drawRift(ctx: Context, atlas: HTMLImageElement, world: World, displayWidth: number, reduced: boolean) {
  const { width, height } = world.config.settings.field;
  const armor = world.state.rift;
  if (!armor || !displayWidth) return;
  riftEdge ??= new Path2D("M-94 10L-62 2H-51L-31 -7H-38L-18 -12L0 -22L16 -14H32L24 -10L57 -9L47 -6L94 -11L62 -2H49L30 7H38L18 12L0 22L-17 13H-35L-26 8L-58 9L-47 6Z");
  riftLines ??= new Path2D("M-89 9L-51 3L-32 -5L-19 -6L0 -20L19 -9H38L55 -12 M-55 12L-38 9H-19L0 20L19 6L32 5L51 -3L89 -10");
  const unit = width / displayWidth;
  const scale = Math.max(1, .66 * unit);
  ctx.save();
  ctx.translate(width / 2, Math.max(height * .17, 38 * unit));
  ctx.save();
  ctx.scale(scale, scale);
  ctx.save();
  ctx.scale(2.9, 1);
  const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, 43);
  haze.addColorStop(0, "#ae88ff99");
  haze.addColorStop(.5, "#7754f447");
  haze.addColorStop(1, "#36d5d000");
  ctx.fillStyle = haze;
  ctx.fillRect(-43, -43, 86, 86);
  ctx.restore();
  const edge = ctx.createLinearGradient(-94, 0, 94, 0);
  for (const [offset, color] of [[0, "#72e9dc00"], [.22, "#86e8e1"], [.4, "#bb9dff"], [.5, "#ffe4a3"],
    [.6, "#bb9dff"], [.78, "#86e8e1"], [1, "#72e9dc00"]] as const) edge.addColorStop(offset, color);
  ctx.fillStyle = "#100f2adb";
  ctx.fill(riftEdge);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.5;
  ctx.stroke(riftLines);
  ctx.globalAlpha = .5;
  ctx.stroke(riftEdge);
  ctx.lineWidth = 1.2;
  for (const [i, [x, y, size]] of riftBits.entries()) {
    const p = reduced ? .5 : (world.state.tick / world.state.tickRate / 2.8 + i * .37) % 1;
    ctx.globalAlpha = .85 * Math.sin(p * Math.PI);
    ctx.strokeStyle = i % 3 ? "#bba1ff" : "#77ebdf";
    ctx.strokeRect(x, y + (reduced ? 0 : 5 - p * 10), size, size);
  }
  ctx.globalAlpha = 1;
  ctx.shadowColor = glow[armor];
  ctx.shadowBlur = 5;
  icon(ctx, atlas, armor, 0, 0, 34, true);
  ctx.restore();

  // Match the bottom of the transparent hit target and keep the text in CSS pixels.
  ctx.translate(0, Math.max(height * .055, 19 * unit));
  ctx.scale(unit, unit);
  const seconds = world.riftSecondsLeft;
  ctx.beginPath();
  ctx.roundRect(-25.5, .5, 51, 17, [3, 7]);
  ctx.fillStyle = "#100f2ada";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = seconds <= 60 ? "#ffb96e" : "#b99bff91";
  ctx.stroke();
  ctx.font = 'bold 12px "Cascadia Mono", Consolas, monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = seconds <= 60 ? "#ffd28a" : "#f4ecff";
  ctx.fillText(formatRiftCountdown(seconds), 0, 9);
  ctx.restore();
}

export function drawRelic(ctx: Context, atlas: HTMLImageElement, world: World, reduced: boolean) {
  const site = world.state.relic;
  if (!site) return;
  const { x, y, armor, droppedAt } = site;
  const color = glow[armor];
  const tick = world.state.tick;
  const pulse = reduced ? 0 : Math.sin(tick * .15);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.beginPath();
  ctx.ellipse(0, 2, droppedAt === undefined ? 74 : 41, 11, 0, 0, tau);
  ctx.fillStyle = "#07181fc9";
  ctx.fill();
  ctx.shadowColor = color;
  if (droppedAt !== undefined) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const t = clamp((tick - droppedAt) / world.dropTicks, 0, 1);
    ctx.shadowBlur = 9;
    icon(ctx, atlas, armor, 0, -25 - (reduced ? 0 : Math.sin(t * Math.PI) * 54 + pulse * 3), 52);
    ctx.restore();
    return;
  }
  const progress = clamp(site.work / world.digTicks, 0, 1);
  const cave = caveSprite(armor, color);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cave, -64, -96, cave.width * 3, cave.height * 3);
  ctx.save();
  ctx.shadowBlur = 3 + 3 * progress + pulse;
  icon(ctx, atlas, armor, 0, -69, 34, true);
  ctx.fillStyle = color;
  for (let i = 0; i < Math.floor(progress * 14); i++) {
    const t = (i * .37 + (reduced ? 0 : tick / world.state.tickRate * .6)) % 1;
    ctx.globalAlpha = Math.sin(t * Math.PI);
    ctx.fillRect((i * 17 % 33) - 16, -10 - Math.round(t * 25), 3, 3);
  }
  ctx.restore();
  ctx.fillStyle = "#0b1a22";
  ctx.fillRect(-36, -110, 72, 9);
  ctx.fillStyle = color;
  ctx.fillRect(-34, -108, progress * 68, 5);
  ctx.font = "bold 16px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#091d2b";
  ctx.strokeText(armor + "遗迹", 0, -118);
  ctx.fillText(armor + "遗迹", 0, -118);
  ctx.restore();
}

export function drawArmorRise(ctx: Context, atlas: HTMLImageElement, name: Armor, { x, y }: Point, size: number, t: number, reduced: boolean, behind: boolean) {
  const color = glow[name];
  const grow = Math.min(1, t / .21);
  const orbit = clamp((t - .21) / .63, 0, 1);
  const angle = reduced ? 0 : orbit * tau * 1.5;
  const end = clamp((t - .84) / .16, 0, 1);
  const lift = size * .46 + (reduced ? 45 : orbit * 87);
  const radius = (reduced ? 48 : 56 * grow) * (1 - end);
  ctx.save();
  ctx.translate(x, y);
  ctx.shadowColor = color;
  ctx.shadowBlur = 4;
  for (const side of [-1, 1]) {
    const depth = Math.sin(angle) * side;
    if ((depth < 0) !== behind) continue;
    ctx.globalAlpha = 1 - end;
    icon(ctx, atlas, name, side * Math.cos(angle) * radius, -lift + 14 * depth,
      (reduced ? 54 : grow * 58) * (1 + depth * .15), side === 1);
  }
  if (!behind && !reduced) {
    ctx.globalAlpha = Math.min(1, t * 6);
    for (let i = 0; i < 38; i++) {
      const u = (i / 38 + t * 1.9) % 1;
      const a = i * 2.4 + angle;
      ctx.fillStyle = i % 3 ? color : "#ecffff";
      const r = radius * .83 + end * size * .45 * Math.sin(Math.PI * u);
      ctx.fillRect(r * Math.cos(a) - 2, -lift + u * (lift - 6), 4 + end * 6, 4);
    }
  }
  ctx.restore();
}

// Carry the light from the apex down to the normal evolution shell as it forms.
export function drawArmorWrap(ctx: Context, name: Armor, point: Point, size: number, progress: number) {
  if (progress >= .48) return;
  const t = progress / .48;
  const height = size * 1.18;
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.globalAlpha = 1 - t;
  for (let i = 0; i < 38; i++) {
    const u = (i / 38 + 1.9 + t * 1.5) % 1;
    const a = i * 2.4 + Math.PI * 3 + t * tau;
    const r = size * .45 * Math.sin(Math.PI * u);
    const lift = (size * .46 + 87) * (1 - t) + height * t;
    ctx.fillStyle = i % 3 ? glow[name] : "#ecffff";
    ctx.fillRect(r * Math.cos(a) - 2, -lift + u * (lift - 6), 10, 4);
  }
  ctx.restore();
}

function slots(world: World) {
  const { width, height } = world.config.settings.field;
  const owned = armors.filter(name => world.state.armorStock?.[name]);
  return owned.map((name, index) => ({
    name, x: width / 2 + (index - (owned.length - 1) / 2) * 68, y: height - armorBarHeight / 2
  }));
}

export function armorAt(world: World, point: Point) {
  return slots(world).find(slot => Math.abs(point.x - slot.x) <= 34 && Math.abs(point.y - slot.y) <= armorBarHeight / 2)?.name;
}

const largeIcon = { x: -6, y: -2, size: 46 };
const smallIcon = { x: -11, y: -8, size: 29 };
const flightSeconds = .8;
const flashSeconds = .24;

function drawArmorFlight(ctx: Context, atlas: HTMLImageElement, name: Armor, from: Point, to: Point, size: number, age: number) {
  const color = glow[name];
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 7;
  if (age < flightSeconds) {
    const t = age / flightSeconds;
    // Bend even a vertical flight so the icon clears the pickup text.
    const bend = to.x < from.x ? -38 : 38;
    for (let i = 9; i >= 0; i--) {
      const u = t - i * .025;
      if (u < 0) continue;
      const travel = u * u * (3 - 2 * u);
      const arc = 4 * u * (1 - u);
      const x = from.x + (to.x - from.x) * travel + bend * arc;
      const y = from.y + (to.y - from.y) * travel - 36 * arc;
      ctx.globalAlpha = 1 - i / 10;
      if (i === 0) {
        icon(ctx, atlas, name, x, y, 52 + (size - 52) * travel + 8 * arc);
      } else {
        const side = 9 - Math.floor(i / 1.5);
        ctx.fillStyle = i % 3 ? color : "#fffce6";
        ctx.fillRect(Math.round(x + (i % 2 ? 5 : -5)), Math.round(y), side, side);
      }
    }
  } else {
    const t = (age - flightSeconds) / flashSeconds;
    ctx.globalAlpha = 1 - t;
    icon(ctx, atlas, name, to.x, to.y, size * (1 + .2 * Math.sin(t * Math.PI)));
    for (let i = 0; i < 8; i++) {
      const angle = tau * i / 8;
      const r = size * .42 + 17 * t;
      ctx.fillStyle = i % 2 ? color : "#fffce6";
      ctx.fillRect(Math.round(to.x + Math.cos(angle) * r) - 2, Math.round(to.y + Math.sin(angle) * r) - 2, 4, 4);
    }
  }
  ctx.restore();
}

export function drawArmorBar(ctx: Context, atlas: HTMLImageElement, world: World, displayWidth: number, reduced: boolean, drag?: { name: Armor; point: Point }) {
  if (!world.state.armorStock) return;
  const compact = displayWidth < 600;
  const layout = compact ? largeIcon : smallIcon;
  const bar = slots(world);
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { name, x, y } of bar) {
    const count = world.state.armorStock[name]!;
    const color = glow[name];
    ctx.save();
    if (!world.canDragArmor(name)) ctx.globalAlpha = .42;
    ctx.translate(x, y);
    shape(ctx, "M-30 -17L-24 -23H30V17L24 23H-30Z", drag?.name === name ? "#34555e" : "#0b2029", color);
    icon(ctx, atlas, name, layout.x, layout.y, layout.size);
    if (compact) {
      ctx.font = "bold 27px monospace";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#071922";
      ctx.strokeText(String(count), 17, 9, 28);
      ctx.fillStyle = "#fff";
      ctx.fillText(String(count), 17, 9, 28);
    } else {
      ctx.font = "bold 15px sans-serif";
      ctx.fillStyle = color;
      ctx.fillText(name, 0, 14);
      ctx.fillStyle = "#f7fff9";
      ctx.font = "bold 18px monospace";
      ctx.fillText(String(count), 16, -4, 23);
    }
    ctx.restore();
  }
  if (!reduced) {
    for (const effect of world.effects) {
      if (effect.kind !== "armor") continue;
      const age = (world.state.tick - effect.tick) / world.state.tickRate;
      if (age >= flightSeconds + flashSeconds) continue;
      const slot = bar.find(item => item.name === effect.name);
      if (!slot) continue;
      const to = { x: slot.x + layout.x, y: slot.y + layout.y };
      drawArmorFlight(ctx, atlas, effect.name, effect.from, to, layout.size, age);
    }
  }
  if (drag) {
    const { name, point } = drag;
    const color = glow[name];
    const text = name + "装甲 · 拖至适配数码兽";
    const { width } = world.config.settings.field;
    // Leave space for the fixed-size level display above the canvas on narrow screens.
    const unit = width / Math.max(1, displayWidth);
    const fontSize = clamp(11 * unit, 17, 34);
    const centerY = Math.max(66, 36 * unit);
    ctx.font = `bold ${fontSize}px sans-serif`;
    const halfWidth = Math.ceil(ctx.measureText(text).width / 2 + fontSize * .8);
    ctx.fillStyle = "#091b26ee";
    ctx.fillRect(width / 2 - halfWidth, centerY - fontSize * .85, halfWidth * 2, fontSize * 1.7);
    ctx.fillStyle = color;
    ctx.fillText(text, width / 2, centerY);
    icon(ctx, atlas, name, point.x, point.y - 28, 56);
  }
  ctx.restore();
}
