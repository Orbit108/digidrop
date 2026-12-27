import { act } from "./arena-ai.js";
import { bodyRadiusForData, spriteScaleForData } from "./body-size.js";
import { ArenaCombat, airborne, along, coordinate, distance as gapBetween, firstContact, incomingDamageScale, type Cast, type Position } from "./arena-combat.js";
import type { ArenaConfig, ArenaSkill } from "./arena-skills.js";
import type { Form, GameConfig } from "./config.js";

export const ARENA_SEATS = 8;
export const ARENA_WIDTH = 960;
export const ARENA_HEIGHT = 520;
export const arenaFloor = { left: 93, right: 867, top: 93, bottom: 453 };

export interface ArenaEntry { formId: string; growthDp: number; data: number; readonly pastureData?: number }
export interface ArenaSeat extends ArenaEntry { bot: boolean }
export interface ArenaBattle { seed: number; seats: ArenaSeat[] }
export interface ArenaFighter extends ArenaSeat {
  readonly initialData: number;
  readonly grownSprite?: { width: number; height: number; shadowScale: number };
  slot: number; form: Form; dp: number; x: number; y: number;
  previousX: number; previousY: number;
  facing: number; cooldownUntil: number; proteinUntil: number;
  skillCooldowns?: Map<ArenaSkill, number>;
  chargeReset?: { tick: number; fraction: number; fullTicks: number };
  vx: number; vy: number;
  skills: readonly ArenaSkill[];
  meleeOnly: boolean;
  tactic: string;
  cast?: Cast; lastCast?: Cast;
  recoverUntil: number; hitTick: number; dodgeReady: number; slowUntil: number;
  dodge?: { start: number; end: number; angle: number; threat: Cast };
  dodgeBoost?: { until: number; cooldownTicks: number; chance: number };
  stunUntil: number; frozenUntil: number;
  push?: { angle: number; speed: number; until: number; collision?: Cast };
  burn?: { source: number; damage: number; next: number; end: number };
  opponentSlot?: number;
}
export interface ArenaItem {
  kind: "meat" | "protein";
  x: number; y: number;
  expiresAt: number;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

export function arenaRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function arenaStageDp(config: GameConfig, stage: number) {
  const dp = [...config.forms.values()].filter(form => form.stage === stage && form.dp !== null)
    .map(form => form.dp!).sort((a, b) => a - b);
  return dp[Math.floor((dp.length - 1) / 2)];
}

export function arenaEntry(config: GameConfig, formId: string, growthDp: number, data: number): ArenaEntry {
  const form = config.forms.get(formId);
  if (!form || form.dp === null || !Number.isSafeInteger(growthDp) || growthDp < 0 || !Number.isSafeInteger(data) || data < 0) {
    throw new Error("参赛数码兽的数据无效。");
  }
  const { startingDataMin, dataCap } = config.settings.arena;
  const startingData = clamp(data, startingDataMin, dataCap);
  if (form.spriteGrowth && data !== startingData) return { formId, growthDp, data: startingData, pastureData: data };
  return { formId, growthDp, data: startingData };
}

export function prepareArenaBattle(config: GameConfig, players: readonly ArenaEntry[], seed: number): ArenaBattle {
  if (players.length < 1 || players.length > ARENA_SEATS) throw new Error("请加入 1 至 8 只参赛数码兽。");
  const entrants = players.map(({ formId, growthDp, data, pastureData }) => arenaEntry(config, formId, growthDp, pastureData ?? data));
  const stage = config.forms.get(entrants[0].formId)!.stage;
  if (entrants.some(entry => config.forms.get(entry.formId)!.stage !== stage)) {
    throw new Error("同一场比赛的参赛数码兽必须属于同一养成阶段。");
  }
  const forms = [...config.forms.values()].filter(form => form.stage === stage && form.dp !== null);
  const chosen = new Set(entrants.map(entry => entry.formId));
  let remaining = forms.filter(form => !chosen.has(form.id));
  const average = (key: "growthDp" | "data") => {
    const divisor = BigInt(entrants.length);
    const total = entrants.reduce((sum, entry) => sum + BigInt(entry[key]), 0n);
    return Number((total + divisor / 2n) / divisor);
  };
  const growthDp = average("growthDp");
  const data = average("data");
  const random = arenaRandom(seed);
  const seats: ArenaSeat[] = entrants.map(entry => ({ ...entry, bot: false }));
  while (seats.length < ARENA_SEATS) {
    if (!remaining.length) remaining = forms.slice();
    const [form] = remaining.splice(Math.floor(random() * remaining.length), 1);
    seats.push({ formId: form.id, growthDp, data, bot: true });
  }
  return { seed: seed >>> 0, seats };
}

function bodyScale(config: GameConfig, seat: ArenaEntry) {
  const base = config.settings.movement.bodyRadius;
  return bodyRadiusForData(config.forms.get(seat.formId)!, seat.pastureData ?? seat.data, base) / base;
}

// Resolve size once per entrant so targeting, warnings and replay validation use the same radius.
export function arenaSeatSkills(config: ArenaConfig, seat: ArenaEntry) {
  const skills = config.arenaSkills.get(seat.formId)!;
  const scale = bodyScale(config, seat);
  return scale === 1 ? skills : skills.map(s => s.dive ? { ...s, radius: s.radius * scale } : s);
}

export class ArenaMatch {
  readonly fighters: ArenaFighter[];
  readonly items: ArenaItem[] = [];
  readonly tickRate: number;
  tick = 0;
  winner?: ArenaFighter;
  readonly combat = new ArenaCombat(this);
  readonly random: () => number;
  private nextMeat: number;
  private nextProtein: number;

