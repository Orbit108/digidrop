import { movementTactics, type Form, type GameConfig, type Tactic } from "./config.js";
import { chooseMovementTarget, nearestMeat } from "./behavior.js";
import { bodyRadiusForData, spriteScaleForData } from "./body-size.js";
import { resolveCombat } from "./combat.js";
import { evolutionOptions, matchesJogress } from "./evolution.js";
import { levelProgress } from "./progression.js";
import { arenaEntry } from "./arena.js";
import { dealDestiny, decide, type Destiny } from "./destiny.js";
import { previousForm, resolveRift, rollDungeon } from "./rift.js";
import { armors, armorTarget, isArmor, type Armor, type Relic } from "./armor.js";

export interface Point { x: number; y: number }
export interface Meat extends Point {
  id: number;
  data: number;
  flight?: { from: Point; startsAt: number; landsAt: number; kind?: "drop" };
}
interface Body extends Point { id: number; bornAt: number }
interface Egg extends Body { kind: "egg"; formId: string; color: string; landAt: number; hatchAt: number }
export interface Creature extends Body {
  kind: "creature";
  formId: string;
  data: number;
  dpBonus: number;
  showcased?: boolean;
  favorite?: boolean;
  vx: number;
  vy: number;
  facing: number;
  nextGrowth: number;
  nextTurn: number;
  coolUntil: number;
  tactic?: { kind: Tactic; until: number };
  target: { id: string; completesAt: number; jogress?: { partnerId: number; startsAt: number };
    armor?: { name: Armor; startsAt: number; wrapsAt: number } } | null;
  landing?: { startsAt: number; landsAt: number; height: number };
  history: EvolutionHistory;
}
export type Entity = Egg | Creature;
interface CreatureDrag { entity: Creature; position: Point; outside: boolean }
export type EventKind = "egg" | "hatch" | "fight" | "draw" | "evolving" | "evolved" | "death" | "retire" | "return" | "recycle" | "relic";
export interface GameEvent {
  id: number;
  kind: EventKind;
  text: string;
  // Each offset points just past a name in the original message, even for identical names.
  subjects?: { id: number; end: number; favorite: boolean }[];
  tick: number;
  point?: Point;
  marker?: string;
  armor?: Armor;
}
type Effect = { kind: "loot"; from: Point; winnerId: number; to: Point }
  | { kind: "death"; position: Point; formId: string; entityId: number; facing: number; egg?: Pick<Egg, "id" | "color"> };
export type TimedEffect = (Effect & { id: number; tick: number })
  | { kind: "armor"; name: Armor; from: Point; tick: number };
export interface FormPortrait {
  formId: string;
  name: string;
  frame: string;
}
export interface EvolutionHistory {
  complete: boolean;
  ancestors: FormPortrait[];
  jogress?: { sourceIndex: number; partner: FormPortrait; history: EvolutionHistory }[];
}
export interface ShowcaseEntry extends FormPortrait {
  id: number;
  favorite?: boolean;
  stageName: string;
  dp: number | null;
  data: number;
  history: EvolutionHistory;
}
export interface Snapshot {
  version: 7;
  tickRate: number;
  seed: number;
  tick: number;
  nextId: number;
  energy: number;
  experience: number;
  capacityFloor: number;
  rebirthOnDefeat?: boolean;
  meat?: Meat[];
  nextMeatDropAt?: number;
  nextRelicAt?: number;
  relic?: Relic;
  rift?: Armor;
  riftExpiresAt?: number;
  destiny?: Destiny;
  armorStock?: Partial<Record<Armor, number>>;
  entities: Entity[];
  showcase: ShowcaseEntry[];
  discovered: string[];
  contacts: string[];
  events: GameEvent[];
  stats: { hatched: number; battles: number; retired: number };
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export const formatData = (amount: number) => amount.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
const digReach = 56;
const riftLifetimeMs = 60 * 60 * 1000;
const relicArmors = armors.filter(name => name !== "奇迹" && name !== "命运");

function portrait(form: Form): FormPortrait {
  return { formId: form.id, name: form.name, frame: form.frames[0] };
}

export class World {
  readonly state: Snapshot;
  private readonly recentEffects: TimedEffect[] = [];
  private recentContacts: Set<string>;
  private dragState?: CreatureDrag;
  private levelState: ReturnType<typeof levelProgress>;

  constructor(readonly config: GameConfig, seed: number, snapshot?: Snapshot) {
    this.state = snapshot ? structuredClone(snapshot) : {
      version: 7, tickRate: config.settings.simulation.ticksPerSecond, seed: (seed >>> 0) || 1,
      tick: 0, nextId: 1, energy: config.settings.energy.initial, experience: 0, capacityFloor: 0,
      entities: [], showcase: [], discovered: [], contacts: [], events: [],
      stats: { hatched: 0, battles: 0, retired: 0 }
    };
    this.levelState = levelProgress(this.state.experience, config.settings.progression);
    this.state.energy = Math.min(this.state.energy, this.energyCapacity);
    // Preserve elapsed time when loading a countdown from a longer spawn interval.
    if (this.state.nextRelicAt !== undefined) {
      const latest = this.state.tick + this.ticks(config.settings.relic.intervalSeconds[1]);
      this.state.nextRelicAt = Math.min(this.state.nextRelicAt, latest);
    }
    this.recentContacts = new Set(this.state.contacts);
    if (this.state.rift) {
      // Older saves have no creation time. Give their existing portal one full hour.
      this.state.riftExpiresAt ??= Date.now() + riftLifetimeMs;
      this.expireRift();
    }
  }

