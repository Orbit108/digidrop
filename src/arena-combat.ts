import type { ArenaFighter, ArenaMatch } from "./arena.js";
import type { ArenaSkill } from "./arena-skills.js";
import type { SoundCue } from "./config.js";

export interface Position { x: number; y: number }
export interface Cast extends Position {
  skill: ArenaSkill; slot: number; angle: number; distance: number;
  start: number; release: number; end: number;
  struck: number[];
}
export interface Projectile extends Position {
  cast: Cast; angle: number; travel: number; length: number;
}
export interface CombatEvent extends Position {
  tick: number; kind: "damage" | "gain" | "out" | "impact" | "release" | "evade";
  slot: number; amount?: number; source?: number; cast?: Cast;
}
interface Hit { source: number; victim: ArenaFighter; amount: number; cast?: Cast }
// Resolve symmetric starts and subpixel ties identically across math libraries.
export const coordinate = (n: number) => Math.round(n * 1e6) / 1e6;
export const distance = (a: Position, b: Position) => coordinate(Math.hypot(b.x - a.x, b.y - a.y));
export const direction = (a: Position, b: Position) => Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 1e9) / 1e9;
export function along(origin: Position, angle: number, length: number): Position {
  return { x: coordinate(origin.x + Math.cos(angle) * length), y: coordinate(origin.y + Math.sin(angle) * length) };
}
export const destination = (c: Cast) => along(c, c.angle, c.distance);
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

// Both the warning and the released attack refer to a locked point/direction.
export function inArea(c: Cast, p: Position, body: number) {
  const { skill: s, angle } = c;
  if (s.type === "targetArea" || s.type === "chargedProjectile") return distance(destination(c), p) <= s.radius + body;
  const d = distance(c, p);
  if (s.type === "nova") return d <= s.radius + body;
  if (d > s.range + body) return false;
  const delta = direction(c, p) - angle;
  if (s.type === "slash" || s.type === "breath") {
    return Math.cos(delta) >= Math.cos(s.angle * Math.PI / 360 + Math.asin(Math.min(1, body / Math.max(1, d))));
  }
  return Math.cos(delta) >= 0 && Math.abs(Math.sin(delta) * d) <= s.radius + body;
}

export function damageMultiplier(m: ArenaMatch, a: ArenaFighter, b: ArenaFighter, roll: number) {
  const { arena: r, combat } = m.config.settings;
  const gap = clamp((m.combatDp(a) - m.combatDp(b)) / r.dpScale, -r.maxDpSwing, r.maxDpSwing);
  const at = a.form.attribute!, bt = b.form.attribute!;
  const free = (type: string) => type === "free" || type === "variable";
  const attribute = free(bt) ? r.freeDefense : free(at) ? r.freeAttack
    : combat.attributes[at].beats.includes(bt) ? r.advantage
    : combat.attributes[bt].beats.includes(at) ? r.disadvantage : 1;
  return (1 + gap) * attribute * (1 + (roll * 2 - 1) * r.damageVariance);
}

export class ArenaCombat {
  readonly shots: Projectile[] = [];
  readonly events: CombatEvent[] = [];
  readonly sounds = new Set<SoundCue>();
  private hits: Hit[] = [];

  constructor(private readonly match: ArenaMatch) {}

  event(kind: CombatEvent["kind"], slot: number, point: Position, extra: Partial<CombatEvent> = {}) {
    this.events.push({ tick: this.match.tick, kind, slot, x: point.x, y: point.y, ...extra });
  }