  constructor(readonly config: ArenaConfig, battle: ArenaBattle) {
    this.tickRate = config.settings.simulation.ticksPerSecond;
    this.random = arenaRandom(battle.seed ^ 0x9e3779b9);
    const startAngle = this.random() * Math.PI * 2;
    const positions = battle.seats.map((_, index) => index);
    for (let index = positions.length - 1; index > 0; index--) {
      const other = Math.floor(this.random() * (index + 1));
      [positions[index], positions[other]] = [positions[other], positions[index]];
    }
    const { baseDpWeight, baseDpSwing, growthDpCap, growthDpScale, meatSeconds, proteinSeconds } = config.settings.arena;
    const baseline = arenaStageDp(config, config.forms.get(battle.seats[0].formId)!.stage);
    this.fighters = battle.seats.map((seat, slot) => {
      const form = config.forms.get(seat.formId)!;
      const sizeData = seat.pastureData ?? seat.data;
      const scale = spriteScaleForData(form, sizeData);
      const grownSprite = form.spriteGrowth && {
        width: form.spriteGrowth.spriteWidth * scale,
        height: form.spriteGrowth.spriteHeight * scale,
        shadowScale: bodyScale(config, seat)
      };
      const skills = arenaSeatSkills(config, seat);
      const base = clamp((form.dp! - baseline) * baseDpWeight, -baseDpSwing, baseDpSwing);
      const growth = growthDpCap * (seat.growthDp / (seat.growthDp + growthDpScale));
      const angle = startAngle + positions[slot] * (2 * Math.PI / ARENA_SEATS);
      const x = coordinate(480 + Math.cos(angle) * 155), y = coordinate(273 + Math.sin(angle) * 155);
      return {
        ...seat, initialData: seat.data, form, slot, grownSprite, dp: Math.round(baseline + base + growth),
        x, y, previousX: x, previousY: y,
        facing: Math.cos(angle) > 0 ? -1 : 1, cooldownUntil: this.spawnDelay(config.settings.arena.openingSeconds), proteinUntil: 0,
        vx: 0, vy: 0, recoverUntil: 0, hitTick: -Infinity, slowUntil: 0, dodgeReady: 0, stunUntil: 0, frozenUntil: 0,
        skills, meleeOnly: skills.every(s => ["strike", "slash", "dash", "nova"].includes(s.type)),
        tactic: ["free", "variable"].includes(form.attribute!) ? ["data", "virus", "vaccine"][Math.floor(this.random() * 3)] : form.attribute!
      };
    });
    this.nextMeat = this.spawnDelay(meatSeconds);
    this.nextProtein = this.spawnDelay(proteinSeconds);
  }