  get usedCapacity() { return this.state.entities.length + this.state.energy; }
  get progress(): Readonly<ReturnType<typeof levelProgress>> { return this.levelState; }
  get capacity() {
    const { progression, energy, field } = this.config.settings;
    const fromLevel = progression.initialCapacity + Math.floor((this.progress.level - 1) / progression.levelsPerSlot);
    return Math.min(field.capacity, Math.max(energy.initial, this.state.capacityFloor, fromLevel));
  }
  get nextCapacityLevel() {
    const { progression, field } = this.config.settings;
    return this.capacity < field.capacity ? 1 + (this.capacity - progression.initialCapacity + 1) * progression.levelsPerSlot : undefined;
  }
  get meat(): readonly Meat[] { return this.state.meat ?? []; }
  get meatCooldownTicks() { return Math.max(0, (this.state.nextMeatDropAt ?? 0) - this.state.tick); }
  get rebirthOnDefeat() { return this.state.rebirthOnDefeat ?? this.config.settings.egg.rebirthByDefault; }
  get effects(): readonly TimedEffect[] { return this.recentEffects; }
  setRebirthOnDefeat(enabled: boolean) { this.state.rebirthOnDefeat = enabled; }
  get dragged(): Readonly<CreatureDrag> | undefined { return this.dragState; }
  get draggingOut() {
    return Boolean(this.dragState?.outside && this.canRetire(this.dragState.entity));
  }
  private get energyCapacity() { return Math.max(0, this.capacity - this.state.entities.length); }

  private refundEnergy(amount: number) {
    const refund = Math.min(amount, Math.max(0, this.energyCapacity - this.state.energy));
    this.state.energy += refund;
  }

  private gainExperience(amount: number) {
    const capacity = this.capacity;
    this.state.experience = Math.min(this.state.experience + amount, Number.MAX_SAFE_INTEGER);
    this.levelState = levelProgress(this.state.experience, this.config.settings.progression);
    this.refundEnergy(this.capacity - capacity);
  }

  ticks(seconds: number) { return Math.max(1, Math.round(seconds * this.state.tickRate)); }
  form(entity: Entity) { return this.config.forms.get(entity.formId)!; }
  bodyRadius(entity: Creature) {
    return bodyRadiusForData(this.form(entity), entity.data, this.config.settings.movement.bodyRadius);
  }
  combatDp(entity: Creature) {
    const baseDp = this.form(entity).dp;
    return baseDp === null ? null : baseDp + entity.dpBonus;
  }

  toggleFavorite(id: number) {
    const entity = this.state.entities.find(body => body.id === id);
    if (entity?.kind !== "creature") return false;
    if (entity.favorite) delete entity.favorite;
    else entity.favorite = true;
    // Retain the last known star on records of creatures that later leave the field.
    for (const event of this.state.events) {
      for (const subject of event.subjects ?? []) {
        if (subject.id === id) subject.favorite = !!entity.favorite;
      }
    }
    return true;
  }

  canRetire(entity: Entity) {
    if (entity.kind !== "creature" || entity.target || entity.landing || this.onTrial(entity)) return false;
    const form = this.form(entity);
    return form.stage >= this.config.settings.showcase.minimumStage || (!form.evolutions.length
      && !this.config.jogressEvolutions.some(recipe => recipe.materials.some(material => material.formId === form.id)));
  }

  showcaseStatus(entity: Entity): "first" | "duplicate" | undefined {
    if (!this.canRetire(entity)) return;
    return this.state.showcase.some(entry => entry.formId === entity.formId) ? "duplicate" : "first";
  }

  jogressPartner(entity: Creature) {
    const partnerId = entity.target?.jogress?.partnerId;
    if (partnerId === undefined) return;
    const partner = this.state.entities.find(body => body.id === partnerId);
    return partner?.kind === "creature" ? partner : undefined;
  }

  insideField({ x, y }: Point) {
    const { width, height } = this.config.settings.field;
    return x >= 0 && y >= 0 && x <= width && y <= height;
  }

  beginDrag(id: number) {
    if (this.dragState) return false;
    const entity = this.state.entities.find(item => item.id === id);
    if (entity?.kind !== "creature" || entity.target?.jogress || entity.target?.armor || entity.landing) return false;
    this.dragState = { entity, position: { x: entity.x, y: entity.y }, outside: false };
    return true;
  }

