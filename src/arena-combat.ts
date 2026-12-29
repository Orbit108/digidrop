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
  diveStart?: number;
  backstep?: number;
  impact?: Position;
  guard?: { start: number; until: number; damageReduction: number };
  charge?: { minimum: number; maximum: number; filled: number; radius: number; orb: number; damage: number };
}
export interface Projectile extends Position {
  cast: Cast; angle: number; travel: number; length: number;
  missile?: { readonly aim: Readonly<Position>; curve?: MissileCurve };
}
interface MissileCurve {
  first: Position; second: Position;
  trail: Position[]; previousAngle: number;
}
export interface CombatEvent extends Position {
  tick: number; kind: "damage" | "gain" | "cost" | "out" | "impact" | "release" | "evade" | "interrupt" | "stun" | "refund" | "chargeLoss" | "pulse";
  slot: number; amount?: number; source?: number; cast?: Cast; collision?: boolean; frozenBonus?: number;
}
interface Hit { source: number; victim: ArenaFighter; amount: number; cast?: Cast; collision?: boolean; frozenBonus?: number }
// Resolve symmetric starts and subpixel ties identically across math libraries.
export const coordinate = (n: number) => Math.round(n * 1e6) / 1e6;
export const distance = (a: Position, b: Position) => coordinate(Math.hypot(b.x - a.x, b.y - a.y));
export const direction = (a: Position, b: Position) => Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 1e9) / 1e9;
export function along(origin: Position, angle: number, length: number): Position {
  return { x: coordinate(origin.x + Math.cos(angle) * length), y: coordinate(origin.y + Math.sin(angle) * length) };
}
export const destination = (c: Cast) => along(c, c.angle, c.distance);
export function shieldState(f: ArenaFighter) {
  const passive = f.form.arenaPassive;
  if (!passive) return;
  const threshold = f.initialData * passive.threshold;
  return { guard: f.data >= threshold, haste: f.data <= threshold };
}

export function skillGuard(f: ArenaFighter, tick: number) {
  const active = f.cast?.guard;
  const guard = active && tick >= active.start ? active : f.lingeringGuard;
  return guard && tick < guard.until ? guard : undefined;
}

export function incomingDamageScale(f: ArenaFighter, tick: number) {
  const passive = shieldState(f)?.guard ? 1 - f.form.arenaPassive!.damageReduction : 1;
  return passive * (1 - (skillGuard(f, tick)?.damageReduction ?? 0));
}

function chargeSpeed(f: ArenaFighter) {
  return shieldState(f)?.haste ? f.form.arenaPassive!.chargeSpeed : 1;
}

export function airborne(f: ArenaFighter, tick: number) {
  const c = f.cast;
  return c?.diveStart !== undefined && tick >= c.diveStart && tick < c.release;
}
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

function lerpPoint(a: Position, b: Position, t: number): Position {
  return { x: coordinate(a.x + (b.x - a.x) * t), y: coordinate(a.y + (b.y - a.y) * t) };
}

function missileCurve(port: Position, angle: number, aim: Position): MissileCurve {
  const d = distance(port, aim), delta = direction(port, aim) - angle;
  const reverse = Math.max(0, -Math.cos(delta)), side = Math.sin(delta);
  const reach = Math.min(clamp(44 + d * .32, 64, 88), d * (.42 + .45 * Math.abs(side)) + 56 * reverse);
  const first = along(port, angle, reach);
  const arch = along(lerpPoint(port, aim, .48), angle, reach * .82);
  // Leave room for a U-turn even when the target is directly behind the launch port.
  const bend = Math.sqrt(reverse) * reach * 1.35;
  const second = along(arch, angle + (side < 0 ? -1 : 1) * Math.PI / 2, bend);
  return { first, second, trail: [], previousAngle: angle };
}