  get elapsed() { return this.tick / this.tickRate; }

  get ring() {
    const { shrinkSeconds, suddenDeathSeconds } = this.config.settings.arena;
    const amount = clamp((this.elapsed - shrinkSeconds) / (suddenDeathSeconds - shrinkSeconds), 0, 1);
    return {
      left: arenaFloor.left + 280 * amount, right: arenaFloor.right - 280 * amount,
      top: arenaFloor.top + 111 * amount, bottom: arenaFloor.bottom - 111 * amount
    };
  }

  combatDp(fighter: ArenaFighter) {
    return fighter.dp + (fighter.proteinUntil > this.tick ? this.config.settings.arena.proteinDp : 0);
  }

  ticks(seconds: number) { return Math.max(1, Math.round(seconds * this.tickRate)); }

  spawnDelay([low, high]: readonly [number, number]) {
    return Math.max(1, Math.round((low + this.random() * (high - low)) * this.tickRate));
  }

  private spawn(kind: ArenaItem["kind"], ring: ArenaMatch["ring"]) {
    const insetX = kind === "protein" ? (ring.right - ring.left) * .2 : 12;
    const insetY = kind === "protein" ? (ring.bottom - ring.top) * .2 : 12;
    this.items.push({
      kind, x: ring.left + insetX + this.random() * (ring.right - ring.left - 2 * insetX),
      y: ring.top + insetY + this.random() * (ring.bottom - ring.top - 2 * insetY),
      expiresAt: this.tick + Math.max(1, Math.round(this.config.settings.arena.itemLifetimeSeconds * this.tickRate))
    });
  }

  inside(point: Position, ring: ArenaMatch["ring"]) {
    return point.x >= ring.left && point.x <= ring.right && point.y >= ring.top && point.y <= ring.bottom;
  }

  position(f: ArenaFighter, point: Position) {
    f.x = coordinate(clamp(point.x, arenaFloor.left, arenaFloor.right));
    f.y = coordinate(clamp(point.y, arenaFloor.top, arenaFloor.bottom));
  }

  // Only the physical arena edge blocks movement, not the shrinking zone.
  distanceToWall(f: Position, angle: number) {
    const dx = coordinate(Math.cos(angle)), dy = coordinate(Math.sin(angle));
    return Math.min(
      dx ? ((dx > 0 ? arenaFloor.right : arenaFloor.left) - f.x) / dx : Infinity,
      dy ? ((dy > 0 ? arenaFloor.bottom : arenaFloor.top) - f.y) / dy : Infinity);
  }

  advanceLaunch(f: ArenaFighter, grounded: ArenaFighter[]) {
    if (airborne(f, this.tick)) return;
    const push = f.push!;
    const cast = push.collision!;
    const length = push.speed / this.tickRate;
    const wall = this.distanceToWall(f, push.angle);
    const travel = Math.min(wall, length);
    const contact = firstContact(f, push.angle, travel, this.config.settings.movement.bodyRadius * 2,
      grounded, f.slot, cast.slot);
    this.position(f, along(f, push.angle, contact?.travel ?? travel));
    if (contact || wall <= length) {
      this.combat.collide(cast, f);
      if (contact) this.combat.collide(cast, contact.victim);
    } else if (this.tick >= push.until) f.push = undefined;
  }

  private separate(a: ArenaFighter, b: ArenaFighter, dx: number, dy: number, distance: number) {
    // Airborne fighters don't displace the enemies beneath them before touchdown.
    if (this.tick >= (a.cast?.diveStart ?? Infinity) || this.tick >= (b.cast?.diveStart ?? Infinity)) return;
    // A dash crosses other bodies, but its path still takes and deals hits.
    if ((a.cast?.skill.type === "dash" && (a.cast.backstep || this.tick >= a.cast.release))
      || (b.cast?.skill.type === "dash" && (b.cast.backstep || this.tick >= b.cast.release))) return;
    const clearance = this.config.settings.movement.bodyRadius * 1.45;
    if (distance >= clearance) return;
    const push = (clearance - distance) / 2;
    const x = (distance ? dx / distance : 1) * push;
    const y = (distance ? dy / distance : 0) * push;
    const fixedA = !!a.cast || a.frozenUntil > this.tick, fixedB = !!b.cast || b.frozenUntil > this.tick;
    if (!fixedA) this.position(a, { x: a.x - x * (fixedB ? 2 : 1), y: a.y - y * (fixedB ? 2 : 1) });
    if (!fixedB) this.position(b, { x: b.x + x * (fixedA ? 2 : 1), y: b.y + y * (fixedA ? 2 : 1) });
  }

