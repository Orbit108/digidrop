import { movementTactics, type Form, type GameConfig, type Tactic } from "./config.js";
import { chooseMovementTarget, nearestMeat } from "./behavior.js";
import { resolveCombat } from "./combat.js";
import { evolutionOptions } from "./evolution.js";
import { levelProgress } from "./progression.js";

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
  vx: number;
  vy: number;
  facing: number;
  nextGrowth: number;
  nextTurn: number;
  coolUntil: number;
  tactic?: { kind: Tactic; until: number };
  target: { id: string; completesAt: number } | null;
  history: EvolutionHistory;
}
export type Entity = Egg | Creature;
interface CreatureDrag { entity: Creature; position: Point; outside: boolean }
export type EventKind = "egg" | "hatch" | "fight" | "draw" | "evolving" | "evolved" | "death" | "retire" | "recycle";
export interface GameEvent {
  id: number;
  kind: EventKind;
  text: string;
  tick: number;
  point?: Point;
  marker?: string;
}
type Effect = { kind: "loot"; from: Point; winnerId: number; to: Point }
  | { kind: "death"; position: Point; formId: string; entityId: number; facing: number; egg?: Pick<Egg, "id" | "color"> };
export type TimedEffect = Effect & { id: number; tick: number };
export interface FormPortrait {
  formId: string;
  name: string;
  frame: string;
}
export interface EvolutionHistory {
  complete: boolean;
  ancestors: FormPortrait[];
}
export interface ShowcaseEntry extends FormPortrait {
  id: number;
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
    this.recentContacts = new Set(this.state.contacts);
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
    return refund;
  }

  private gainExperience(amount: number) {
    const capacity = this.capacity;
    this.state.experience = Math.min(this.state.experience + amount, Number.MAX_SAFE_INTEGER);
    this.levelState = levelProgress(this.state.experience, this.config.settings.progression);
    this.refundEnergy(this.capacity - capacity);
  }

  ticks(seconds: number) { return Math.max(1, Math.round(seconds * this.state.tickRate)); }
  form(entity: Entity) { return this.config.forms.get(entity.formId)!; }
  combatDp(entity: Creature) {
    const baseDp = this.form(entity).dp;
    return baseDp === null ? null : baseDp + entity.dpBonus;
  }

  canRetire(entity: Entity) {
    if (entity.kind !== "creature" || entity.target) return false;
    const form = this.form(entity);
    return form.stage >= this.config.settings.showcase.minimumStage || form.evolutions.length === 0;
  }

  insideField({ x, y }: Point) {
    const { width, height } = this.config.settings.field;
    return x >= 0 && y >= 0 && x <= width && y <= height;
  }

  beginDrag(id: number) {
    if (this.dragState) return false;
    const entity = this.state.entities.find(item => item.id === id);
    if (entity?.kind !== "creature") return false;
    this.dragState = { entity, position: { x: entity.x, y: entity.y }, outside: false };
    return true;
  }

  moveDrag(point: Point) {
    if (!this.dragState || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    this.dragState.position = this.constrain(point);
    this.dragState.outside = !this.insideField(point);
  }

  releaseDrag(point: Point) {
    const drag = this.dragState;
    this.cancelDrag();
    if (!drag || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    Object.assign(drag.entity, this.constrain(point));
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

  private emit(kind: EventKind, text: string, point?: Point, marker?: string, effect?: Effect) {
    const event: GameEvent = { id: this.state.nextId++, kind, text, tick: this.state.tick };
    if (point) event.point = { x: point.x, y: point.y };
    if (marker) event.marker = marker;
    this.state.events.push(event);
    const max = this.config.settings.presentation.recentEvents;
    if (this.state.events.length > max) this.state.events.shift();
    if (effect) {
      this.recentEffects.push({ ...effect, id: event.id, tick: event.tick });
      if (this.recentEffects.length > this.config.settings.field.capacity * 2) this.recentEffects.shift();
    }
  }

  private constrain(point: Point): Point {
    const { field, movement: { bodyRadius: r } } = this.config.settings;
    return { x: clamp(point.x, field.left + r, field.right - r), y: clamp(point.y, field.top + r, field.bottom - r) };
  }

  drop(point: Point) {
    const { energy, egg } = this.config.settings;
    if (this.state.energy < energy.eggCost || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    this.state.energy -= energy.eggCost;
    this.spawnEgg(point, this.state.tick + this.ticks(egg.fallSeconds));
    this.emit("egg", `数码蛋已投放 · 消耗 ${energy.eggCost} 能量`);
    return true;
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
      if (entity.kind === "creature" && this.form(entity).dp !== null && entity.coolUntil <= this.state.tick) {
        entity.nextTurn = Math.min(entity.nextTurn, at);
      }
    }
  }

  private scatterRecycledMeat(entity: Creature) {
    const { data, recycleScatter } = this.config.settings.food;
    const portions = Math.floor(entity.data / data);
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
      id, ...portrait(form), stageName: form.stageName, dp: this.combatDp(entity), data: entity.data, history: entity.history
    });
    const refund = this.refundEnergy(this.config.settings.energy.retirementRefund);
    this.gainExperience(this.config.settings.progression.showcaseXp);
    this.state.stats.retired++;
    this.emit("retire", `${form.name} 已移入展示栏${refund ? ` · 能量 +${refund}` : ""}`,
      entity, refund ? `+${refund} 能量` : "已入栏");
    return true;
  }

  recycle(id: number) {
    const entity = this.state.entities.find(item => item.id === id);
    if (entity?.kind !== "creature") return false;
    const { name } = this.form(entity);
    this.remove(entity);
    this.scatterRecycledMeat(entity);
    const refund = this.refundEnergy(this.config.settings.energy.recycleRefund);
    this.emit("recycle", `${name} 已回收${refund ? ` · 能量 +${refund}` : ""}`,
      entity, refund ? `+${refund} 能量` : "已回收");
    return true;
  }

  step() {
    this.state.tick++;
    const tick = this.state.tick;
    for (let index = 0; index < this.state.entities.length; index++) {
      const entity = this.state.entities[index];
      if (entity.kind === "egg") {
        if (tick >= entity.hatchAt) this.state.entities[index] = this.hatch(entity);
        continue;
      }
      if (tick >= entity.nextGrowth) this.grow(entity);
      if (entity.target && tick >= entity.target.completesAt) this.finishEvolution(entity);
      if (!entity.target && entity !== this.dragState?.entity) this.move(entity);
    }
    this.checkContacts();
    this.feedCreatures();
  }

  private feedCreatures() {
    const meat = this.state.meat;
    if (!meat?.length) return;
    const { reach, intakePerSecond } = this.config.settings.food;
    const period = this.state.tickRate;
    const phase = ((this.state.tick - 1) % period) + 1;
    const intake = Math.floor(phase * intakePerSecond / period) - Math.floor((phase - 1) * intakePerSecond / period);
    if (intake === 0) return;
    let depleted = false;
    for (const entity of this.state.entities) {
      if (entity.kind !== "creature" || entity.target || entity === this.dragState?.entity || this.form(entity).dp === null) continue;
      const item = nearestMeat(entity, meat, reach, this.state.tick);
      if (!item) continue;
      const amount = Math.min(intake, item.data);
      entity.data += amount;
      item.data -= amount;
      if (item.data === 0) depleted = true;
    }
    if (depleted) this.state.meat = meat.filter(item => item.data > 0);
  }

  private hatch(egg: Egg): Creature {
    const { initialDataMin, initialDataMax } = this.config.settings.egg;
    const creature: Creature = {
      id: egg.id, x: egg.x, y: egg.y, bornAt: this.state.tick, kind: "creature", formId: egg.formId,
      data: Math.floor(this.range(initialDataMin, initialDataMax + 1)), dpBonus: 0, vx: 0, vy: 0, facing: 1,
      nextGrowth: this.state.tick + this.ticks(this.config.settings.growth.intervalSeconds),
      nextTurn: this.state.tick, coolUntil: this.state.tick, target: null, history: { complete: true, ancestors: [] }
    };
    this.state.stats.hatched++;
    this.discover(creature.formId);
    this.emit("hatch", `${this.form(egg).name} 孵化了`, egg, "孵化");
    return creature;
  }

  private grow(entity: Creature) {
    const growth = this.config.settings.growth;
    const baseDp = this.form(entity).dp;
    entity.nextGrowth += this.ticks(growth.intervalSeconds);
    entity.data += growth.amount;
    if (baseDp === null) {
      this.evolve(entity, "growth");
      return;
    }
    const factor = growth.baseDpScale / (growth.baseDpScale + baseDp);
    entity.data += Math.round(growth.dataGainBonus * factor);
    if (!entity.target) entity.dpBonus += growth.minimumDpGain + Math.round(growth.dpGainBonus * factor);
  }

  private move(entity: Creature) {
    const { movement, behavior } = this.config.settings;
    if (this.state.tick >= entity.nextTurn) {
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
    const bounded = this.constrain({ x, y });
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
    this.emit("evolving", `${form.name} 开始进化 · 资料 −${formatData(option.cost)}`, entity);
  }

  private finishEvolution(entity: Creature) {
    const from = this.form(entity);
    entity.history.ancestors.push(portrait(from));
    entity.formId = entity.target!.id;
    entity.target = null;
    delete entity.tactic;
    entity.dpBonus = 0;
    this.discover(entity.formId);
    const form = this.form(entity);
    const progression = this.config.settings.progression;
    if (form.stage >= progression.minimumEvolutionStage) this.gainExperience(progression.evolutionXp);
    if (form.dp !== null) entity.nextGrowth = this.state.tick + this.ticks(this.config.settings.growth.intervalSeconds);
    this.emit("evolved", `${from.name} 进化为 ${form.name}`, entity, "进化完成");
  }

  private checkContacts() {
    const eligible = this.state.entities.filter((entity): entity is Creature =>
      entity.kind === "creature" && entity !== this.dragState?.entity && !entity.target && this.form(entity).dp !== null);
    const radius = this.config.settings.movement.bodyRadius * 2;
    const current = new Set<string>();
    const defeated = new Set<number>();
    for (const [index, a] of eligible.entries()) {
      for (let i = index + 1; i < eligible.length; i++) {
        const b = eligible[i];
        if (defeated.has(a.id) || defeated.has(b.id) || a.target || b.target) continue;
        const gap = Math.hypot(a.x - b.x, a.y - b.y);
        if (gap > radius) continue;
        const pair = `${a.id}:${b.id}`;
        current.add(pair);
        if (this.recentContacts.has(pair) || a.coolUntil > this.state.tick || b.coolUntil > this.state.tick) continue;
        const loser = this.fight(a, b, gap);
        if (loser) defeated.add(loser.id);
      }
    }
    this.recentContacts = current;
    this.state.contacts = [...current];
  }

  private fight(a: Creature, b: Creature, gap: number) {
    const aForm = this.form(a);
    const bForm = this.form(b);
    const outcome = resolveCombat(
      { form: aForm, data: a.data, combatDp: this.combatDp(a) },
      { form: bForm, data: b.data, combatDp: this.combatDp(b) },
      this.config.settings.combat
    );
    if (outcome.result === "ineligible") return;
    this.state.stats.battles++;
    const point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.knockBack(a, b, gap);
    if (outcome.result === "draw") {
      this.emit("draw", `${aForm.name} 与 ${bForm.name} 战平`, point, "平局");
      return;
    }
    const winner = outcome.winner === "a" ? a : b;
    const loser = outcome.winner === "a" ? b : a;
    const winnerForm: Form = this.form(winner);
    winner.data += outcome.loot;
    loser.data -= outcome.loot;
    const from = { x: loser.x, y: loser.y };
    const to = { x: winner.x, y: winner.y };
    this.emit(
      "fight", `${winnerForm.name} 击败 ${this.form(loser).name} · 掠夺 ${formatData(outcome.loot)}`,
      point, `+${formatData(outcome.loot)}`, outcome.loot > 0 ? { kind: "loot", from, winnerId: winner.id, to } : undefined
    );
    if (loser.data === 0) {
      this.remove(loser);
      const egg = this.rebirthOnDefeat ? this.spawnEgg(from, this.state.tick) : undefined;
      const refund = egg ? 0 : this.refundEnergy(this.config.settings.energy.deathRefund);
      const result = egg ? "重孵" : refund ? `+${refund} 能量` : "战败";
      this.emit("death", `${this.form(loser).name} 战败 · ${result}`, from, result, {
        kind: "death", position: from, formId: loser.formId, entityId: loser.id, facing: loser.facing,
        egg: egg ? { id: egg.id, color: egg.color } : undefined
      });
    }
    this.evolve(winner, "win");
    return loser.data === 0 ? loser : undefined;
  }

  private knockBack(a: Creature, b: Creature, gap: number) {
    const { movement, combat } = this.config.settings;
    const axis = gap > 0 ? { x: (a.x - b.x) / gap, y: (a.y - b.y) / gap } : { x: 1, y: 0 };
    const separation = Math.max(1, movement.bodyRadius - gap / 2);
    for (const [body, sign] of [[a, 1], [b, -1]] as const) {
      const direction = { x: axis.x * sign, y: axis.y * sign };
      Object.assign(body, this.constrain({ x: body.x + direction.x * separation, y: body.y + direction.y * separation }));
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
