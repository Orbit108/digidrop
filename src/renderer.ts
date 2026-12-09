import { drawDisintegration, drawEvolutionEgg, drawLoot } from "./field-effects.js";
import { drawFittedFrame, spriteMirror, type SpriteAssets } from "./sprites.js";
import { clamp, type Entity, type Point, type World } from "./world.js";

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly background = document.createElement("canvas");
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  constructor(readonly canvas: HTMLCanvasElement, readonly world: World, private readonly sprites: SpriteAssets) {
    this.ctx = canvas.getContext("2d")!;
    const { width, height } = world.config.settings.field;
    this.canvas.style.aspectRatio = `${width}/${height}`;
    this.background.width = width;
    this.background.height = height;
    this.paintLandscape(this.background.getContext("2d")!);
    sprites.image(world.config.settings.food.sprite);
    for (const [id] of world.config.eggs) sprites.preload(world.config.forms.get(id)!);
  }

  private paintLandscape(ctx: CanvasRenderingContext2D) {
    const { width, height, top, bottom, left, right } = this.world.config.settings.field;
    ctx.fillStyle = "#0c1a20";
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(width * .52, height * .47, 0, width * .52, height * .47, width * .59);
    glow.addColorStop(0, "#215558");
    glow.addColorStop(1, "#0c1a20");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.beginPath();
    for (let x = 0; x < width; x += 24) {
      ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, height);
    }
    for (let y = 0; y < height; y += 24) {
      ctx.moveTo(0, y + .5); ctx.lineTo(width, y + .5);
    }
    ctx.strokeStyle = "#91e2d419";
    ctx.lineWidth = 1;
    ctx.stroke();

    const floorTop = top - 18;
    const floorBottom = bottom + 27;
    const floorLeft = left - 15;
    const floorRight = right + 15;
    const bevel = 21;
    const floor = new Path2D();
    floor.moveTo(floorLeft + bevel, floorTop);
    floor.lineTo(floorRight - bevel, floorTop);
    floor.lineTo(floorRight, floorTop + bevel);
    floor.lineTo(floorRight, floorBottom - bevel);
    floor.lineTo(floorRight - bevel, floorBottom);
    floor.lineTo(floorLeft + bevel, floorBottom);
    floor.lineTo(floorLeft, floorBottom - bevel);
    floor.lineTo(floorLeft, floorTop + bevel);
    floor.closePath();

    const panel = ctx.createLinearGradient(0, floorTop, 0, floorBottom);
    panel.addColorStop(0, "#122d32");
    panel.addColorStop(1, "#1c4244");
    ctx.fillStyle = panel;
    ctx.fill(floor);
    ctx.strokeStyle = "#69ded077";
    ctx.lineWidth = 2;
    ctx.stroke(floor);
    ctx.save();
    ctx.clip(floor);
    ctx.beginPath();
    for (let x = floorLeft - width; x <= floorRight + width; x += 88) {
      const horizonX = width / 2 + (x - width / 2) * .43;
      ctx.moveTo(horizonX, floorTop); ctx.lineTo(x, floorBottom);
    }
    for (let row = 1; row < 11; row++) {
      const y = floorTop + (floorBottom - floorTop) * (row / 11) ** 1.58;
      ctx.moveTo(floorLeft, y); ctx.lineTo(floorRight, y);
    }
    ctx.strokeStyle = "#8cebd12e";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Trace pads and stepped tracks sit outside the active floor.
    for (const side of [1, -1]) {
      ctx.save();
      ctx.translate(side === 1 ? 0 : width, 0);
      ctx.scale(side, 1);
      for (let i = 0; i < 4; i++) {
        const y = floorTop * (.23 + i * .113);
        const end = width * (.17 + i * .035);
        const start = floorLeft * .55;
        ctx.beginPath();
        ctx.moveTo(start, y);
        ctx.lineTo(end - 26, y);
        ctx.lineTo(end, y + 26);
        ctx.lineTo(end + 30, y + 26);
        ctx.strokeStyle = i === 1 ? "#6befe5ae" : "#73ccc453";
        ctx.stroke();
        ctx.fillStyle = i === 1 ? "#9affee" : "#74cfc699";
        ctx.fillRect(end + 28, y + 24, 5, 5);
        ctx.fillRect(start - 2, y - 2, 4, 4);
      }
      ctx.fillStyle = "#70c2b87a";
      for (let i = 0; i < 7; i++) ctx.fillRect(floorLeft + i * 9, floorBottom + 16, 4, 8);
      ctx.restore();
    }
  }

  toWorld(clientX: number, clientY: number): Point {
    const rect = this.canvas.getBoundingClientRect();
    const { width, height } = this.world.config.settings.field;
    return { x: (clientX - rect.left) * width / rect.width, y: (clientY - rect.top) * height / rect.height };
  }

  hit(point: Point) {
    return this.world.state.entities.slice().sort((a, b) => b.y - a.y).find(entity => {
      const { left, right, top, bottom } = this.interactionBounds(entity);
      return point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
    });
  }

  entityClientBounds(entity: Entity) {
    const canvas = this.canvas.getBoundingClientRect();
    const { width, height } = this.world.config.settings.field;
    const bounds = this.interactionBounds(entity);
    return {
      left: canvas.left + bounds.left * canvas.width / width,
      right: canvas.left + bounds.right * canvas.width / width,
      top: canvas.top + bounds.top * canvas.height / height,
      bottom: canvas.top + bounds.bottom * canvas.height / height
    };
  }

  private interactionBounds(entity: Entity) {
    const { presentation, movement } = this.world.config.settings;
    const { x, y } = this.visualPosition(entity);
    const fittedSize = entity.kind === "creature" ? presentation.spriteVisibleSizeByStage[this.world.form(entity).stage] : undefined;
    const halfWidth = fittedSize === undefined ? presentation.spriteSize * .32 : Math.max(fittedSize / 2, movement.bodyRadius);
    const height = fittedSize ?? presentation.spriteSize * .75;
    return { left: x - halfWidth, right: x + halfWidth, top: y - height, bottom: y + 9 };
  }

  private visualPosition(entity: Entity) {
    let y = entity.y;
    if (entity.kind === "egg" && this.world.state.tick < entity.landAt) {
      const progress = (this.world.state.tick - entity.bornAt) / (entity.landAt - entity.bornAt);
      y -= (1 - progress * progress) * this.world.config.settings.egg.dropHeight;
    }
    return { x: entity.x, y };
  }

  draw(selected?: number) {
    const { width, height } = this.world.config.settings.field;
    const ratio = this.canvas.ownerDocument.defaultView?.devicePixelRatio || 1;
    const display = this.canvas.getBoundingClientRect();
    const pixelsWide = Math.max(1, Math.round(display.width * ratio));
    const pixelsHigh = Math.max(1, Math.round(display.height * ratio));
    if (this.canvas.width !== pixelsWide || this.canvas.height !== pixelsHigh) {
      this.canvas.width = pixelsWide; this.canvas.height = pixelsHigh;
    }
    const ctx = this.ctx;
    ctx.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.background, 0, 0);
    this.drawMeat();
    const drag = this.world.dragged;
    for (const entity of this.world.state.entities.slice().sort((a, b) => a.y - b.y)) {
      if (entity !== drag?.entity) this.drawEntity(entity, selected === entity.id);
    }
    this.drawEffects();
    if (drag && !this.world.draggingOut) this.drawEntity(drag.entity, false, drag.position);
  }

  private drawMeat() {
    const { meat } = this.world;
    if (!meat.length) return;
    const { sprite, spriteSize, data, recycleScatter } = this.world.config.settings.food;
    const image = this.sprites.image(sprite);
    if (!image.complete || !image.naturalWidth) return;
    const ctx = this.ctx;
    const tick = this.world.state.tick;
    const scale = spriteSize / Math.max(image.naturalWidth, image.naturalHeight);
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    for (const item of meat) {
      let { x, y } = item;
      const flight = item.flight;
      if (flight && tick < flight.landsAt) {
        const elapsed = (tick - flight.startsAt) / (flight.landsAt - flight.startsAt);
        if (flight.kind === "drop") {
          ctx.beginPath(); ctx.ellipse(x, y + 3, width * .35, 4, 0, 0, Math.PI * 2);
          ctx.fillStyle = "#10251dcc"; ctx.fill();
          y = flight.from.y + (y - flight.from.y) * elapsed ** 2;
        } else if (!this.reducedMotion.matches) {
          const travel = elapsed * (2 - elapsed);
          x = flight.from.x + (x - flight.from.x) * travel;
          y = flight.from.y + (y - flight.from.y) * travel - recycleScatter.height * Math.sin(Math.PI * elapsed);
        }
      }
      ctx.drawImage(image, Math.round(x - width / 2), Math.round(y - height * .8), width, height);
      if (item.data < data) {
        ctx.fillStyle = "#142a2d";
        ctx.fillRect(item.x - 13, item.y + 11, 26, 4);
        ctx.fillStyle = "#80f7e2";
        ctx.fillRect(item.x - 13, item.y + 11, Math.round(26 * item.data / data), 4);
      }
    }
  }

  private drawEntity(entity: Entity, selected: boolean, position = this.visualPosition(entity)) {
    const ctx = this.ctx;
    const { x, y } = position;
    const { presentation, movement } = this.world.config.settings;
    const ground = entity.kind === "egg" ? entity.y : y;
    const tick = this.world.state.tick;
    ctx.beginPath(); ctx.ellipse(x, ground + 3, movement.bodyRadius * .79, 6, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#10251dcc"; ctx.fill();
    if (selected) {
      ctx.beginPath(); ctx.ellipse(x, ground + 3, movement.bodyRadius, 9, 0, 0, Math.PI * 2);
      ctx.lineWidth = 2; ctx.strokeStyle = "#c9ffe0"; ctx.stroke();
    }
    if (entity.kind === "egg") {
      ctx.save(); ctx.translate(x, y - 19); ctx.rotate(Math.sin((tick - entity.bornAt) * .23) * .13);
      if (!this.reducedMotion.matches && entity.bornAt === entity.landAt) {
        const age = (tick - entity.bornAt) / this.rebirthTicks();
        if (age < 1 && this.world.effects.some(effect => effect.kind === "death" && effect.egg?.id === entity.id)) {
          ctx.globalAlpha = clamp((age - .78) / .22, 0, 1);
        }
      }
      ctx.fillStyle = "#f2fae5"; ctx.strokeStyle = "#112c24"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, 0, 15, 20, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.save(); ctx.clip();
      ctx.fillStyle = entity.color; ctx.fillRect(-15, -2, 30, 14);
      ctx.fillStyle = "#31594c67"; ctx.fillRect(-5, 0, 6, 6); ctx.fillRect(8, 8, 6, 5); ctx.fillRect(-16, 8, 5, 5);
      ctx.restore(); ctx.restore();
      return;
    }

    const form = this.world.form(entity);
    const pulse = Math.sin((tick + entity.id) * .34);
    const size = presentation.spriteSize;
    const index = Math.floor((tick + entity.id) / this.world.ticks(presentation.animationSeconds)) % form.frames.length;
    const image = this.sprites.image(form.frames[index]);
    const fitSize = presentation.spriteVisibleSizeByStage[form.stage];
    const frame = this.sprites.fittedFrames(form)?.[index];
    const labelHeight = frame?.height ?? fitSize ?? size;
    const evolutionSize = Math.max(labelHeight, movement.bodyRadius * 2);
    let evolutionProgress = 0;
    if (entity.target) {
      this.sprites.preload(this.world.config.forms.get(entity.target.id)!);
      evolutionProgress = this.reducedMotion.matches ? 1 : clamp(
        1 - (entity.target.completesAt - tick) / this.world.ticks(this.world.config.settings.evolution.durationSeconds), 0, 1
      );
    }
    if (evolutionProgress < .58 && image.complete && image.naturalWidth && (fitSize === undefined || frame)) {
      ctx.save();
      ctx.translate(x, y + (frame ? 0 : size * .06) + pulse * 1.2);
      ctx.scale(spriteMirror(entity.facing, presentation.spriteSourceFacing), 1);
      if (frame) {
        drawFittedFrame(ctx, image, frame, -frame.width / 2, -frame.height);
      } else {
        ctx.drawImage(image, -size / 2, -size, size, size);
      }
      ctx.restore();
    }
    if (entity.target) drawEvolutionEgg(ctx, { x, y }, evolutionSize, evolutionProgress);

    const canRetire = this.world.canRetire(entity);
    const attr = form.attribute ? this.world.config.settings.combat.attributes[form.attribute] : null;
    const tag = entity.target ? "进化中" : canRetire ? "◆ 可展示" : form.name;
    ctx.font = "bold 14px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const labelWidth = ctx.measureText(tag).width + 16;
    ctx.fillStyle = canRetire ? "#8df5da" : "#0d262bdd";
    const labelY = entity.target ? y - evolutionSize * 1.18 - 8 : y - labelHeight - (frame ? 12 : 3);
    ctx.beginPath(); ctx.rect(x - labelWidth / 2, labelY - 11, labelWidth, 21); ctx.fill();
    ctx.fillStyle = canRetire ? "#173423" : attr?.color ?? "#eef8de";
    ctx.fillText(tag, x, labelY);
  }

  private drawEffects() {
    const ctx = this.ctx;
    const { presentation } = this.world.config.settings;
    const duration = this.world.ticks(presentation.effectSeconds);
    if (!this.reducedMotion.matches) {
      const { tick, entities } = this.world.state;
      for (const effect of this.world.effects) {
        const effectTicks = effect.kind === "loot" ? this.world.ticks(presentation.effects.lootSeconds)
          : effect.egg ? this.rebirthTicks() : this.world.ticks(presentation.effects.deathSeconds);
        const progress = (tick - effect.tick) / effectTicks;
        if (progress >= 1) continue;
        if (effect.kind === "loot") {
          const winner = entities.find(entity => entity.id === effect.winnerId);
          drawLoot(ctx, effect.from, winner ?? effect.to, progress, effect.id);
        } else {
          const form = this.world.config.forms.get(effect.formId)!;
          const index = Math.floor((effect.tick + effect.entityId) / this.world.ticks(presentation.animationSeconds)) % form.frames.length;
          const image = this.sprites.image(form.frames[index]);
          if (!image.complete || !image.naturalWidth) continue;
          const frame = this.sprites.fittedFrames(form)?.[index];
          const size = presentation.spriteSize;
          const source = frame?.source ?? { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
          const position = { x: effect.position.x, y: effect.position.y + (frame ? 0 : size * .06) };
          drawDisintegration(ctx, position, {
            image, source, width: frame?.width ?? size, height: frame?.height ?? size,
            mirror: spriteMirror(effect.facing, presentation.spriteSourceFacing)
          }, progress, effect.id, effect.egg?.color);
        }
      }
    }
    for (const event of this.world.state.events) {
      if (!event.point || !event.marker) continue;
      const elapsed = (this.world.state.tick - event.tick) / duration;
      if (elapsed >= 1) continue;
      const opacity = clamp(1 - elapsed, 0, 1);
      const { x, y } = event.point;
      ctx.save();
      ctx.globalAlpha = opacity;
      if (event.kind !== "fight" && event.kind !== "death") {
        ctx.strokeStyle = "#c4ffd8";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(x, y - 10, 9 + elapsed * 32, 5 + elapsed * 18, 0, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.font = "bold 19px sans-serif"; ctx.textAlign = "center";
      ctx.lineWidth = 4; ctx.strokeStyle = "#163024"; ctx.fillStyle = "#f1ffcc";
      ctx.strokeText(event.marker, x, y - 35 - elapsed * 28); ctx.fillText(event.marker, x, y - 35 - elapsed * 28);
      ctx.restore();
    }
  }

  private rebirthTicks() {
    const { presentation, egg } = this.world.config.settings;
    return Math.min(this.world.ticks(presentation.effects.rebirthSeconds), this.world.ticks(egg.hatchSeconds));
  }
}
