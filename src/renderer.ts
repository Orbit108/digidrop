import { drawDigitama, drawDisintegration, drawEvolutionEgg, drawJogressBurst, drawJogressTrail, drawLoot, jogressPhase, jogressPosition, jogressScale } from "./field-effects.js";
import type { Form } from "./config.js";
import type { Armor } from "./armor.js";
import { armorAtlasPath, drawArmorBar, drawArmorRise, drawArmorWrap, drawRelic, drawRift } from "./armor-effects.js";
import { spriteScaleForData } from "./body-size.js";
import { drawFittedFrame, spriteMirror, type SpriteAssets } from "./sprites.js";
import { clamp, type Creature, type Entity, type Meat, type Point, type World } from "./world.js";

const compareDrawingDepth = (a: Entity | Meat, b: Entity | Meat) => a.y - b.y || a.id - b.id;

export class Renderer {
  armorDrag?: { name: Armor; point: Point };
  private readonly ctx: CanvasRenderingContext2D;
  private readonly armorAtlas: HTMLImageElement;
  private readonly background = document.createElement("canvas");
  private readonly dimLayer = document.createElement("canvas").getContext("2d")!;
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  constructor(readonly canvas: HTMLCanvasElement, readonly world: World, private readonly sprites: SpriteAssets) {
    this.ctx = canvas.getContext("2d")!;
    const { width, height } = world.config.settings.field;
    this.canvas.style.aspectRatio = `${width}/${height}`;
    this.background.width = width;
    this.background.height = height;
    this.paintLandscape(this.background.getContext("2d")!);
    sprites.image(world.config.settings.food.sprite);
    this.armorAtlas = sprites.image(armorAtlasPath);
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
    return this.world.state.entities.slice().sort((a, b) => compareDrawingDepth(b, a)).find(entity => {
      const { left, right, top, bottom, sprite } = this.interactionBounds(entity);
      if (point.x < left || point.x > right || point.y < top || point.y > bottom) return false;
      if (!sprite) return true;
      const x = sprite.mirror < 0 ? (right - point.x) / sprite.width : (point.x - left) / sprite.width;
      return this.sprites.hasVisiblePixel(sprite.image, x, (point.y - top) / sprite.height);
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
    const position = this.visualPosition(entity);
    const { x, y, scale } = position;
    const form = entity.kind === "creature" ? this.world.form(entity) : undefined;
    if (entity.kind === "creature" && form?.spriteGrowth) {
      const image = this.sprites.image(form.frames[this.frameIndex(entity, form)]);
      const sprite = this.dataSprite(form, entity, image, position, scale);
      if (sprite) {
        const { left, top, width, height } = sprite;
        return { left, right: left + width, top, bottom: top + height, sprite };
      }
    }
    const fittedSize = form ? presentation.spriteVisibleSizeByStage[form.stage] : undefined;
    const halfWidth = fittedSize === undefined ? presentation.spriteSize * .32 : Math.max(fittedSize / 2, movement.bodyRadius);
    const height = fittedSize ?? presentation.spriteSize * .75;
    return { left: x - halfWidth * scale, right: x + halfWidth * scale, top: y - height * scale, bottom: y + 9, sprite: undefined };
  }

  private frameIndex(entity: Creature, form: Form) {
    return Math.floor((this.world.state.tick + entity.id) / this.world.ticks(this.world.config.settings.presentation.animationSeconds)) % form.frames.length;
  }

  private dataSprite(form: Form, entity: Creature, image: HTMLImageElement, position: Point, animationScale: number) {
    const growth = form.spriteGrowth;
    if (!growth || !image.complete || !image.naturalWidth || !image.naturalHeight) return;
    const { presentation } = this.world.config.settings;
    const scale = spriteScaleForData(form, entity.data) * animationScale;
    const width = growth.spriteWidth * scale;
    const height = growth.spriteHeight * scale;
    const left = position.x - width / 2;
    const top = position.y - height;
    return { image, left, top, width, height, mirror: spriteMirror(entity.facing, presentation.spriteSourceFacing) };
  }

  private jogressPhase(tick: number, startsAt: number, completesAt: number) {
    const { riseShare, burstShare } = this.world.config.settings.presentation.effects.jogress;
    return jogressPhase(clamp((tick - startsAt) / (completesAt - startsAt), 0, 1), riseShare, burstShare);
  }

  private jogressPose(from: Point, partner: Point, progress: number) {
    const { spriteSize, effects: { jogress: { riseHeight, orbitTurns, endScale } } } = this.world.config.settings.presentation;
    const reduced = this.reducedMotion.matches;
    const scale = reduced ? 1 : jogressScale(progress, endScale);
    const { x, y } = jogressPosition(from, partner, progress, riseHeight, reduced ? 0 : orbitTurns);
    return { x, y: y - spriteSize / 2 * (1 - scale), scale };
  }

  private visualPosition(entity: Entity) {
    const tick = this.world.state.tick;
    let y = entity.y;
    if (entity.kind === "egg" && tick < entity.landAt) {
      const progress = (tick - entity.bornAt) / (entity.landAt - entity.bornAt);
      y -= (1 - progress * progress) * this.world.config.settings.egg.dropHeight;
    } else if (entity.kind === "creature") {
      const target = entity.target;
      if (target?.jogress && tick >= target.jogress.startsAt) {
        const partner = this.world.jogressPartner(entity);
        const stage = this.jogressPhase(tick, target.jogress.startsAt, target.completesAt);
        if (partner) return this.jogressPose(entity, partner, stage.phase === "rise" ? stage.progress : 1);
      } else if (entity.landing) {
        const { startsAt, landsAt, height } = entity.landing;
        const progress = clamp((tick - startsAt) / (landsAt - startsAt), 0, 1);
        y -= height * (1 - progress * progress);
      }
    }
    return { x: entity.x, y, scale: 1 };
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
    if (this.world.state.rift) drawRift(ctx, this.armorAtlas, this.world, display.width, this.reducedMotion.matches);
    const drag = this.world.dragged;
    const site = this.world.state.relic;
    if (site && site.droppedAt === undefined) drawRelic(ctx, this.armorAtlas, this.world, this.reducedMotion.matches);
    const floor = [...this.world.state.entities, ...this.world.meat].sort(compareDrawingDepth);
    // Composite effects together before dimming, including additive flashes and particle trails.
    const actors = this.armorDrag ? this.dimLayer : ctx;
    if (actors !== ctx) {
      if (actors.canvas.width !== pixelsWide || actors.canvas.height !== pixelsHigh) {
        actors.canvas.width = pixelsWide;
        actors.canvas.height = pixelsHigh;
      }
      actors.setTransform(ctx.getTransform());
      actors.imageSmoothingEnabled = false;
      actors.clearRect(0, 0, width, height);
    }
    // Draw recipients last so a nearby, ineligible creature cannot obscure them.
    const recipients: Entity[] = [];
    for (const item of floor) {
      if (!("kind" in item)) this.drawMeat(item);
      else if (item !== drag?.entity && !(item.kind === "creature" && item.target?.jogress)) {
        if (this.armorDrag && this.world.armorRoute(item, this.armorDrag.name)) recipients.push(item);
        else this.drawEntity(actors, item, !this.armorDrag && selected === item.id);
      }
    }
    if (site?.droppedAt !== undefined) drawRelic(ctx, this.armorAtlas, this.world, this.reducedMotion.matches);
    this.drawJogress(actors);
    this.drawEffects(actors);
    if (actors !== ctx) {
      actors.save();
      actors.globalCompositeOperation = "source-atop";
      actors.fillStyle = "rgba(0,0,0,.67)";
      actors.fillRect(0, 0, width, height);
      actors.restore();
      ctx.drawImage(actors.canvas, 0, 0, width, height);
    }
    for (const recipient of recipients) this.drawEntity(ctx, recipient, false);
    if (drag && !this.world.draggingOut) this.drawEntity(ctx, drag.entity, false, drag.position);
    drawArmorBar(ctx, this.armorAtlas, this.world, display.width, this.reducedMotion.matches, this.armorDrag);
  }

  private drawJogress(ctx: CanvasRenderingContext2D) {
    const { tick, entities } = this.world.state;
    const { spriteSize, effects: { jogress: { riseHeight, orbitTurns } } } = this.world.config.settings.presentation;
    const reduced = this.reducedMotion.matches;
    for (const entity of entities) {
      if (entity.kind !== "creature" || !entity.target?.jogress || entity.id > entity.target.jogress.partnerId) continue;
      const partner = this.world.jogressPartner(entity);
      if (!partner) continue;
      const { id, completesAt, jogress: { startsAt } } = entity.target;
      if (tick < startsAt) {
        this.drawEntity(ctx, entity, false);
        this.drawEntity(ctx, partner, false);
        continue;
      }
      const { phase, progress } = this.jogressPhase(tick, startsAt, completesAt);
      this.sprites.preload(this.world.config.forms.get(id)!);
      if (phase === "evolve") {
        drawEvolutionEgg(ctx, jogressPosition(entity, partner, 1, riseHeight, orbitTurns), spriteSize, reduced ? 1 : progress);
        continue;
      }

      const colors = [this.sprites.glowColor(this.world.form(entity)) ?? "#abedff",
        this.sprites.glowColor(this.world.form(partner)) ?? "#a3f4d3"] as const;
      if (phase === "burst") {
        const apex = jogressPosition(entity, partner, 1, riseHeight, orbitTurns);
        drawJogressBurst(ctx, { x: apex.x, y: apex.y - spriteSize / 2 }, spriteSize, progress, colors, reduced);
        continue;
      }

      const actors = [[entity, partner, colors[0]], [partner, entity, colors[1]]] as const;
      if (!reduced) {
        for (const [from, other, color] of actors) {
          drawJogressTrail(ctx, sample => {
            const point = jogressPosition(from, other, sample, riseHeight, orbitTurns);
            return { x: point.x, y: point.y - spriteSize / 2 };
          }, progress, color);
        }
      }
      for (const [from, other] of actors) {
        const pose = this.jogressPose(from, other, progress);
        this.drawEntity(ctx, from, false, pose, pose.scale);
      }
    }
  }

  private drawMeat(item: Meat) {
    const { sprite, spriteSize, data, recycleScatter } = this.world.config.settings.food;
    const image = this.sprites.image(sprite);
    if (!image.complete || !image.naturalWidth) return;
    const ctx = this.ctx;
    const tick = this.world.state.tick;
    const scale = spriteSize / Math.max(image.naturalWidth, image.naturalHeight);
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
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

  private drawEntity(ctx: CanvasRenderingContext2D, entity: Entity, selected: boolean, position: Point = this.visualPosition(entity), scale = 1) {
    const { x, y } = position;
    const { presentation, movement } = this.world.config.settings;
    const joint = entity.kind === "creature" && entity.target?.jogress;
    const ground = entity.kind === "egg" || entity.landing ? entity.y : y;
    const tick = this.world.state.tick;
    const radius = entity.kind === "creature" ? this.world.bodyRadius(entity) : movement.bodyRadius;
    const footprint = radius / movement.bodyRadius;
    if (!joint || tick < joint.startsAt) {
      ctx.beginPath(); ctx.ellipse(x, ground + 3, radius * .79, 6 * footprint, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#10251dcc"; ctx.fill();
    }
    if (selected) {
      ctx.beginPath(); ctx.ellipse(x, ground + 3, radius, 9 * footprint, 0, 0, Math.PI * 2);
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
      drawDigitama(ctx, entity.color);
      ctx.restore();
      return;
    }

    const form = this.world.form(entity);
    const pulse = Math.sin((tick + entity.id) * .34);
    const size = presentation.spriteSize;
    const index = this.frameIndex(entity, form);
    const image = this.sprites.image(form.frames[index]);
    const fitSize = presentation.spriteVisibleSizeByStage[form.stage];
    const frame = this.sprites.fittedFrames(form)?.[index];
    const dataSprite = form.spriteGrowth ? this.dataSprite(form, entity, image, position, scale) : undefined;
    const labelHeight = frame?.height ?? fitSize ?? size;
    const evolutionSize = Math.max(labelHeight, movement.bodyRadius * 2);
    const armor = entity.target?.armor;
    const rising = armor && tick < armor.wrapsAt;
    const rise = armor ? (tick - armor.startsAt) / (armor.wrapsAt - armor.startsAt) : 0;
    if (rising) drawArmorRise(ctx, this.armorAtlas, armor.name, position, evolutionSize, rise, this.reducedMotion.matches, true);
    const digging = this.world.isDigging(entity);
    let evolutionProgress = 0;
    if (entity.target && !joint) {
      this.sprites.preload(this.world.config.forms.get(entity.target.id)!);
      evolutionProgress = rising ? 0 : this.reducedMotion.matches ? 1 : clamp(
        1 - (entity.target.completesAt - tick) / this.world.ticks(this.world.config.settings.evolution.durationSeconds), 0, 1
      );
    }
    if (evolutionProgress < .58 && image.complete && image.naturalWidth && (fitSize === undefined || frame)) {
      ctx.save();
      if (dataSprite) {
        const { left, top, width, height, mirror } = dataSprite;
        ctx.translate(left + width / 2, top);
        ctx.scale(mirror, 1);
        ctx.drawImage(image, -width / 2, 0, width, height);
      } else {
        ctx.translate(x, y + (frame ? 0 : size * .06) * scale + (joint ? 0 : pulse * 1.2));
        if (digging && !this.reducedMotion.matches) ctx.rotate(entity.facing * (.13 + pulse * .16));
        ctx.scale(spriteMirror(entity.facing, presentation.spriteSourceFacing) * scale, scale);
        if (frame) drawFittedFrame(ctx, image, frame, -frame.width / 2, -frame.height);
        else ctx.drawImage(image, -size / 2, -size, size, size);
      }
      ctx.restore();
    }
    if (joint) return;
    if (rising) {
      drawArmorRise(ctx, this.armorAtlas, armor.name, position, evolutionSize, rise, this.reducedMotion.matches, false);
      return;
    }
    if (entity.target) drawEvolutionEgg(ctx, { x, y }, evolutionSize, evolutionProgress);
    if (armor) drawArmorWrap(ctx, armor.name, position, evolutionSize, evolutionProgress);
    if (ctx === this.dimLayer) return;

    const showcaseStatus = this.world.showcaseStatus(entity);
    const duplicate = showcaseStatus === "duplicate";
    const attr = form.attribute ? this.world.config.settings.combat.attributes[form.attribute] : null;
    const tag = this.world.onTrial(entity) ? "命运试炼中" : armor ? "装甲进化中" : entity.target ? "进化中" : digging ? "挖掘中" :
      showcaseStatus ? (duplicate ? "◆ 已重复" : "◆ 可展示") : form.name;
    ctx.font = "bold 14px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const tagWidth = ctx.measureText(tag).width;
    const starGap = 3;
    const suffixWidth = entity.favorite ? ctx.measureText("★").width + starGap : 0;
    const labelWidth = tagWidth + suffixWidth + 16;
    ctx.fillStyle = duplicate ? "#ffc0c0" : showcaseStatus ? "#8df5da" : "#0d262bdd";
    const center = dataSprite ? dataSprite.left + dataSprite.width / 2 : x;
    const labelX = clamp(center, labelWidth / 2, this.world.config.settings.field.width - labelWidth / 2);
    const labelY = entity.target ? y - evolutionSize * 1.18 - 8 : dataSprite ? dataSprite.top - 12 : y - labelHeight - (frame ? 12 : 3);
    ctx.beginPath(); ctx.rect(labelX - labelWidth / 2, labelY - 11, labelWidth, 21); ctx.fill();
    ctx.fillStyle = duplicate ? "#552525" : showcaseStatus ? "#173423" : attr?.color ?? "#eef8de";
    ctx.fillText(tag, labelX - suffixWidth / 2, labelY);
    if (entity.favorite) {
      ctx.fillStyle = showcaseStatus ? "#825000" : "#ffda64";
      ctx.fillText("★", labelX + (tagWidth + starGap) / 2, labelY);
    }
  }

  private drawEffects(actors: CanvasRenderingContext2D) {
    const { presentation } = this.world.config.settings;
    const duration = this.world.ticks(presentation.effectSeconds);
    if (!this.reducedMotion.matches) {
      const ctx = this.ctx;
      const { tick, entities } = this.world.state;
      for (const effect of this.world.effects) {
        if (effect.kind === "armor") continue; // Drawn over the inventory bar.
        const effectTicks = effect.kind === "loot" ? this.world.ticks(presentation.effects.lootSeconds)
          : effect.egg ? this.rebirthTicks() : this.world.ticks(presentation.effects.deathSeconds);
        const progress = (tick - effect.tick) / effectTicks;
        if (progress >= 1) continue;
        if (effect.kind === "loot") {
          const winner = entities.find(entity => entity.id === effect.winnerId);
          drawLoot(ctx, effect.from, winner ? this.visualPosition(winner) : effect.to, progress, effect.id);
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
      const ctx = event.kind === "evolved" || event.kind === "evolving" ? actors : this.ctx;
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
