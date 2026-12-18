import type { ArenaFighter, ArenaMatch } from "./arena.js";
import type { ArenaSkill } from "./arena-skills.js";
import type { SoundCue } from "./config.js";

export interface Position { x: number; y: number }
export interface Cast extends Position {
  skill: ArenaSkill; slot: number; angle: number; distance: number;
  start: number; release: number; end: number;
  struck: number[];
  cancelled?: boolean;
  dashReach?: number;
  backstep?: number;
}
export interface Projectile extends Position {
  cast: Cast; angle: number; travel: number; length: number;
}
export interface CombatEvent extends Position {
  tick: number; kind: "damage" | "gain" | "out" | "impact" | "release" | "evade" | "interrupt" | "stun" | "refund" | "chargeLoss";
  slot: number; amount?: number; source?: number; cast?: Cast; collision?: boolean;
}
interface Hit { source: number; victim: ArenaFighter; amount: number; cast?: Cast; collision?: boolean }
// Resolve symmetric starts and subpixel ties identically across math libraries.
export const coordinate = (n: number) => Math.round(n * 1e6) / 1e6;
export const distance = (a: Position, b: Position) => coordinate(Math.hypot(b.x - a.x, b.y - a.y));
export const direction = (a: Position, b: Position) => Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 1e9) / 1e9;
export function along(origin: Position, angle: number, length: number): Position {
  return { x: coordinate(origin.x + Math.cos(angle) * length), y: coordinate(origin.y + Math.sin(angle) * length) };
}
export const destination = (c: Cast) => along(c, c.angle, c.distance);
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

// Entry point of the first body touched by a moving circle, even between ticks.
export function firstContact(from: Position, angle: number, length: number, radius: number,
  alive: ArenaFighter[], self: number, ignore?: number) {
  let first: { victim: ArenaFighter; travel: number } | undefined;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  for (const victim of alive) {
    if (victim.slot === self || victim.slot === ignore) continue;
    const x = victim.x - from.x, y = victim.y - from.y;
    const projection = x * dx + y * dy;
    const square = coordinate(radius ** 2 - (x * dy - y * dx) ** 2);
    if (projection < 0 || square < 0) continue;
    const travel = Math.max(0, coordinate(projection - Math.sqrt(square)));
    if (travel <= length && (!first || travel < first.travel)) first = { victim, travel };
  }
  return first;
}

export function skillProgress(f: ArenaFighter, time: number, tickRate: number) {
  const c = f.lastCast;
  if (time >= f.cooldownUntil) return 1;
  const reset = f.chargeReset;
  if (reset) {
    if (f.cooldownUntil <= reset.tick) return 1;
    return reset.fraction + (1 - reset.fraction) * Math.max(0, time - reset.tick) / (f.cooldownUntil - reset.tick);
  }
  if (!c) return Math.max(0, time / f.cooldownUntil);
  const duration = Math.max(1, Math.round(c.skill.cooldown * tickRate));
  return Math.max(0, (time - c.start) / (c.release + duration - c.start));
}