  moveDrag(point: Point) {
    if (!this.dragState || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    this.dragState.position = this.constrain(point, this.dragState.entity);
    this.dragState.outside = !this.insideField(point);
  }

  releaseDrag(point: Point) {
    const drag = this.dragState;
    this.cancelDrag();
    if (!drag || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    Object.assign(drag.entity, this.constrain(point, drag.entity));
    return !this.insideField(point) && this.retire(drag.entity.id) ? "showcase" : "placed";
  }

  cancelDrag() { this.dragState = undefined; }

  private random() {
    this.state.seed = (Math.imul(this.state.seed, 1664525) + 1013904223) >>> 0;
    return this.state.seed / 4294967296;
  }

  private range(min: number, max: number) { return min + (max - min) * this.random(); }
  private pick<T>(entries: readonly T[]) { return entries[Math.floor(this.random() * entries.length)]; }

  private discover(formId: string) {
    if (this.state.discovered.includes(formId)) return;
    this.state.discovered.push(formId);
    this.gainExperience(this.config.settings.progression.discoveryXp);
  }

  private emit(kind: EventKind, message: string | (string | Creature)[], point?: Point, marker?: string, effect?: Effect) {
    const event: GameEvent = { id: this.state.nextId++, kind, text: "", tick: this.state.tick };
    for (const part of typeof message === "string" ? [message] : message) {
      if (typeof part === "string") event.text += part;
      else {
        event.text += this.form(part).name;
        (event.subjects ??= []).push({ id: part.id, end: event.text.length, favorite: !!part.favorite });
      }
    }
    if (point) event.point = { x: point.x, y: point.y };
    if (marker) event.marker = marker;
    this.state.events.push(event);
    const max = this.config.settings.presentation.recentEvents;
    if (this.state.events.length > max) this.state.events.shift();
    if (effect) this.recordEffect({ ...effect, id: event.id, tick: event.tick });
    return event;
  }

  private recordEffect(effect: TimedEffect) {
    this.recentEffects.push(effect);
    if (this.recentEffects.length > this.config.settings.field.capacity * 2) this.recentEffects.shift();
  }

  private constrain(point: Point, entity?: Creature): Point {
    const { field, movement } = this.config.settings;
    const radius = entity ? this.bodyRadius(entity) : movement.bodyRadius;
    const form = entity && this.form(entity);
    const growth = form?.spriteGrowth;
    if (!growth || !entity) return {
      x: clamp(point.x, field.left + radius, field.right - radius),
      y: clamp(point.y, field.top + radius, field.bottom - radius)
    };
    const scale = spriteScaleForData(form, entity.data);
    const halfWidth = growth.spriteWidth * scale / 2;
    const left = Math.max(field.left + radius, halfWidth);
    const right = Math.min(field.right - radius, field.width - halfWidth);
    const top = Math.max(field.top + radius, growth.spriteHeight * scale + movement.bodyRadius);
    const bottom = field.bottom - radius;
    return { x: left <= right ? clamp(point.x, left, right) : (left + right) / 2,
      y: top <= bottom ? clamp(point.y, top, bottom) : (top + bottom) / 2 };
  }

  drop(point: Point) {
    const { energy, egg } = this.config.settings;
    if (this.state.energy < energy.eggCost || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    this.state.energy -= energy.eggCost;
    this.spawnEgg(point, this.state.tick + this.ticks(egg.fallSeconds));
    this.emit("egg", `数码蛋已投放 · 消耗 ${energy.eggCost} 能量`);
    return true;
  }

  addDigimon(formId: string, initialData?: number) {
    const { field, gm } = this.config.settings;
    const form = this.config.forms.get(formId);
    if (!gm.enabled || !form || this.state.entities.length >= this.capacity
      || (initialData !== undefined && (!Number.isSafeInteger(initialData) || initialData < 0 || initialData > gm.maxInitialData))) return;
    const point = { x: this.range(field.left, field.right), y: this.range(field.top, field.bottom) };
    const creature = this.createCreature(this.state.nextId++, form, point, initialData);
    Object.assign(creature, this.constrain(point, creature));
    this.state.entities.push(creature);
    this.state.energy = Math.min(this.state.energy, this.energyCapacity);
    this.discover(formId);
    return creature;
  }

  placeMeat(point: Point) {
    if (this.meatCooldownTicks > 0 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const { egg, food } = this.config.settings;
    const landing = this.constrain(point);
    const startsAt = this.state.tick;
    const landsAt = startsAt + this.ticks(egg.fallSeconds);
    this.addMeat(landing, { kind: "drop", from: { x: landing.x, y: landing.y - egg.dropHeight }, startsAt, landsAt });
    this.state.nextMeatDropAt = startsAt + this.ticks(food.cooldownSeconds);
    this.notifyMeatAvailable(landsAt);
    return true;
  }

  private addMeat(point: Point, flight: NonNullable<Meat["flight"]>) {
    const item: Meat = { ...point, id: this.state.nextId++, data: this.config.settings.food.data, flight };
    (this.state.meat ??= []).push(item);
  }

  private notifyMeatAvailable(at: number) {
    for (const entity of this.state.entities) {
      if (entity.kind === "creature" && entity.coolUntil <= this.state.tick) {
        entity.nextTurn = Math.min(entity.nextTurn, at);
      }
    }
  }

  private scatterRecycledMeat(entity: Creature) {
    const { data, recycleScatter } = this.config.settings.food;
    const portions = Math.min(Math.floor(entity.data / data), recycleScatter.maxPieces);
    if (portions === 0) return;
    const startsAt = this.state.tick;
    const landsAt = startsAt + this.ticks(recycleScatter.seconds);
    const flight = { from: { x: entity.x, y: entity.y }, startsAt, landsAt };
    const offset = this.range(0, 2 * Math.PI);
    for (let index = 0; index < portions; index++) {
      const angle = offset + (index / portions) * 2 * Math.PI;
      const radius = recycleScatter.radius * (.24 + .76 * Math.sqrt(this.random()));
      this.addMeat(this.constrain({ x: entity.x + Math.cos(angle) * radius, y: entity.y + Math.sin(angle) * radius }), flight);
    }
    this.notifyMeatAvailable(landsAt);
  }

  private spawnEgg(point: Point, landAt: number) {
    const { egg, presentation } = this.config.settings;
    const total = this.config.eggs.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = this.range(0, total);
    const [formId] = this.config.eggs.find(([, weight]) => (roll -= weight) < 0) ?? this.config.eggs.at(-1)!;
    const body: Egg = {
      ...this.constrain(point), id: this.state.nextId++, bornAt: this.state.tick, kind: "egg",
      formId, color: this.pick(presentation.eggColors), landAt, hatchAt: landAt + this.ticks(egg.hatchSeconds)
    };
    this.state.entities.push(body);
    return body;
  }

  retire(id: number) {
    const entity = this.state.entities.find(item => item.id === id);
    if (!entity || entity.kind !== "creature" || !this.canRetire(entity)) return false;
    const form = this.form(entity);
    this.remove(entity);
    this.state.showcase.push({
      id, ...portrait(form), stageName: form.stageName, dp: this.combatDp(entity), data: entity.data, history: entity.history,
      ...(entity.favorite && { favorite: true })
    });
    this.refundEnergy(this.config.settings.energy.retirementRefund);
    if (!entity.showcased) {
      this.gainExperience(this.config.settings.progression.showcaseXp);
      this.state.stats.retired++;
    }
    this.emit("retire", [entity, " 已移入展示栏"], entity, "已入栏");
    return true;
  }

  private showcaseReturnBlock(entry: ShowcaseEntry) {
    if (!this.config.forms.has(entry.formId)) return "unavailable";
    if (this.state.entities.length >= this.capacity) return "full";
    if (this.state.energy < this.config.settings.energy.eggCost) return "energy";
  }

  private findReturnPoint(entity: Creature): Point {
    const { field, movement } = this.config.settings;
    const radius = this.bodyRadius(entity);
    const occupied = this.state.entities.map(body => ({
      x: body.x, y: body.y, radius: body.kind === "egg" ? movement.bodyRadius : this.bodyRadius(body)
    }));
    // Prefer the middle, then look for room away from immediate contact with other creatures.
    let best = this.constrain(entity, entity);
    let clearance = -Infinity;
    for (const y of [.5, .2, .8]) {
      for (const x of [.5, .3, .7, .1, .9]) {
        const point = this.constrain({
          x: field.left + (field.right - field.left) * x,
          y: field.top + (field.bottom - field.top) * y
        }, entity);
        const gap = Math.min(...occupied.map(body => Math.hypot(point.x - body.x, point.y - body.y) - body.radius - radius));
        if (gap >= movement.bodyRadius * 2) return point;
        if (gap > clearance) {
          best = point;
          clearance = gap;
        }
      }
    }
    return best;
  }

  returnFromShowcase(id: number, point?: Point) {
    if (this.dragState || (point !== undefined && !this.insideField(point))) return "cancelled";
    const { showcase, entities } = this.state;
    const index = showcase.findIndex(item => item.id === id);
    if (index < 0) return "cancelled";
    const entry = showcase[index];
    const blocked = this.showcaseReturnBlock(entry);
    if (blocked) return blocked;
    const form = this.config.forms.get(entry.formId)!;

    const entity = this.createCreature(id, form, point ?? { x: 0, y: 0 }, entry.data);
    entity.history = entry.history;
    entity.showcased = true;
    if (entry.favorite) entity.favorite = true;
    if (entry.dp !== null && form.dp !== null) entity.dpBonus = Math.max(0, entry.dp - form.dp);
    Object.assign(entity, point ? this.constrain(point, entity) : this.findReturnPoint(entity));
    showcase.splice(index, 1);
    entities.push(entity);
    this.state.energy -= this.config.settings.energy.eggCost;
    this.emit("return", [entity, " 回到养成区"], entity, "继续养成");
    return "returned";
  }

  recycle(id: number) {
    const entity = this.state.entities.find(item => item.id === id);
    if (entity && this.onTrial(entity)) return false;
    if (entity?.kind !== "creature" || entity.target?.jogress || entity.target?.armor || entity.landing) return false;
    this.remove(entity);
    this.scatterRecycledMeat(entity);
    this.refundEnergy(this.config.settings.energy.recycleRefund);
    this.emit("recycle", [entity, " 已回收"], entity, "已回收");
    return true;
  }

  armorRoute(entity: Entity, name: Armor) {
    if (entity.kind !== "creature" || entity.target || entity.landing || this.onTrial(entity) || entity === this.dragState?.entity) return;
    return armorTarget(this.config, this.form(entity), name);
  }

  canDragArmor(name: Armor) {
    return !!this.state.armorStock?.[name] && this.state.entities.some(entity => this.armorRoute(entity, name));
  }

  useArmor(name: Armor, id: number) {
    const stock = this.state.armorStock;
    const entity = this.state.entities.find(item => item.id === id);
    if (!stock?.[name] || entity?.kind !== "creature" || !this.startArmor(entity, name)) return false;
    stock[name] -= 1;
    return true;
  }

  private startArmor(entity: Creature, name: Armor) {
    const id = this.armorRoute(entity, name);
    if (!id) return false;
    const startsAt = this.state.tick;
    const wrapsAt = startsAt + this.ticks(this.config.settings.relic.riseSeconds);
    const completesAt = wrapsAt + this.ticks(this.config.settings.evolution.durationSeconds);
    entity.target = { id, completesAt, armor: { name, startsAt, wrapsAt } };
    entity.vx = entity.vy = 0;
    entity.nextTurn = completesAt;
    this.emit("evolving", [entity, ` 使用${name}装甲，开始装甲进化`]);
    return true;
  }

  get dungeon() {
    if (!this.riftSecondsLeft) return;
    return this.config.settings.rift.dungeons.find(d => d.armor === this.state.rift);
  }

  get riftSecondsLeft() {
    const deadline = this.state.riftExpiresAt;
    return deadline === undefined ? 0 : Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  }

  private clearRift() {
    delete this.state.rift;
    delete this.state.riftExpiresAt;
    delete this.state.destiny;
  }

  expireRift() {
    if (!this.state.rift || this.riftSecondsLeft) return false;
    this.emit("relic", `${this.state.rift}试炼已到期`);
    this.clearRift();
    return true;
  }

  abandonRift() {
    if (!this.dungeon) return false;
    this.emit("relic", `已放弃${this.state.rift}试炼`);
    this.clearRift();
    return true;
  }

  private updateRift() {
    if (this.expireRift()) return;
    const rules = this.config.settings.rift;
    if (this.state.rift || this.state.tick % this.ticks(rules.intervalSeconds) || !rules.chance) return;
    if (this.random() < rules.chance) this.openRift(rollDungeon(rules.dungeons, this.random()).armor);
  }

  private openRift(armor: Armor) {
    this.state.rift = armor;
    this.state.riftExpiresAt = Date.now() + riftLifetimeMs;
    this.emit("relic", `${armor}试炼已开启`);
  }

  addRift(armor: Armor) {
    if (!this.config.settings.gm.enabled || this.state.rift || !this.config.settings.rift.dungeons.some(d => d.armor === armor)) return false;
    this.openRift(armor);
    return true;
  }

  onTrial(body: Entity) {
    return this.state.destiny?.ids.includes(body.id) ?? false;
  }

  startDestiny(ids: readonly number[]) {
    if (this.dungeon?.armor !== "命运" || this.state.destiny || ids.length !== 2 || ids[0] === ids[1]) return;
    const candidates = this.riftCandidates();
    const [a, b] = ids.map(id => candidates.find(f => f.id === id));
    if (!a || !b || !previousForm(this.config, a) || !previousForm(this.config, b)) return;
    const data = (f: Creature) => arenaEntry(this.config, f.formId, f.dpBonus, f.data).data;
    const run = dealDestiny([a.id, b.id], [data(a), data(b)], this.state.seed ^ this.state.tick);
    this.state.destiny = run;
    return run;
  }

  chooseDestiny(run: Destiny, swap: boolean) {
    if (!run || run !== this.state.destiny || this.dungeon?.armor !== "命运" || typeof swap !== "boolean") return;
    const next = decide(run, swap);
    if (!next) return;
    if (!next.result) this.state.destiny = next;
    else {
      const party = run.ids.map(id => this.state.entities.find((e): e is Creature => e.id === id && e.kind === "creature")!);
      delete this.state.destiny;
      this.settleRift("命运", party, next.result === "won");
    }
    return next;
  }

  riftCandidates() {
    return this.state.entities.filter((body): body is Creature => body.kind === "creature"
      && !body.target && !body.landing && body !== this.dragState?.entity
      && /^(成长期|成熟期)/.test(this.form(body).stageName));
  }

  challengeRift(ids: readonly number[]) {
    const dungeon = this.dungeon;
    const { partySize } = this.config.settings.rift;
    if (!dungeon || dungeon.armor === "命运" || ids.length !== partySize || new Set(ids).size !== partySize) return;
    const party = this.riftCandidates().filter(body => ids.includes(body.id));
    if (party.length !== partySize) return;
    if (party.some(body => !previousForm(this.config, body))) return;
    const result = resolveRift(this.config, dungeon, party, this.state.seed ^ this.state.tick);
    if (!result) return;

    this.settleRift(dungeon.armor, party, result.won);
    return result;
  }

  private settleRift(armor: Armor, party: Creature[], won: boolean) {
    const { reward } = this.config.settings.rift;
    const team = party.flatMap((body, index) => [index ? "、" : " · ", { ...body }]);
    if (won) {
      this.clearRift();
      for (const body of party) body.data = Math.min(Number.MAX_SAFE_INTEGER, body.data + reward);
      const { width, top } = this.config.settings.field;
      this.storeArmor(armor, 1, { x: width / 2, y: top / 2 });
      this.emit("relic", [`${armor}试炼通关 · 获得${armor}装甲 · 全队资料 +${formatData(reward)}`, ...team]);
    } else {
      party.forEach(body => this.devolve(body, previousForm(this.config, body)!));
      this.emit("relic", [`${armor}试炼失败 · 全队退化一阶`, ...team]);
    }
  }

  private devolve(body: Creature, form: Form) {
    const history = body.history;
    if (history.ancestors.at(-1)?.formId === form.id) {
      history.ancestors.pop();
      if (history.jogress) history.jogress = history.jogress.filter(j => j.sourceIndex < history.ancestors.length);
    } else {
      body.history = { complete: false, ancestors: [] };
    }
    body.formId = form.id;
    body.dpBonus = form.dp === null ? 0 : Math.min(body.dpBonus, Number.MAX_SAFE_INTEGER - form.dp);
    body.nextGrowth = this.state.tick + this.ticks(this.config.settings.growth.intervalSeconds);
    delete body.tactic;
    delete body.showcased;
    this.discover(form.id);
  }

  get digTicks() { return this.ticks(this.config.settings.relic.digSeconds); }
  get dropTicks() { return this.ticks(.8); }

  private scheduleRelic() {
    const [min, max] = this.config.settings.relic.intervalSeconds;
    // Scheduling alone must not advance the sequence used by combat and movement.
    const roll = (Math.imul(this.state.seed ^ this.state.tick, 2654435761) >>> 0) / 4294967296;
    this.state.nextRelicAt = this.state.tick + this.ticks(min + (max - min) * roll);
  }

  addRelic(armor: Armor, replace = false) {
    if (!this.config.settings.gm.enabled || !isArmor(armor) || (this.state.relic && !replace)) return false;
    this.spawnRelic(armor);
    return true;
  }

  addArmor(armor: Armor, amount = 1) {
    if (!this.config.settings.gm.enabled || !isArmor(armor) || !Number.isSafeInteger(amount) || amount < 1
      || !Number.isSafeInteger((this.state.armorStock?.[armor] ?? 0) + amount)) return false;
    const { width, height } = this.config.settings.field;
    this.storeArmor(armor, amount, { x: width / 2, y: height / 2 });
    return true;
  }

  private storeArmor(armor: Armor, amount: number, from: Point) {
    const stock = this.state.armorStock ??= {};
    stock[armor] = Math.min(Number.MAX_SAFE_INTEGER, (stock[armor] ?? 0) + amount);
    this.recordEffect({ kind: "armor", name: armor, from, tick: this.state.tick });
  }

  private spawnRelic(armor: Armor) {
    const { field } = this.config.settings;
    const x = this.range(field.left + 100, field.right - 100);
    const y = this.range(field.top + 65, field.bottom - 65);
    this.state.relic = { armor, x, y, work: 0, participants: [] };
    delete this.state.nextRelicAt;
    this.emit("relic", `发现刻有${armor}徽章的遗迹`, { x, y }, "发现遗迹");
  }

  isDigging(entity: Creature) {
    const site = this.state.relic;
    return !this.onTrial(entity) && !!site && site.droppedAt === undefined && !entity.target && !entity.landing
      && entity !== this.dragState?.entity && this.form(entity).stageName.startsWith("成长期")
      && Math.hypot(entity.x - site.x, entity.y - site.y) <= digReach;
  }

  private approachRelic(body: Creature, site: Relic) {
    const digging = site.droppedAt === undefined;
    if (digging && !this.form(body).stageName.startsWith("成长期")) return false;
    if (body.coolUntil > this.state.tick && body.nextTurn > this.state.tick) return false;
    const dx = site.x - body.x, dy = site.y - body.y;
    const distance = Math.hypot(dx, dy);
    if (!digging && distance > this.config.settings.behavior.perceptionRadius) return false;
    const speed = distance <= (digging ? digReach : this.bodyRadius(body)) ? 0 : this.config.settings.movement.speedMax;
    body.vx = speed * dx / (distance || 1);
    body.vy = speed * dy / (distance || 1);
    body.nextTurn = this.state.tick + 1;
    if (dx) body.facing = Math.sign(dx);
    return true;
  }

  private rewardRelic(body: Creature, action: string) {
    const { reward } = this.config.settings.relic;
    body.data = Math.min(Number.MAX_SAFE_INTEGER, body.data + reward);
    this.emit("relic", [body, ` ${action} · 资料 +${formatData(reward)}`], body, `+${formatData(reward)}`);
  }

  private updateRelic() {
    const { relic: site, tick, entities } = this.state;
    if (!site) {
      if (this.state.nextRelicAt !== undefined && tick >= this.state.nextRelicAt) this.spawnRelic(this.pick(relicArmors));
      return;
    }
    if (site.droppedAt === undefined) {
      for (const body of entities) {
        if (body.kind !== "creature" || !this.isDigging(body)) continue;
        if (!site.participants.includes(body.id)) {
          site.participants.push(body.id);
          this.rewardRelic(body, "参与挖掘");
        }
        site.work++;
      }
      if (site.work >= this.digTicks) {
        site.droppedAt = tick;
        this.emit("relic", `挖出${site.armor}装甲`, site, `${site.armor}装甲`);
      }
      return;
    }
    if (tick < site.droppedAt + this.dropTicks) return;
    let closest: Creature | undefined;
    let nearest = Infinity;
    for (const body of entities) {
      if (body.kind !== "creature" || body.target || body.landing || this.onTrial(body) || body === this.dragState?.entity) continue;
      const gap = Math.hypot(body.x - site.x, body.y - site.y);
      if (gap <= this.bodyRadius(body) + 6 && gap < nearest) {
        closest = body;
        nearest = gap;
      }
    }
    if (!closest) return;
    delete this.state.relic;
    this.scheduleRelic();
    this.rewardRelic(closest, `拾取${site.armor}装甲`);
    if (!this.startArmor(closest, site.armor)) this.storeArmor(site.armor, 1, { x: site.x, y: site.y - 25 });
  }

  step() {
    if (!this.state.relic && this.state.nextRelicAt === undefined) this.scheduleRelic();
    this.state.tick++;
    const tick = this.state.tick;
    let completedJogress: Creature[] | undefined;
    for (let index = 0; index < this.state.entities.length; index++) {
      const entity = this.state.entities[index];
      if (entity.kind === "egg") {
        if (tick >= entity.hatchAt) this.state.entities[index] = this.hatch(entity);
        continue;
      }
      if (this.onTrial(entity)) { entity.nextGrowth++; continue; }
      if (entity.target?.jogress) {
        const { startsAt, partnerId } = entity.target.jogress;
        if (tick <= startsAt) {
          Object.assign(entity, this.constrain({
            x: entity.x + entity.vx / this.state.tickRate,
            y: entity.y + entity.vy / this.state.tickRate
          }, entity));
          if (tick === startsAt) entity.vx = entity.vy = 0;
        } else if (entity.id < partnerId && tick >= entity.target.completesAt) {
          (completedJogress ??= []).push(entity);
        }
        continue;
      }
      if (entity.landing) {
        if (tick < entity.landing.landsAt) continue;
        delete entity.landing;
      }
      if (tick >= entity.nextGrowth) this.grow(entity);
      if (entity.target && tick >= entity.target.completesAt) this.finishEvolution(entity);
      if (!entity.target && entity !== this.dragState?.entity) this.move(entity);
    }
    if (completedJogress) for (const entity of completedJogress) this.finishJogress(entity);
    this.updateRelic();
    this.updateRift();
    this.checkContacts();
    this.feedCreatures();
  }

  private feedCreatures() {
    const meat = this.state.meat;
    if (!meat?.length) return;
    const { reach, intakePerSecond, juvenileIntakePercent } = this.config.settings.food;
    // Use a full percentage cycle so fractional per-second rates still award whole points.
    const period = this.state.tickRate * 100;
    const phase = ((this.state.tick - 1) % period) + 1;
    const intakeForRate = (rate: number) => Math.floor(phase * rate / period) - Math.floor((phase - 1) * rate / period);
    const adultIntake = intakeForRate(intakePerSecond * 100);
    const juvenileIntake = intakeForRate(intakePerSecond * juvenileIntakePercent);
    if (adultIntake === 0 && juvenileIntake === 0) return;
    let depleted = false;
    for (const entity of this.state.entities) {
      if (entity.kind !== "creature" || entity.target || entity.landing || this.onTrial(entity) || entity === this.dragState?.entity) continue;
      const intake = this.form(entity).dp === null ? juvenileIntake : adultIntake;
      if (intake === 0) continue;
      const item = nearestMeat(entity, meat, reach, this.state.tick);
      if (!item) continue;
      const amount = Math.min(intake, item.data);
      entity.data += amount;
      item.data -= amount;
      if (item.data === 0) depleted = true;
    }
    if (depleted) this.state.meat = meat.filter(item => item.data > 0);
  }

  private createCreature(id: number, form: Form, { x, y }: Point, data?: number): Creature {
    const { initialDataMin, initialDataMax } = this.config.settings.egg;
    return {
      id, x, y, bornAt: this.state.tick, kind: "creature", formId: form.id,
      data: data ?? Math.floor(this.range(initialDataMin, initialDataMax + 1)), dpBonus: 0, vx: 0, vy: 0, facing: 1,
      nextGrowth: this.state.tick + this.ticks(this.config.settings.growth.intervalSeconds),
      nextTurn: this.state.tick, coolUntil: this.state.tick, target: null, history: { complete: form.stage === 1, ancestors: [] }
    };
  }

  private hatch(egg: Egg): Creature {
    const form = this.form(egg);
    const creature = this.createCreature(egg.id, form, egg);
    this.state.stats.hatched++;
    this.discover(creature.formId);
    this.emit("hatch", [creature, " 孵化了"], egg, "孵化");
    return creature;
  }

  private grow(entity: Creature) {
    const growth = this.config.settings.growth;
    const baseDp = this.form(entity).dp;
    const interval = this.ticks(growth.intervalSeconds);
    const factor = baseDp === null ? 0 : growth.baseDpScale / (growth.baseDpScale + baseDp);
    const baseDataGain = growth.amount + Math.round(growth.dataGainBonus * factor);
    // Spread fractional gains across scheduled intervals so data stays integral after a reload.
    const phase = Math.floor(Math.max(0, entity.nextGrowth - 1) / interval) % 100;
    const scaledGain = baseDataGain * growth.dataGainPercent;
    const gain = Math.floor((phase + 1) * scaledGain / 100) - Math.floor(phase * scaledGain / 100);
    entity.data = Math.min(Number.MAX_SAFE_INTEGER, entity.data + gain);
    entity.nextGrowth += interval;
    if (baseDp === null) {
      this.evolve(entity, "growth");
      return;
    }
    if (!entity.target) {
      const gain = growth.minimumDpGain + Math.round(growth.dpGainBonus * factor);
      entity.dpBonus = Math.min(Number.MAX_SAFE_INTEGER - baseDp, entity.dpBonus + gain);
    }
  }

  private move(entity: Creature) {
    const { movement, behavior } = this.config.settings;
    const approaching = this.state.relic && this.approachRelic(entity, this.state.relic);
    if (!approaching && this.state.tick >= entity.nextTurn) {
      const attribute = this.form(entity).attribute;
      if (attribute && behavior.profiles[attribute] === "random" && (!entity.tactic || entity.tactic.until <= this.state.tick)) {
        entity.tactic = { kind: this.pick(movementTactics), until: this.state.tick + this.ticks(behavior.randomTacticSeconds) };
      }
      const target = chooseMovementTarget(this.config, entity, this.state.entities, this.meat,
        this.state.tick, this.dragState?.entity.id, () => this.random());
      const angle = target ? Math.atan2(target.y - entity.y, target.x - entity.x) : this.range(0, Math.PI * 2);
      const speed = target === entity ? 0 : this.range(movement.speedMin, movement.speedMax);
      entity.vx = Math.cos(angle) * speed;
      entity.vy = Math.sin(angle) * speed;
      const seconds = target ? behavior.recheckSeconds : this.range(movement.turnSecondsMin, movement.turnSecondsMax);
      entity.nextTurn = this.state.tick + this.ticks(seconds);
    }
    const x = entity.x + entity.vx / this.state.tickRate;
    const y = entity.y + entity.vy / this.state.tickRate;
    const bounded = this.constrain({ x, y }, entity);
    if (x !== bounded.x) entity.vx *= -1;
    if (y !== bounded.y) entity.vy *= -1;
    if (entity.vx !== 0) entity.facing = Math.sign(entity.vx);
    Object.assign(entity, bounded);
  }

  private evolve(entity: Creature, trigger: "growth" | "win") {
    const form = this.form(entity);
    const rule = this.config.settings.evolution.stages[form.stage];
    if (entity.target || !form.evolutions.length || rule?.trigger !== trigger) return;
    const affordable = evolutionOptions(this.config, form).filter(option => entity.data >= option.threshold);
    if (!affordable.length || (rule.trigger === "win" && rule.chance < 1 && this.random() >= rule.chance)) return;
    const option = this.pick(affordable);
    entity.data -= option.cost;
    entity.target = { id: option.target.id, completesAt: this.state.tick + this.ticks(this.config.settings.evolution.durationSeconds) };
    this.emit("evolving", [entity, ` 开始进化 · 资料 −${formatData(option.cost)}`], entity);
  }

  private finishEvolution(entity: Creature) {
    const from = this.form(entity);
    const action = entity.target!.armor ? "装甲进化" : "进化";
    entity.history.ancestors.push(portrait(from));
    const before = { ...entity };
    this.applyEvolution(entity, entity.target!.id);
    const event = this.emit("evolved", [before, ` ${action}为 `, entity], entity, `${action}完成`);
    if (before.target?.armor) event.armor = before.target.armor.name;
  }

  private applyEvolution(entity: Creature, target: string, inheritedDpBonus = entity.dpBonus) {
    entity.formId = target;
    delete entity.showcased;
    entity.target = null;
    delete entity.tactic;
    this.discover(entity.formId);
    const form = this.form(entity);
    entity.dpBonus = form.dp === null ? 0 : Math.min(inheritedDpBonus, Number.MAX_SAFE_INTEGER - form.dp);
    const progression = this.config.settings.progression;
    if (form.stage >= progression.minimumEvolutionStage) this.gainExperience(progression.evolutionXp);
    if (form.dp !== null) entity.nextGrowth = this.state.tick + this.ticks(this.config.settings.growth.intervalSeconds);
  }

  private startJogress(first: Creature, second: Creature) {
    const recipe = this.config.jogressEvolutions.find(route => matchesJogress(route, first, second));
    if (!recipe) return false;
    // knockBack schedules the end of both partners' outward movement on the same tick.
    const startsAt = first.nextTurn;
    const completesAt = startsAt + this.ticks(this.config.settings.evolution.durationSeconds);
    first.target = { id: recipe.target, completesAt, jogress: { startsAt, partnerId: second.id } };
    second.target = { id: recipe.target, completesAt, jogress: { startsAt, partnerId: first.id } };
    this.emit("evolving", [first, "与", second, "开始联展进化"]);
    return true;
  }

  private finishJogress(entity: Creature) {
    const partner = this.jogressPartner(entity)!;
    const target = entity.target!.id;
    const source = this.form(entity);
    const otherSource = this.form(partner);
    const before = { ...entity };
    const sourceIndex = entity.history.ancestors.length;
    entity.history.ancestors.push(portrait(source));
    (entity.history.jogress ??= []).push({ sourceIndex, partner: portrait(otherSource), history: partner.history });
    entity.history.complete &&= partner.history.complete;
    if (partner.favorite) entity.favorite = true;
    entity.data = Math.min(Number.MAX_SAFE_INTEGER, entity.data + partner.data);
    const landingPoint = { x: (entity.x + partner.x) / 2, y: (entity.y + partner.y) / 2 };
    this.remove(partner);

    const { fallSeconds, riseHeight } = this.config.settings.presentation.effects.jogress;
    const startsAt = this.state.tick;
    const landsAt = startsAt + this.ticks(fallSeconds);
    entity.landing = { startsAt, landsAt, height: riseHeight };
    entity.vx = entity.vy = 0;
    entity.nextTurn = landsAt;
    entity.coolUntil = Math.max(entity.coolUntil, landsAt);
    const averageDpBonus = entity.dpBonus + Math.round((partner.dpBonus - entity.dpBonus) / 2);
    this.applyEvolution(entity, target, averageDpBonus);
    Object.assign(entity, this.constrain(landingPoint, entity));
    this.refundEnergy(this.config.settings.energy.eggCost);
    this.emit("evolved", [before, "与", partner, "联展进化为", entity],
      { x: entity.x, y: entity.y - riseHeight }, "联展进化");
  }

  private checkContacts() {
    const site = this.state.relic;
    const eligible = this.state.entities.filter((entity): entity is Creature =>
      entity.kind === "creature" && entity !== this.dragState?.entity && !entity.target && !entity.landing && !this.onTrial(entity) && !this.isDigging(entity)
      && !(site?.droppedAt !== undefined && this.state.tick < site.droppedAt + this.dropTicks && site.participants.includes(entity.id)));
    const defaultContactRadius = this.config.settings.movement.bodyRadius * 2;
    const current = new Set<string>();
    const defeated = new Set<number>();
    for (const [index, a] of eligible.entries()) {
      for (let i = index + 1; i < eligible.length; i++) {
        const b = eligible[i];
        if (defeated.has(a.id) || defeated.has(b.id) || a.target || b.target) continue;
        const radius = this.bodyRadius(a) + this.bodyRadius(b);
        const grown = radius > defaultContactRadius;
        const canFight = this.form(a).dp !== null && this.form(b).dp !== null;
        if (!canFight && !grown) continue;
        const gap = Math.hypot(a.x - b.x, a.y - b.y);
        if (gap > radius) continue;
        if (!canFight) {
          this.separateBodies(a, b, gap, radius);
          continue;
        }
        const pair = `${a.id}:${b.id}`;
        current.add(pair);
        if (this.recentContacts.has(pair) || a.coolUntil > this.state.tick || b.coolUntil > this.state.tick) {
          if (grown) this.separateBodies(a, b, gap, radius);
          continue;
        }
        const loser = this.fight(a, b, gap, radius);
        if (loser) defeated.add(loser.id);
      }
    }
    this.recentContacts = current;
    this.state.contacts = [...current];
  }

  private fight(a: Creature, b: Creature, gap: number, radius: number) {
    const aForm = this.form(a);
    const bForm = this.form(b);
    this.state.stats.battles++;
    const point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.knockBack(a, b, gap, radius);
    if (this.startJogress(a, b)) return;
    const outcome = resolveCombat(
      { form: aForm, data: a.data, combatDp: this.combatDp(a) },
      { form: bForm, data: b.data, combatDp: this.combatDp(b) },
      this.config.settings.combat
    );
    if (outcome.result === "ineligible") return;
    if (outcome.result === "draw") {
      this.emit("draw", [a, " 与 ", b, " 战平"], point, "平局");
      return;
    }
    const winner = outcome.winner === "a" ? a : b;
    const loser = outcome.winner === "a" ? b : a;
    winner.data += outcome.loot;
    loser.data -= outcome.loot;
    const from = { x: loser.x, y: loser.y };
    const to = { x: winner.x, y: winner.y };
    this.emit(
      "fight", [winner, " 击败 ", loser, ` · 掠夺 ${formatData(outcome.loot)}`],
      point, `+${formatData(outcome.loot)}`, outcome.loot > 0 ? { kind: "loot", from, winnerId: winner.id, to } : undefined
    );
    if (loser.data === 0) {
      this.remove(loser);
      const egg = this.rebirthOnDefeat ? this.spawnEgg(from, this.state.tick) : undefined;
      if (!egg) this.refundEnergy(this.config.settings.energy.deathRefund);
      this.emit("death", [loser, ` 战败${egg ? " · 重孵" : ""}`], from, egg ? "重孵" : "战败", {
        kind: "death", position: from, formId: loser.formId, entityId: loser.id, facing: loser.facing,
        egg: egg ? { id: egg.id, color: egg.color } : undefined
      });
    }
    this.evolve(winner, "win");
    return loser.data === 0 ? loser : undefined;
  }

  private separateBodies(a: Creature, b: Creature, gap: number, radius: number, minimumShift = 0) {
    const axis = gap > 0 ? { x: (a.x - b.x) / gap, y: (a.y - b.y) / gap } : { x: 1, y: 0 };
    const separation = Math.max(minimumShift, (radius - gap) / 2);
    const shift = (body: Creature, signedDistance: number) => {
      Object.assign(body, this.constrain({ x: body.x + axis.x * signedDistance, y: body.y + axis.y * signedDistance }, body));
    };
    if (separation > 0) {
      shift(a, separation);
      shift(b, -separation);
      if (radius > 2 * this.config.settings.movement.bodyRadius) {
        const remaining = () => radius - (a.x - b.x) * axis.x - (a.y - b.y) * axis.y;
        // If a wall blocks one body, let the other move through the remaining overlap.
        if (remaining() > 0) shift(a, remaining());
        if (remaining() > 0) shift(b, -remaining());
      }
    }
    return axis;
  }

  private knockBack(a: Creature, b: Creature, gap: number, radius: number) {
    const { movement, combat } = this.config.settings;
    const axis = this.separateBodies(a, b, gap, radius, 1);
    for (const [body, sign] of [[a, 1], [b, -1]] as const) {
      const direction = { x: axis.x * sign, y: axis.y * sign };
      body.vx = direction.x * movement.knockbackSpeed;
      body.vy = direction.y * movement.knockbackSpeed;
      body.nextTurn = this.state.tick + this.ticks(movement.knockbackSeconds);
      body.coolUntil = this.state.tick + this.ticks(combat.cooldownSeconds);
    }
  }

  private remove(entity: Entity) {
    if (entity === this.dragState?.entity) this.cancelDrag();
    const index = this.state.entities.indexOf(entity);
    if (index >= 0) this.state.entities.splice(index, 1);
  }
}