  step() {
    this.combat.sounds.clear();
    if (this.winner) return;
    const alive = this.fighters.filter(fighter => fighter.data > 0);
    this.advance(alive);
    for (const f of alive) {
      if (f.data) continue;
      f.cast = undefined;
      this.combat.event("out", f.slot, f);
      this.combat.sounds.add("death");
    }
  }

  private advance(alive: ArenaFighter[]) {
    this.tick++;
    const { arena, food, movement } = this.config.settings;
    const ring = this.ring;
    const suddenDeath = this.elapsed >= arena.suddenDeathSeconds;
    if (suddenDeath) this.items.length = 0;
    else {
      if (this.tick >= this.nextMeat) { this.spawn("meat", ring); this.nextMeat += this.spawnDelay(arena.meatSeconds); }
      if (this.tick >= this.nextProtein) { this.spawn("protein", ring); this.nextProtein += this.spawnDelay(arena.proteinSeconds); }
    }
    // All fighters act, but targeting and collision use the same snapshot of grounded opponents.
    const grounded = alive.filter(f => !airborne(f, this.tick));
    for (const fighter of alive) act(this, fighter, grounded, ring);
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (item.expiresAt <= this.tick) { this.items.splice(i, 1); continue; }
      let closest: ArenaFighter | undefined;
      let distance = food.reach;
      for (const fighter of alive) {
        if (item.kind === "meat" && fighter.data === arena.dataCap) continue;
        const gap = gapBetween(fighter, item);
        if (gap < distance) { distance = gap; closest = fighter; }
      }
      if (!closest) continue;
      if (item.kind === "meat") {
        const amount = Math.min(arena.dataCap - closest.data, food.data);
        closest.data += amount;
        this.combat.event("gain", closest.slot, closest, { amount });
      }
      else closest.proteinUntil = this.tick + Math.max(1, Math.round(arena.proteinDurationSeconds * this.tickRate));
      this.items.splice(i, 1);
    }
    for (const [i, a] of alive.entries()) {
      for (let j = i + 1; j < alive.length; j++) {
        const b = alive[j];
        if (a.data <= 0 || b.data <= 0) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const distance = gapBetween(a, b);
        if (distance > movement.bodyRadius * 2) continue;
        this.separate(a, b, dx, dy, distance);
      }
    }
    this.combat.step(alive, grounded);
    const remaining = alive.filter(fighter => fighter.data > 0);
    if (remaining.length === 1) { this.winner = remaining[0]; return; }
    const zoneDamage = (fighter: ArenaFighter) => {
      const rate = arena.zoneDamagePerSecond * incomingDamageScale(fighter);
      return Math.floor(this.tick * rate / this.tickRate) - Math.floor((this.tick - 1) * rate / this.tickRate);
    };
    const exposed = (f: ArenaFighter) => !airborne(f, this.tick) && (suddenDeath || !this.inside(f, ring));
    const contenders = remaining.filter(fighter => !exposed(fighter) || fighter.data > zoneDamage(fighter));
    if (!contenders.length) {
      const strongest = remaining.sort((a, b) => b.data - a.data || this.combatDp(b) - this.combatDp(a));
      const best = strongest[0];
      const tied = strongest.filter(fighter => fighter.data === best.data && this.combatDp(fighter) === this.combatDp(best));
      this.winner = tied[Math.floor(this.random() * tied.length)];
    }
    for (const fighter of remaining) {
      if (fighter !== this.winner && exposed(fighter)) fighter.data = Math.max(0, fighter.data - zoneDamage(fighter));
    }
    if (contenders.length === 1) this.winner = contenders[0];
  }
}