function advanceCurve(shot: Projectile, curve: MissileCurve, aim: Position, step: number) {
  const { first, second, trail } = curve;
  // Estimate arc length once from the chord and control polygon. Give close turns at least 0.4 s.
  if (!shot.travel) {
    const polygon = distance(shot, first) + distance(first, second) + distance(second, aim);
    shot.length = Math.max(shot.cast.skill.speed * .4, (distance(shot, aim) + polygon) / 2);
  }
  const remaining = shot.length - shot.travel;
  if (remaining <= step) return true;
  // Split the cubic at this tick and keep the remaining segment.
  const t = step / remaining;
  const a = lerpPoint(shot, first, t), b = lerpPoint(first, second, t);
  curve.second = lerpPoint(second, aim, t);
  curve.first = lerpPoint(b, curve.second, t);
  const next = lerpPoint(lerpPoint(a, b, t), curve.first, t);
  trail.push({ x: shot.x, y: shot.y });
  if (trail.length > 6) trail.shift();
  curve.previousAngle = shot.angle;
  shot.angle = direction(next, curve.first);
  shot.travel += step;
  Object.assign(shot, next);
  return false;
}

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

function sharedTicks(skill: ArenaSkill, tickRate: number) {
  return skill.cooldown === 0 ? 0 : Math.max(1, Math.round(skill.cooldown * tickRate));
}

export function independentRemaining(f: ArenaFighter, skill: ArenaSkill, time: number) {
  return Math.max(0, (f.skillCooldowns?.get(skill) ?? 0) - Math.max(time, f.stunUntil));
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
  const duration = sharedTicks(c.skill, tickRate);
  return Math.max(0, (time - c.start) / (c.release + duration - c.start));
}