  start(f: ArenaFighter, target: ArenaFighter, skill: ArenaSkill) {
    const m = this.match;
    const angle = direction(f, target);
    const release = m.tick + m.ticks(skill.windup);
    const end = release + (skill.type === "dash" ? m.ticks(skill.range / skill.speed)
      : (skill.count - 1) * m.ticks(skill.interval));
    const c: Cast = { x: f.x, y: f.y, angle, slot: f.slot, skill, start: m.tick, release, end, struck: [],
      distance: Math.min(distance(f, target), skill.range) };
    f.cast = c;
    f.lastCast = c;
    f.cooldownUntil = release + m.ticks(skill.cooldown);
    f.recoverUntil = end + m.ticks(skill.recovery);
    f.facing = Math.cos(angle) < 0 ? -1 : 1;
    f.vx = f.vy = 0;
    if (skill.cue === "charge") this.sounds.add(skill.cue);
    const { arena, movement } = m.config.settings;
    for (const victim of m.fighters) {
      if (!victim.data || victim === f || victim.cast || victim.dodge || victim.dodgeReady > m.tick || victim.recoverUntil > m.tick
        || !inArea(c, victim, movement.bodyRadius) || m.random() >= arena.dodgeChance) continue;
      const delay = m.spawnDelay(arena.reactionSeconds);
      const arrival = release + (skill.speed ? m.ticks(c.distance / skill.speed) : 0);
      if (m.tick + delay >= arrival) continue;
      const radial = skill.type === "nova" || skill.type === "targetArea" || skill.type === "chargedProjectile";
      const origin = skill.type === "nova" ? c : destination(c);
      const side = Math.sin(direction(c, victim) - angle);
      const escape = radial ? direction(origin, victim) : angle + (side > 0 ? 1 : -1) * Math.PI / 2;
      victim.dodge = { start: m.tick + delay, end: m.tick + delay + m.ticks(arena.dodgeSeconds), angle: escape, threat: c };
      victim.dodgeReady = victim.dodge.start + m.ticks(arena.dodgeCooldown);
    }
  }

  private hit(c: Cast, victim: ArenaFighter, secondary = false) {
    const m = this.match, s = c.skill;
    const guard = victim.meleeOnly ? 1 - m.config.settings.arena.meleeGuard : 1;
    const multiplier = damageMultiplier(m, m.fighters[c.slot], victim, m.random()) * guard;
    const scale = secondary ? m.config.settings.arena.secondaryDamage : 1;
    const amount = Math.round(s.damage * s.power * multiplier * scale / (s.type === "breath" ? s.count : 1));
    if (amount > 0) this.hits.push({ source: c.slot, victim, amount, cast: c });
  }

  private area(c: Cast, alive: ArenaFighter[]) {
    const { type } = c.skill;
    const origin = type === "targetArea" || type === "chargedProjectile" ? destination(c) : c;
    const targets = alive.filter(v => v.slot !== c.slot && inArea(c, v, this.match.config.settings.movement.bodyRadius))
      .sort((a, b) => distance(origin, a) - distance(origin, b));
    targets.forEach((v, i) => {
      if (!i || type !== "strike") this.hit(c, v, i > 0);
    });
  }

  // Sweep the whole distance traveled this tick so fast shots cannot tunnel.
  private sweep(c: Cast, from: Position, angle: number, length: number, alive: ArenaFighter[], piercing: boolean) {
    const radius = c.skill.radius + this.match.config.settings.movement.bodyRadius;
    let first: ArenaFighter | undefined, nearest = Infinity;
    for (const v of alive) {
      if (v.slot === c.slot || c.struck.includes(v.slot)) continue;
      const projection = (v.x - from.x) * Math.cos(angle) + (v.y - from.y) * Math.sin(angle);
      const point = along(from, angle, clamp(projection, 0, length));
      if (distance(point, v) > radius) continue;
      if (piercing) {
        this.hit(c, v, c.struck.length > 0);
        c.struck.push(v.slot);
      } else if (projection < nearest) { nearest = projection; first = v; }
    }
    if (first) this.hit(c, first);
    return !!first;
  }

  private release(f: ArenaFighter, c: Cast, alive: ArenaFighter[]) {
    const m = this.match, s = c.skill;
    const age = m.tick - c.release;
    if (age < 0) return;
    if (!age) {
      this.event("release", f.slot, c, { cast: c });
      if (s.cue !== "charge") this.sounds.add(s.cue);
      if (s.lunge) m.position(f, along(c, c.angle, Math.min(s.lunge, Math.max(0, c.distance - m.config.settings.movement.bodyRadius))));
    }
    if (s.type === "dash") {
      const next = along(c, c.angle, Math.min(s.range, (age + 1) * s.speed / m.tickRate));
      const from = { x: f.x, y: f.y };
      m.position(f, next);
      this.sweep(c, from, direction(from, f), distance(from, f), alive, true);
    } else if (age % m.ticks(s.interval) === 0) {
      if (s.type === "projectile" || s.type === "chargedProjectile" || s.type === "volley") {
        const offset = s.count === 1 ? 0 : (age / m.ticks(s.interval) / (s.count - 1) - .5) * s.spread * Math.PI / 180;
        this.shots.push({ cast: c, x: c.x, y: c.y, angle: c.angle + offset, travel: 0,
          length: s.type === "chargedProjectile" ? c.distance : s.range });
      } else {
        this.area(c, alive);
        if (s.type === "targetArea") {
          this.event("impact", f.slot, destination(c), { cast: c });
          this.sounds.add("pulse");
        }
      }
    }
    if (m.tick >= c.end) f.cast = undefined;
  }