// Both the warning and the released attack refer to a locked point/direction.
export function inArea(c: Cast, p: Position, body: number) {
  const { skill: s, angle } = c;
  if (s.type === "targetArea" || s.type === "chargedProjectile") return distance(destination(c), p) <= s.radius + body;
  const d = distance(c, p);
  if (s.type === "nova") return d <= s.radius + body;
  if (c.backstep) {
    const x = p.x - c.x, y = p.y - c.y;
    const forward = x * Math.cos(angle) + y * Math.sin(angle);
    return forward >= -c.backstep && forward <= (c.dashReach ?? s.range) + body
      && Math.abs(y * Math.cos(angle) - x * Math.sin(angle)) <= s.radius + body;
  }
  if (d > (c.dashReach ?? s.range) + body) return false;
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
    const backstep = skill.backstep ? Math.min(skill.backstep, m.distanceToWall(f, angle + Math.PI)) : 0;
    const end = release + (skill.type === "dash" ? m.ticks((skill.range + backstep) / skill.speed)
      : (skill.count - 1) * m.ticks(skill.interval));
    const c: Cast = { x: f.x, y: f.y, angle, slot: f.slot, skill, start: m.tick, release, end, struck: [],
      distance: Math.min(distance(f, target), skill.range) };
    if (skill.pierceBodies) c.dashReach = c.distance + skill.pierceBodies * 2 * m.config.settings.movement.bodyRadius;
    if (backstep) c.backstep = backstep;
    f.cast = c;
    f.lastCast = c;
    f.chargeReset = undefined;
    f.cooldownUntil = release + m.ticks(skill.cooldown);
    f.recoverUntil = end + m.ticks(skill.recovery);
    f.facing = Math.cos(angle) < 0 ? -1 : 1;
    f.vx = f.vy = 0;
    if (skill.cue === "charge") this.sounds.add(skill.cue);
    const { arena, movement } = m.config.settings;
    for (const victim of m.fighters) {
      if (!victim.data || victim === f || victim.cast || victim.dodge || victim.dodgeReady > m.tick || victim.recoverUntil > m.tick
        || victim.stunUntil > m.tick || victim.push?.collision
        || !inArea(c, victim, movement.bodyRadius) || m.random() >= arena.dodgeChance) continue;
      const delay = m.spawnDelay(arena.reactionSeconds);
      const arrival = release + (skill.speed ? m.ticks((c.distance + backstep) / skill.speed) : 0);
      if (m.tick + delay >= arrival) continue;
      const radial = skill.type === "nova" || skill.type === "targetArea" || skill.type === "chargedProjectile";
      const origin = skill.type === "nova" ? c : destination(c);
      const side = Math.sin(direction(c, victim) - angle);
      const escape = radial ? direction(origin, victim) : angle + (side > 0 ? 1 : -1) * Math.PI / 2;
      victim.dodge = { start: m.tick + delay, end: m.tick + delay + m.ticks(arena.dodgeSeconds), angle: escape, threat: c };
      victim.dodgeReady = victim.dodge.start + m.ticks(arena.dodgeCooldown);
    }
  }

  private hit(c: Cast, victim: ArenaFighter, kind: "direct" | "secondary" | "collision" = "direct") {
    const m = this.match, s = c.skill;
    const guard = victim.meleeOnly ? 1 - m.config.settings.arena.meleeGuard : 1;
    const multiplier = damageMultiplier(m, m.fighters[c.slot], victim, m.random()) * guard;
    const scale = kind === "collision" ? s.launch!.impactRatio : kind === "secondary" ? m.config.settings.arena.secondaryDamage : 1;
    const amount = Math.round(s.damage * s.power * multiplier * scale / (s.type === "breath" ? s.count : 1));
    if (amount > 0) this.hits.push({ source: c.slot, victim, amount, cast: c, collision: kind === "collision" });
  }

  private area(c: Cast, alive: ArenaFighter[]) {
    const { type } = c.skill;
    const origin = type === "targetArea" || type === "chargedProjectile" ? destination(c) : c;
    const targets = alive.filter(v => v.slot !== c.slot && inArea(c, v, this.match.config.settings.movement.bodyRadius))
      .sort((a, b) => distance(origin, a) - distance(origin, b));
    targets.forEach((v, i) => {
      if (!i || type !== "strike") this.hit(c, v, i ? "secondary" : "direct");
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
        this.hit(c, v, c.struck.length ? "secondary" : "direct");
        c.struck.push(v.slot);
      } else if (projection < nearest) { nearest = projection; first = v; }
    }
    if (first) this.hit(c, first);
    return !!first;
  }

  private dash(f: ArenaFighter, c: Cast, alive: ArenaFighter[], age: number) {
    const m = this.match, s = c.skill;
    const limit = c.struck.length ? c.dashReach ?? s.range : s.range;
    // Travel from the landing point, but measure maximum reach from the original cast.
    const next = along(c, c.angle, Math.min(limit, (age + 1) * s.speed / m.tickRate - (c.backstep ?? 0)));
    const from = { x: f.x, y: f.y };
    m.position(f, next);
    const heading = direction(from, f), length = distance(from, f);
    if (s.launch || (s.pierceBodies && !c.struck.length)) {
      const contact = firstContact(from, heading, length,
        s.radius + m.config.settings.movement.bodyRadius, alive, f.slot);
      if (!contact) return;
      const v = contact.victim;
      this.hit(c, v);
      c.struck.push(v.slot);
      if (s.launch) {
        m.position(f, along(from, heading, contact.travel));
        c.end = m.tick;
      } else if (s.pierceBodies) {
        // Anchor once at the first hit. Later bodies along the path do not extend the kick.
        const center = (v.x - c.x) * Math.cos(c.angle) + (v.y - c.y) * Math.sin(c.angle);
        c.dashReach = coordinate(center + s.pierceBodies * 2 * m.config.settings.movement.bodyRadius);
        c.end = c.release + Math.ceil((c.dashReach + (c.backstep ?? 0)) * m.tickRate / s.speed) - 1;
      }
      f.recoverUntil = c.end + m.ticks(s.recovery);
    }
    if (!s.launch) this.sweep(c, from, heading, length, alive, true);
  }

  private release(f: ArenaFighter, c: Cast, alive: ArenaFighter[]) {
    const m = this.match, s = c.skill;
    const age = m.tick - c.release;
    if (age < 0) {
      if (c.backstep) {
        const p = (m.tick - c.start) / Math.max(1, c.release - c.start - 1);
        m.position(f, along(c, c.angle, -c.backstep * p));
      }
      return;
    }
    if (!age) {
      this.event("release", f.slot, c, { cast: c });
      if (s.cue !== "charge") this.sounds.add(s.cue);
      if (s.lunge) m.position(f, along(c, c.angle, Math.min(s.lunge, Math.max(0, c.distance - m.config.settings.movement.bodyRadius))));
    }
    if (s.type === "dash") {
      this.dash(f, c, alive, age);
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

  private setCharge(f: ArenaFighter, fraction: number, fullTicks: number) {
    const m = this.match;
    f.chargeReset = { tick: m.tick, fraction, fullTicks };
    f.cooldownUntil = m.tick + Math.round(fullTicks * (1 - fraction));
  }

  private drainCharge(f: ArenaFighter, ratio: number) {
    const m = this.match;
    const before = skillProgress(f, m.tick, m.tickRate);
    const loss = Math.min(before, ratio);
    if (!loss) return;
    // Maintain the current refill rate, including the opening delay before the first cast.
    const fullTicks = before === 1 ? m.ticks((f.lastCast?.skill ?? f.skills[0]).cooldown)
      : f.chargeReset?.fullTicks ?? (f.cooldownUntil - (f.lastCast?.start ?? 0));
    this.setCharge(f, before - loss, fullTicks);
    this.event("chargeLoss", f.slot, f, { amount: Math.max(1, Math.round(loss * 100)) });
  }

  private cancel(f: ArenaFighter) {
    if (!f.cast) return;
    f.cast.cancelled = true;
    this.setCharge(f, 1 - this.match.config.settings.arena.interruptedCostRatio, this.match.ticks(f.cast.skill.cooldown));
    f.recoverUntil = this.match.tick + this.match.ticks(f.cast.skill.recovery);
    f.cast = undefined;
  }

  collide(cast: Cast, f: ArenaFighter) {
    const launch = cast.skill.launch!;
    this.cancel(f);
    f.push = f.dodge = undefined;
    f.vx = f.vy = 0;
    f.stunUntil = this.match.tick + this.match.ticks(launch.stunSeconds);
    this.hit(cast, f, "collision");
    this.event("stun", f.slot, f);
    this.sounds.add("pulse");
  }

  private applyHits(alive: ArenaFighter[]) {
    const m = this.match, r = m.config.settings.arena;
    const gains = m.fighters.map(() => 0);
    // Gather every attack before applying damage. Simultaneous strikes can trade.
    for (const { victim: v, amount, source, cast, collision } of this.hits) {
      const loss = Math.min(v.data, amount);
      if (!loss) continue;
      v.data -= loss;
      const status = cast?.skill.status;
      const gain = Math.floor(loss * (status === "drain" ? r.drainRatio : r.lootRatio));
      gains[source] += gain;
      this.event("damage", v.slot, v, { amount: loss, source, cast, collision });
      if (!cast) continue;
      v.hitTick = m.tick;
      // Impact damage still grants loot, but must never launch either fighter again.
      if (collision) continue;
      const refund = cast.skill.refundOnHit;
      if (refund && !m.fighters[source].chargeReset) {
        const attacker = m.fighters[source];
        this.setCharge(attacker, refund, m.ticks(cast.skill.cooldown));
        this.event("refund", source, attacker, { amount: Math.round(refund * 100) });
      }
      this.sounds.add(loss >= r.heavyDamage ? "pulse" : "battle");
      if (status === "slow") v.slowUntil = m.tick + m.ticks(r.slowSeconds);
      if (status === "burn") {
        const burn = v.burn;
        const damage = Math.ceil(loss * r.burnRatio / r.burnSeconds);
        v.burn = { source, end: m.tick + m.ticks(r.burnSeconds), next: burn?.next ?? m.tick + m.tickRate,
          damage: Math.max(burn?.damage ?? 0, damage) };
      }
      if (cast.skill.interrupt && v.cast) {
        this.cancel(v);
        this.event("interrupt", v.slot, v);
      } else if (!v.cast && cast.skill.idleChargeDrain) {
        this.drainCharge(v, cast.skill.idleChargeDrain);
      }
      const launch = cast.skill.launch;
      if (launch) {
        // A moving dash cannot keep writing its old position during a launch.
        if (v.cast?.skill.type === "dash") this.cancel(v);
        v.dodge = undefined;
        const ticks = m.ticks(launch.seconds);
        v.push = { angle: cast.angle, speed: launch.distance * m.tickRate / ticks, until: m.tick + ticks,
          collision: cast };
      } else if (!v.push?.collision && (status === "push" || amount >= r.heavyDamage)) {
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