// For missiles this is the acquisition area. Each explosion has its own center.
export function inArea(c: Cast, p: Position, body: number) {
  const { skill: s, angle } = c;
  if (s.contactRadius) {
    const projection = (p.x - c.x) * Math.cos(angle) + (p.y - c.y) * Math.sin(angle);
    if (distance(along(c, angle, clamp(projection, 0, c.distance)), p) <= s.contactRadius + body) return true;
  }
  if (s.solarStorm) return distance(c, p) <= s.radius;
  if (s.type === "targetArea" || s.type === "chargedProjectile") return distance(destination(c), p) <= (c.charge?.radius ?? s.radius) + body;
  const d = distance(c, p);
  if (s.missiles) return d <= s.range;
  if (s.type === "nova") return d <= s.radius + body;
  if (s.delayedBlast) {
    // Check the end corners of the forward rectangle against the target's body.
    const x = p.x - c.x, y = p.y - c.y;
    const forward = coordinate(x * Math.cos(angle) + y * Math.sin(angle));
    const side = Math.abs(coordinate(y * Math.cos(angle) - x * Math.sin(angle)));
    return forward >= 0 && Math.hypot(Math.max(0, forward - s.range), Math.max(0, side - s.radius)) <= body;
  }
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
  readonly blasts: { cast: Cast; target: ArenaFighter; tick: number }[] = [];
  readonly events: CombatEvent[] = [];
  readonly sounds = new Set<SoundCue>();
  private hits: Hit[] = [];

  constructor(private readonly match: ArenaMatch) {}

  event(kind: CombatEvent["kind"], slot: number, point: Position, extra: Partial<CombatEvent> = {}) {
    this.events.push({ tick: this.match.tick, kind, slot, x: point.x, y: point.y, ...extra });
  }

  skillInFlight(f: ArenaFighter) {
    return !!f.cast || this.shots.some(shot => shot.cast.slot === f.slot)
      || this.blasts.some(blast => blast.cast.slot === f.slot)
      || this.match.fighters.some(v => v.data > 0 && v.push?.collision?.slot === f.slot);
  }

  onIndependentCooldown(f: ArenaFighter, skill: ArenaSkill) {
    return independentRemaining(f, skill, this.match.tick) > 0;
  }

  start(f: ArenaFighter, target: ArenaFighter, skill: ArenaSkill) {
    if (f.cast || !f.data || this.onIndependentCooldown(f, skill)) return;
    const m = this.match;
    const angle = direction(f, target);
    const { arena, movement } = m.config.settings;
    const variable = skill.variableCharge;
    // Release is an upper bound until the fighter commits to firing.
    const maximum = m.ticks(variable?.maxSeconds ?? skill.windup);
    const charged = m.tick + (variable ? Math.ceil(maximum / chargeSpeed(f)) : maximum);
    const release = charged + (skill.dive ? (skill.dive.pulses + 1) * m.ticks(skill.dive.interval) : 0);
    const backstep = skill.backstep ? Math.min(skill.backstep, m.distanceToWall(f, angle + Math.PI)) : 0;
    const end = release + (skill.channel ? m.ticks(skill.channel.seconds)
      : skill.type === "dash" ? m.ticks((skill.range + backstep) / skill.speed)
      : skill.interval ? (skill.count - 1) * m.ticks(skill.interval) : 0);
    const c: Cast = { x: f.x, y: f.y, angle, slot: f.slot, skill, start: m.tick, release, end, struck: [],
      distance: Math.min(distance(f, target), skill.range) };
    if (variable) {
      c.charge = { minimum: m.ticks(skill.windup), maximum, filled: 0, radius: skill.radius, orb: 6, damage: skill.damage };
    }
    const guard = skill.solarStorm ?? skill.channel;
    if (guard) {
      const start = skill.solarStorm ? c.start : c.release;
      c.guard = { start, until: start + m.ticks(guard.guardSeconds), damageReduction: guard.damageReduction };
    }
    if (skill.dive) c.diveStart = charged;
    if (skill.pierceBodies) c.dashReach = c.distance + skill.pierceBodies * 2 * m.config.settings.movement.bodyRadius;
    if (backstep) c.backstep = backstep;
    f.cast = c;
    f.lastCast = c;
    f.chargeReset = undefined;
    f.cooldownUntil = release + sharedTicks(skill, m.tickRate);
    f.recoverUntil = end + m.ticks(skill.recovery);
    f.facing = Math.cos(angle) < 0 ? -1 : 1;
    f.vx = f.vy = 0;
    if (skill.solarStorm) {
      const cost = Math.min(f.data - 1, Math.round(f.data * skill.solarStorm.costRatio));
      f.data -= cost;
      if (cost) this.event("cost", f.slot, f, { amount: cost, cast: c });
      this.sounds.add("charge");
    }
    if (skill.cue === "charge") this.sounds.add(skill.cue);
    for (const victim of m.fighters) {
      if (!victim.data || !m.hostile(f.slot, victim) || victim.cast || victim.dodge || victim.dodgeReady > m.tick || victim.recoverUntil > m.tick
        || victim.stunUntil > m.tick || victim.frozenUntil > m.tick || victim.push?.collision
        || !inArea(c, victim, movement.bodyRadius)) continue;
      const boost = victim.dodgeBoost;
      const chance = boost && m.tick < boost.until ? boost.chance : arena.dodgeChance;
      if (m.random() >= chance) continue;
      const delay = m.spawnDelay(arena.reactionSeconds);
      const arrival = release + (skill.speed && !skill.missiles ? m.ticks((c.distance + backstep) / skill.speed) : 0);
      if (m.tick + delay >= arrival) continue;
      const origin = skill.type === "nova" || skill.missiles ? c
        : skill.type === "targetArea" || skill.type === "chargedProjectile" ? destination(c) : undefined;
      const side = Math.sin(direction(c, victim) - angle);
      const escape = origin ? direction(origin, victim) : angle + (side > 0 ? 1 : -1) * Math.PI / 2;
      victim.dodge = { start: m.tick + delay, end: m.tick + delay + m.ticks(arena.dodgeSeconds), angle: escape, threat: c };
      const cooldown = boost && victim.dodge.start < boost.until ? boost.cooldownTicks : m.ticks(arena.dodgeCooldown);
      victim.dodgeReady = victim.dodge.start + cooldown;
    }
  }

  pullEnemies(grounded: ArenaFighter[]) {
    const m = this.match;
    const stop = 2 * m.config.settings.movement.bodyRadius;
    for (const f of grounded) {
      const c = f.cast;
      if (!c?.skill.solarStorm || m.tick <= c.start || m.tick > c.release) continue;
      const step = c.skill.solarStorm.pullSpeed / m.tickRate;
      for (const v of grounded) {
        if (!m.hostile(f.slot, v) || v.frozenUntil > m.tick || v.push?.collision) continue;
        const d = distance(v, f);
        if (d > c.skill.radius || d <= stop) continue;
        m.position(v, along(v, direction(v, f), Math.min(step, d - stop)));
      }
    }
  }

  private hit(c: Cast, victim: ArenaFighter, kind: "direct" | "secondary" | "collision" | "blast" = "direct") {
    const m = this.match, s = c.skill;
    const guard = victim.meleeOnly ? 1 - m.config.settings.arena.meleeGuard : 1;
    const multiplier = damageMultiplier(m, m.fighters[c.slot], victim, m.random()) * guard * (m.fighters[c.slot].damageScale ?? 1);
    const scale = kind === "collision" ? s.launch!.impactRatio : kind === "blast" ? s.delayedBlast!.damageRatio
      : kind === "secondary" ? m.config.settings.arena.secondaryDamage : 1;
    const pulseRatio = s.dive && m.tick < c.release ? s.dive.damageRatio : 1;
    let damage = c.charge?.damage ?? s.damage;
    if (s.solarStorm) {
      const d = distance(c, victim), storm = s.solarStorm;
      if (d > storm.innerRadius) damage = d <= storm.middleRadius ? storm.middleDamage : storm.outerDamage;
    }
    const pulses = s.channel?.pulses ?? (s.type === "breath" ? s.count : 1);
    const base = Math.round(damage * s.power * multiplier * scale * pulseRatio / pulses);
    const frozenBonus = victim.frozenUntil > m.tick ? s.frozenDamageMultiplier : undefined;
    const amount = frozenBonus ? Math.round(base * frozenBonus) : base;
    if (amount <= 0) return;
    this.hits.push({ source: c.slot, victim, amount, cast: c, collision: kind === "collision", frozenBonus });
    if (kind === "direct" && s.delayedBlast) {
      this.blasts.push({ cast: c, target: victim, tick: m.tick + m.ticks(s.delayedBlast.seconds) });
    }
  }

  private detonate(alive: ArenaFighter[]) {
    const m = this.match;
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const { cast, target, tick } = this.blasts[i];
      if (m.tick < tick) continue;
      this.blasts.splice(i, 1);
      // An eliminated target stays at its last position until the blast goes off.
      const reach = cast.skill.delayedBlast!.radius + m.config.settings.movement.bodyRadius;
      for (const v of alive) {
        if (m.hostile(cast.slot, v) && distance(target, v) <= reach) this.hit(cast, v, "blast");
      }
      this.event("impact", cast.slot, target, { cast });
      this.sounds.add("pulse");
    }
  }

  private area(c: Cast, alive: ArenaFighter[], explosion?: Position) {
    const { type } = c.skill;
    const body = this.match.config.settings.movement.bodyRadius;
    const origin = explosion ?? (type === "targetArea" || type === "chargedProjectile" ? destination(c) : c);
    const targets = alive.filter(v => this.match.hostile(c.slot, v) && (explosion
      ? distance(explosion, v) <= c.skill.radius + body : inArea(c, v, body)))
      .sort((a, b) => distance(origin, a) - distance(origin, b));
    targets.forEach((v, i) => {
      if (!i || c.skill.delayedBlast || c.skill.solarStorm) this.hit(c, v);
      else if (type !== "strike") this.hit(c, v, "secondary");
    });
  }

  // Sweep the whole distance traveled this tick so fast shots cannot tunnel.
  private sweep(c: Cast, from: Position, angle: number, length: number, alive: ArenaFighter[], piercing: boolean) {
    const radius = c.skill.radius + this.match.config.settings.movement.bodyRadius;
    let first: ArenaFighter | undefined, nearest = Infinity;
    for (const v of alive) {
      if (!this.match.hostile(c.slot, v) || c.struck.includes(v.slot)) continue;
      if (c.skill.forwardOnly && (v.x - c.x) * Math.cos(c.angle) + (v.y - c.y) * Math.sin(c.angle) < 0) continue;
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
        s.radius + m.config.settings.movement.bodyRadius, m.opponents(f.slot, alive), f.slot);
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

  private shouldFire(f: ArenaFighter, c: Cast, grounded: ArenaFighter[]) {
    const m = this.match, body = m.config.settings.movement.bodyRadius;
    const imminent = m.ticks(.5);
    if (m.tick - f.hitTick <= m.tickRate) return true;
    // Reassess danger at the caster separately from coverage at the locked impact point.
    const center = destination(c);
    let nearby = 0, covered = 0, expandable = false;
    const maxRadius = c.skill.variableCharge!.maxRadius;
    for (const enemy of grounded) {
      if (!m.hostile(f.slot, enemy)) continue;
      const gap = distance(f, enemy);
      if (gap <= 150) nearby++;
      if (gap <= m.config.settings.arena.orbitDistance || nearby >= 2) return true;
      const attack = enemy.cast;
      if (attack && attack.release <= m.tick + imminent && inArea(attack, f, body)) return true;
      const d = distance(center, enemy);
      if (d <= c.charge!.radius + body) covered++;
      else if (d <= maxRadius + body) expandable = true;
    }
    // Take a multi-hit now unless waiting can bring another enemy into the blast.
    if (covered >= 2 && !expandable) return true;
    for (const shot of this.shots) {
      if (!m.hostile(shot.cast.slot, f)) continue;
      const s = shot.cast.skill, reach = s.radius + body;
      const travel = Math.min(shot.length - shot.travel, s.speed * imminent / m.tickRate);
      if (shot.missile) {
        if (shot.length - shot.travel <= travel && distance(shot.missile.aim, f) <= reach) return true;
      } else if (s.type === "chargedProjectile") {
        if (shot.length - shot.travel <= travel && inArea(shot.cast, f, body)) return true;
      } else if (firstContact(shot, shot.angle, travel, reach, m.opponents(shot.cast.slot, grounded), shot.cast.slot)?.victim === f) return true;
    }
    return this.blasts.some(b => m.hostile(b.cast.slot, f) && b.tick <= m.tick + imminent
      && distance(b.target, f) <= b.cast.skill.delayedBlast!.radius + body);
  }

  private advanceCharge(f: ArenaFighter, c: Cast, grounded: ArenaFighter[]) {
    const m = this.match, charge = c.charge!, spec = c.skill.variableCharge!;
    const speed = chargeSpeed(f);
    charge.filled = Math.min(charge.maximum, charge.filled + speed);
    const level = Math.max(0, (charge.filled - charge.minimum) / (charge.maximum - charge.minimum));
    charge.radius = c.skill.radius + (spec.maxRadius - c.skill.radius) * level;
    charge.damage = c.skill.damage * (1 + (spec.maxDamageMultiplier - 1) * level);
    charge.orb = charge.filled < charge.minimum ? 6 + (spec.minOrb - 6) * charge.filled / charge.minimum
      : spec.minOrb + (spec.maxOrb - spec.minOrb) * level;
    const fire = charge.filled === charge.maximum || (charge.filled >= charge.minimum && this.shouldFire(f, c, grounded));
    // Only move the release time. The shared cooldown and recovery still start on release.
    const release = fire ? m.tick : m.tick + Math.ceil((charge.maximum - charge.filled) / speed);
    const delta = release - c.release;
    c.release = c.end = release;
    f.cooldownUntil += delta;
    f.recoverUntil += delta;
  }

  private release(f: ArenaFighter, c: Cast, alive: ArenaFighter[]) {
    const m = this.match, s = c.skill;
    if (s.solarStorm || s.channel) {
      c.x = f.x;
      c.y = f.y;
    }
    if (c.charge && m.tick > c.start) this.advanceCharge(f, c, alive);
    const age = m.tick - c.release;
    if (age < 0) {
      if (s.dive && c.diveStart !== undefined && m.tick >= c.diveStart) {
        const elapsed = m.tick - c.diveStart;
        if (!elapsed) {
          f.push = undefined;
          m.position(f, destination(c));
          f.previousX = f.x;
          f.previousY = f.y;
          this.sounds.add("blade");
        } else if (elapsed % m.ticks(s.dive.interval) === 0) {
          this.area(c, alive);
          this.event("pulse", f.slot, destination(c), { cast: c });
        }
      }
      if (c.backstep) {
        const p = (m.tick - c.start) / Math.max(1, c.release - c.start - 1);
        m.position(f, along(c, c.angle, -c.backstep * p));
      }
      return;
    }
    if (!age) {
      // Start on release so an interrupted windup only pays the existing shared cooldown cost.
      if (s.independentCooldown) {
        (f.skillCooldowns ??= new Map()).set(s, m.tick + m.ticks(s.independentCooldown));
      }
      if (s.dodgeBoost) {
        const cooldownTicks = m.ticks(s.dodgeBoost.cooldown);
        f.dodgeBoost = { until: m.tick + m.ticks(s.dodgeBoost.seconds), cooldownTicks, chance: s.dodgeBoost.chance };
        f.dodgeReady = Math.min(f.dodgeReady, m.tick + cooldownTicks);
      }
      this.event("release", f.slot, c, { cast: c });
      if (s.cue !== "charge") this.sounds.add(s.cue);
      if (s.lunge) m.position(f, along(c, c.angle, Math.min(s.lunge, Math.max(0, c.distance - m.config.settings.movement.bodyRadius))));
    }
    if (s.channel) {
      // Round each pulse from the start, so 0.25 s intervals at 30 Hz do not drift.
      const duration = c.end - c.release;
      const { pulses } = s.channel;
      const pulse = (t: number) => Math.floor(t * pulses / duration);
      if (age < duration && pulse(age) !== pulse(age - 1)) this.area(c, alive);
    } else if (s.missiles) {
      this.launchMissiles(c, alive);
    } else if (s.type === "dash") {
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
    if (m.tick >= c.end) {
      // Only a completed cast carries its remaining protection into recovery.
      if (c.guard && c.guard.until > m.tick) f.lingeringGuard = c.guard;
      f.cast = undefined;
    }
  }

  private launchMissiles(c: Cast, grounded: ArenaFighter[]) {
    const { maxPerTarget, freeDistance } = c.skill.missiles!;
    const enemies = grounded.filter(v => this.match.hostile(c.slot, v) && inArea(c, v, 0))
      .sort((a, b) => distance(c, a) - distance(c, b));
    const locked = Math.min(c.skill.count, enemies.length * maxPerTarget);
    const free = c.skill.count - locked;
    // Reserve the nearest launch ports for straight shots so the two fans never overlap at launch.
    const scatter = new Map<number, number>();
    for (let i = 0; i < free; i++) {
      const turn = (i + (free % 2 ? .25 : .5)) / free;
      scatter.set(Math.floor(turn * c.skill.count), turn * 2 * Math.PI);
    }
    // Widen the fan when straight shots share the same row with curved shots.
    const spread = .7 + .3 * free / c.skill.count;
    let nextLock = 0;
    for (let i = 0; i < c.skill.count; i++) {
      const straight = scatter.get(i);
      const target = straight === undefined ? enemies[nextLock++ % enemies.length] : undefined;
      const bearing = (i + .5) * 2 * Math.PI / c.skill.count;
      const side = bearing < Math.PI ? 1 : -1;
      const vertical = side === 1 ? Math.PI / 2 : Math.PI * 1.5;
      const angle = straight ?? vertical + (bearing - vertical) * spread;
      const port = { x: coordinate(c.x + Math.cos(bearing) * 25), y: c.y + side * 19 };
      // Snapshot the impact point at launch, after windup. No fighter reference travels with the missile.
      const aim = target ? { x: target.x, y: target.y } : along(port, angle, freeDistance);
      const curve = target ? missileCurve(port, angle, aim) : undefined;
      this.shots.push({ ...port, cast: c, angle, travel: 0, length: target ? distance(port, aim) : freeDistance,
        missile: { aim, curve } });
    }
  }

  private flyMissile(shot: Projectile, grounded: ArenaFighter[]) {
    const missile = shot.missile!, c = shot.cast;
    const step = c.skill.speed / this.match.tickRate;
    if (missile.curve) {
      if (!advanceCurve(shot, missile.curve, missile.aim, step)) return false;
    } else if (shot.travel + step < shot.length) {
      shot.travel += step;
      Object.assign(shot, along(shot, shot.angle, step));
      return false;
    }
    this.area(c, grounded, missile.aim);
    this.event("impact", c.slot, missile.aim, { cast: c });
    this.sounds.add("pulse");
    return true;
  }

  private fly(alive: ArenaFighter[]) {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const shot = this.shots[i], c = shot.cast, s = c.skill;
      if (shot.missile) {
        if (this.flyMissile(shot, alive)) this.shots.splice(i, 1);
        continue;
      }
      const length = Math.min(shot.length - shot.travel, s.speed / this.match.tickRate);
      const charged = s.type === "chargedProjectile";
      const contact = s.contactRadius ? firstContact(shot, shot.angle, length,
        s.contactRadius + this.match.config.settings.movement.bodyRadius, this.match.opponents(c.slot, alive), c.slot) : undefined;
      const hit = !charged && this.sweep(c, shot, shot.angle, length, alive, false);
      shot.travel += contact?.travel ?? length;
      Object.assign(shot, along(c, shot.angle, shot.travel));
      if (!contact && !hit && shot.travel < shot.length) continue;
      if (charged) {
        if (s.contactRadius) c.impact = { x: shot.x, y: shot.y };
        this.area(c, alive, c.impact);
        this.event("impact", c.slot, shot, { cast: c });
        this.sounds.add("pulse");
      }
      this.shots.splice(i, 1);
    }
  }

  private setCharge(f: ArenaFighter, fraction: number, fullTicks: number) {
    const tick = Math.max(this.match.tick, f.stunUntil);
    f.chargeReset = { tick, fraction, fullTicks };
    f.cooldownUntil = tick + Math.round(fullTicks * (1 - fraction));
  }

  private drainCharge(f: ArenaFighter, ratio: number) {
    const m = this.match;
    const before = skillProgress(f, m.tick, m.tickRate);
    const loss = Math.min(before, ratio);
    if (!loss) return;
    // Maintain the current refill rate, including the opening delay before the first cast.
    const fullTicks = before === 1 ? sharedTicks(f.lastCast?.skill ?? f.skills[0], m.tickRate)
      : f.chargeReset?.fullTicks ?? (f.cooldownUntil - (f.lastCast?.start ?? 0));
    if (!fullTicks) return;
    this.setCharge(f, before - loss, fullTicks);
    this.event("chargeLoss", f.slot, f, { amount: Math.max(1, Math.round(loss * 100)) });
  }

  private cancel(f: ArenaFighter) {
    if (!f.cast) return;
    f.cast.cancelled = true;
    this.setCharge(f, 1 - this.match.config.settings.arena.interruptedCostRatio, sharedTicks(f.cast.skill, this.match.tickRate));
    f.recoverUntil = this.match.tick + this.match.ticks(f.cast.skill.recovery);
    f.cast = undefined;
  }

  private immobilize(f: ArenaFighter) {
    this.cancel(f);
    f.push = f.dodge = undefined;
    f.vx = f.vy = 0;
  }

  private stun(f: ArenaFighter, seconds: number) {
    this.immobilize(f);
    const m = this.match;
    const until = Math.max(f.stunUntil, m.tick + m.ticks(seconds));
    // Overlapping stuns postpone recovery only for the newly covered ticks.
    const extra = until - Math.max(m.tick, f.stunUntil);
    if (extra > 0 && f.cooldownUntil > m.tick) {
      const fraction = skillProgress(f, m.tick, m.tickRate);
      const fullTicks = f.chargeReset?.fullTicks ?? (f.cooldownUntil - (f.lastCast?.start ?? 0));
      f.chargeReset = { tick: until, fraction, fullTicks };
      f.cooldownUntil += extra;
    }
    if (extra > 0 && f.skillCooldowns) {
      for (const [skill, ready] of f.skillCooldowns) {
        if (ready > m.tick) f.skillCooldowns.set(skill, ready + extra);
      }
    }
    f.stunUntil = until;
    this.event("stun", f.slot, f);
  }

  collide(cast: Cast, f: ArenaFighter) {
    this.stun(f, cast.skill.launch!.stunSeconds);
    this.hit(cast, f, "collision");
    this.sounds.add("pulse");
  }

  private applyHits(alive: ArenaFighter[]) {
    const m = this.match, r = m.config.settings.arena;
    const gains = m.fighters.map(() => 0);
    // Gather every attack before applying damage. Simultaneous strikes can trade.
    for (const { victim: v, amount, source, cast, collision, frozenBonus } of this.hits) {
      const loss = Math.min(v.data, Math.round(amount * incomingDamageScale(v, m.tick)));
      if (!loss) continue;
      v.data -= loss;
      m.fighters[source].damageDealt += loss;
      const status = cast?.skill.status;
      const gain = Math.floor(loss * (status === "drain" ? r.drainRatio : r.lootRatio));
      gains[source] += gain;
      this.event("damage", v.slot, v, { amount: loss, source, cast, collision, frozenBonus });
      if (!cast) continue;
      v.hitTick = m.tick;
      // Impact damage still grants loot, but must never launch either fighter again.
      if (collision) continue;
      const refund = cast.skill.refundOnHit;
      if (refund && !m.fighters[source].chargeReset) {
        const attacker = m.fighters[source];
        this.setCharge(attacker, refund, sharedTicks(cast.skill, m.tickRate));
        this.event("refund", source, attacker, { amount: Math.round(refund * 100) });
      }
      this.sounds.add(loss >= r.heavyDamage ? "pulse" : "battle");
      // The descent deals damage only. Burn and stun belong to the landing.
      if (cast.skill.dive && m.tick < cast.release) continue;
      if (cast.skill.freezeSeconds) {
        this.immobilize(v);
        v.frozenUntil = Math.max(v.frozenUntil, m.tick + m.ticks(cast.skill.freezeSeconds));
        continue;
      }
      if (status === "slow") v.slowUntil = m.tick + m.ticks(r.slowSeconds);
      if (status === "burn") {
        const burn = v.burn;
        // Each burn tick checks the shield again, so base it on the unmitigated hit.
        const damage = Math.ceil(amount * r.burnRatio / r.burnSeconds);
        v.burn = { source, end: m.tick + m.ticks(r.burnSeconds), next: burn?.next ?? m.tick + m.tickRate,
          damage: Math.max(burn?.damage ?? 0, damage) };
      }
      if (cast.skill.dive) {
        this.stun(v, cast.skill.dive.stunSeconds);
        continue;
      }
      if (cast.skill.interrupt && v.cast) {
        this.cancel(v);
        this.event("interrupt", v.slot, v);
      } else if (!v.cast && cast.skill.idleChargeDrain) {
        this.drainCharge(v, cast.skill.idleChargeDrain);
      }
      const launch = cast.skill.launch, storm = cast.skill.solarStorm;
      if (v.frozenUntil > m.tick) continue;
      if (launch || storm) {
        // A moving dash cannot keep writing its old position during a launch.
        if (v.cast?.skill.type === "dash") this.cancel(v);
        v.dodge = undefined;
        const ticks = m.ticks(launch?.seconds ?? storm!.pushSeconds);
        v.push = { angle: launch ? cast.angle : direction(cast, v),
          speed: (launch?.distance ?? storm!.pushDistance) * m.tickRate / ticks, until: m.tick + ticks,
          collision: launch ? cast : undefined, forced: true };
      } else if (!v.push?.forced && (status === "push" || amount >= r.heavyDamage)) {
        const origin = cast.impact ?? (["chargedProjectile", "targetArea"].includes(cast.skill.type) ? destination(cast) : cast);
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
      const gain = Math.min(m.dataCap(f) - f.data, gains[f.slot]);
      f.data += gain;
      if (gain) this.event("gain", f.slot, f, { amount: gain });
    }
    this.hits.length = 0;
  }

  step(alive: ArenaFighter[], grounded: ArenaFighter[]) {
    const m = this.match;
    for (const f of alive) {
      const burn = f.burn;
      if (burn && m.tick >= burn.next) {
        if (!airborne(f, m.tick)) this.hits.push({ victim: f, source: burn.source, amount: burn.damage });
        burn.next += m.tickRate;
      }
      if (burn && m.tick >= burn.end) f.burn = undefined;
      if (f.cast) this.release(f, f.cast, grounded);
    }
    this.fly(grounded);
    this.detonate(grounded);
    if (this.hits.length) this.applyHits(alive);
    while (this.events.length && this.events[0].tick < m.tick - m.tickRate * 2) this.events.shift();
  }
}