  private fly(alive: ArenaFighter[]) {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const shot = this.shots[i], c = shot.cast, s = c.skill;
      const length = Math.min(shot.length - shot.travel, s.speed / this.match.tickRate);
      const charged = s.type === "chargedProjectile";
      const hit = !charged && this.sweep(c, shot, shot.angle, length, alive, false);
      shot.travel += length;
      Object.assign(shot, along(c, shot.angle, shot.travel));
      if (!hit && shot.travel < shot.length) continue;
      if (charged) {
        this.area(c, alive);
        this.event("impact", c.slot, shot, { cast: c });
        this.sounds.add("pulse");
      }
      this.shots.splice(i, 1);
    }
  }

  private applyHits(alive: ArenaFighter[]) {
    const m = this.match, r = m.config.settings.arena;
    const gains = m.fighters.map(() => 0);
    // Gather every attack before applying damage. Simultaneous strikes can trade.
    for (const { victim: v, amount, source, cast } of this.hits) {
      const loss = Math.min(v.data, amount);
      if (!loss) continue;
      v.data -= loss;
      const status = cast?.skill.status;
      const gain = Math.floor(loss * (status === "drain" ? r.drainRatio : r.lootRatio));
      gains[source] += gain;
      this.event("damage", v.slot, v, { amount: loss, source, cast });
      if (!cast) continue;
      v.hitTick = m.tick;
      this.sounds.add(loss >= r.heavyDamage ? "pulse" : "battle");
      if (status === "slow") v.slowUntil = m.tick + m.ticks(r.slowSeconds);
      if (status === "burn") {
        const burn = v.burn;
        const damage = Math.ceil(loss * r.burnRatio / r.burnSeconds);
        v.burn = { source, end: m.tick + m.ticks(r.burnSeconds), next: burn?.next ?? m.tick + m.tickRate,
          damage: Math.max(burn?.damage ?? 0, damage) };
      }
      if (status === "push" || amount >= r.heavyDamage) {
        const origin = ["chargedProjectile", "targetArea"].includes(cast.skill.type) ? destination(cast) : cast;
        v.push = { angle: direction(origin, v), speed: r.pushSpeed * (status === "push" ? r.windForce : 1),
          until: m.tick + m.ticks(r.pushSeconds) };
      }
    }
    if (alive.every(f => !f.data)) {
      const best = Math.max(...alive.map(f => m.combatDp(f)));
      const tied = alive.filter(f => m.combatDp(f) === best);
      tied[Math.floor(m.random() * tied.length)].data = 1;
      this.hits.length = 0;
      return;
    }
    for (const f of alive) {
      if (!f.data || !gains[f.slot]) continue;
      const gain = Math.min(r.dataCap - f.data, gains[f.slot]);
      f.data += gain;
      if (gain) this.event("gain", f.slot, f, { amount: gain });
    }
    this.hits.length = 0;
  }

  step(alive: ArenaFighter[]) {
    const m = this.match;
    for (const f of alive) {
      const burn = f.burn;
      if (burn && m.tick >= burn.next) {
        this.hits.push({ victim: f, source: burn.source, amount: burn.damage });
        burn.next += m.tickRate;
      }
      if (burn && m.tick >= burn.end) f.burn = undefined;
      if (f.cast) this.release(f, f.cast, alive);
    }
    this.fly(alive);
    if (this.hits.length) this.applyHits(alive);
    while (this.events.length && this.events[0].tick < m.tick - m.tickRate * 2) this.events.shift();
  }
}
