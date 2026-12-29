import { along, coordinate, destination, direction, distance, inArea, type Cast, type Position } from "./arena-combat.js";
import type { ArenaFighter, ArenaMatch } from "./arena.js";
import type { ArenaSkill } from "./arena-skills.js";

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

function opponent(m: ArenaMatch, f: ArenaFighter, grounded: ArenaFighter[]) {
  const { movement, arena } = m.config.settings;
  let best = Infinity, target: ArenaFighter | undefined;
  for (const enemy of grounded) {
    if (enemy === f) continue;
    let score = distance(f, enemy) - (enemy.slot === f.opponentSlot ? movement.bodyRadius : 0);
    if (f.tactic === "virus") score += enemy.data / m.dataCap(enemy) * arena.pickupRadius;
    if (f.tactic === "data") score += clamp((m.combatDp(enemy) - m.combatDp(f)) / 25, -30, 30);
    if (score < best) { target = enemy; best = score; }
  }
  return target;
}

function choose(m: ArenaMatch, f: ArenaFighter, target: ArenaFighter, grounded: ArenaFighter[]) {
  // Follow up a freeze before the target thaws, even if another opponent moved closer.
  const finisher = f.skills.find(s => s.frozenDamageMultiplier && !m.combat.onIndependentCooldown(f, s));
  if (finisher) {
    const frozen = grounded.filter(v => v !== f && v.frozenUntil > m.tick + m.ticks(finisher.windup) && distance(f, v) <= finisher.range)
      .sort((a, b) => distance(f, a) - distance(f, b))[0];
    if (frozen) return m.combat.start(f, frozen, finisher);
    const opener = f.skills.find(s => s.freezeSeconds && !m.combat.onIndependentCooldown(f, s));
    if (opener && distance(f, target) <= Math.min(opener.range, finisher.range)) return m.combat.start(f, target, opener);
  }
  let best = -Infinity, pick: ArenaSkill | undefined, victim = target;
  for (const s of f.skills) {
    if (m.combat.onIndependentCooldown(f, s)) continue;
    const ground = s.type === "targetArea" || s.type === "chargedProjectile";
    for (const v of ground ? grounded : [target]) {
      const d = distance(f, v);
      if (f === v || d > s.range) continue;
      let score = m.random() * .65 + (target === v ? .25 : 0);
      if (s.type === "strike" || s.type === "slash") score += .65;
      if (s.type === "dash") score += d / s.range + (v.data < s.damage ? .6 : 0);
      if (s.type === "nova" || ground) {
        const center = ground ? v : f;
        const count = grounded.filter(other => other !== f && distance(center, other) <= s.radius).length;
        score += (count - 1) * .42;
        if (ground && d < m.config.settings.arena.orbitDistance) score -= .52;
      }
      if (s.type === "breath") score += .34;
      if (s === f.lastCast?.skill) score -= .32;
      if (score > best) { best = score; pick = s; victim = v; }
    }
  }
  if (pick) m.combat.start(f, victim, pick);
}

function threatActive(m: ArenaMatch, f: ArenaFighter, cast: Cast) {
  if (m.fighters[cast.slot].cast === cast) return true;
  // A locked blast can still be in flight after the caster has moved on or died.
  return m.combat.shots.some(shot => shot.cast === cast && !shot.missile && (cast.skill.type === "chargedProjectile"
    || (f.x - shot.x) * Math.cos(shot.angle) + (f.y - shot.y) * Math.sin(shot.angle) >= 0));
}

function steer(m: ArenaMatch, f: ArenaFighter, ring: ArenaMatch["ring"], goal: Position, spacing: number, speed: number) {
  const { arena, movement } = m.config.settings;
  let angle = direction(f, goal);
  const margin = movement.bodyRadius;
  if (spacing) angle += Math.acos(clamp((distance(f, goal) - spacing) / (margin * 2), -1, 1));
  const inward = (v: number, low: number, high: number) =>
    (Math.max(0, low + margin - v) - Math.max(0, v + margin - high)) / margin;
  angle = Math.atan2(Math.sin(angle) + inward(f.y, ring.top, ring.bottom) * 2,
    Math.cos(angle) + inward(f.x, ring.left, ring.right) * 2);
  if (f.vx || f.vy) {
    const heading = Math.atan2(f.vy, f.vx);
    const delta = angle - heading;
    const turn = Math.PI / (arena.turnSeconds * m.tickRate);
    angle = heading + clamp(Math.atan2(Math.sin(delta), Math.cos(delta)), -turn, turn);
  }
  // While the original attack is live, slide along its edge instead of chasing back into it.
  const dodge = f.dodge;
  if (dodge && m.tick >= dodge.end && inArea(dodge.threat, along(f, angle, speed), margin)) {
    const turn = (Math.sin(angle - dodge.angle) >= 0 ? 1 : -1) * Math.PI / 2;
    const safe = [dodge.angle + turn, dodge.angle - turn, dodge.angle].find(candidate => {
      const next = along(f, candidate, speed);
      return m.inside(next, ring) && !inArea(dodge.threat, next, margin);
    });
    if (safe === undefined) {
      f.vx = f.vy = 0;
      return;
    }
    angle = safe;
  }
  f.vx = coordinate(Math.cos(angle) * speed);
  f.vy = coordinate(Math.sin(angle) * speed);
  if (Math.abs(f.vx) > speed * .15) f.facing = Math.sign(f.vx);
  m.position(f, { x: f.x + f.vx, y: f.y + f.vy });
}

export function act(m: ArenaMatch, f: ArenaFighter, grounded: ArenaFighter[], ring: ArenaMatch["ring"]) {
  const { arena, movement, food } = m.config.settings;
  f.previousX = f.x;
  f.previousY = f.y;
  if (f.opponentSlot !== undefined && !grounded.includes(m.fighters[f.opponentSlot])) f.opponentSlot = undefined;
  if (f.push && f.push.until < m.tick) f.push = undefined;
  if (f.frozenUntil > m.tick) return;
  if (f.push?.collision) {
    m.advanceLaunch(f, grounded);
    return;
  }
  if (f.stunUntil > m.tick) return;
  if (f.dodge && f.dodge.end <= m.tick && (!m.inside(f, ring) || !threatActive(m, f, f.dodge.threat))) {
    f.dodge = undefined;
  }
  if (f.push && (!f.cast || f.push.forced)) {
    m.position(f, along(f, f.push.angle, f.push.speed / m.tickRate));
    return;
  }
  if (f.cast || f.recoverUntil > m.tick) return;
  const slow = f.slowUntil > m.tick ? 1 - arena.slowRatio : 1;
  const dodge = f.dodge;
  const speed = movement.speedMax * slow / m.tickRate;
  if (dodge && m.tick >= dodge.start) {
    if (m.tick === dodge.start) {
      const c = dodge.threat;
      if (c.skill.type === "targetArea" || c.skill.type === "chargedProjectile") {
        dodge.angle = direction(destination(c), f);
      }
      m.combat.event("evade", f.slot, f);
    }
    const dashing = m.tick < dodge.end;
    if (dashing || inArea(dodge.threat, f, movement.bodyRadius)) {
      const next = along(f, dodge.angle, dashing ? arena.dodgeSpeed * slow / m.tickRate : speed);
      f.vx = next.x - f.x;
      f.vy = next.y - f.y;
      m.position(f, next);
      return;
    }
  }
  grounded = m.opponents(f.slot, grounded);
  const target = opponent(m, f, grounded);
  f.opponentSlot = target?.slot;
  const ready = f.cooldownUntil <= m.tick;
  if (!m.inside(f, ring)) {
    steer(m, f, ring, { x: (ring.left + ring.right) / 2, y: (ring.top + ring.bottom) / 2 }, 0, speed);
    return;
  }
  let pickup: Position | undefined;
  let best = arena.pickupRadius * (f.tactic === "data" ? 1.5 : 1);
  for (const item of m.items) {
    if (!m.inside(item, ring) || item.expiresAt <= m.tick) continue;
    if (item.kind === "meat" ? f.data > m.dataCap(f) - food.data / 2 : f.proteinUntil > m.tick + m.tickRate * 3) continue;
    const score = distance(f, item) * (item.kind === "protein" ? .75 : 1);
    if (score < best) { best = score; pickup = item; }
  }
  if (pickup && (!target || !ready || f.tactic === "data" || best < distance(f, target) * .6)) {
    steer(m, f, ring, pickup, 0, speed);
    return;
  }
  if (!target) {
    f.vx = f.vy = 0;
    return;
  }
  if (ready && (!dodge || m.tick >= dodge.end)) {
    choose(m, f, target, grounded);
    if (f.cast) return;
  }
  const reach = Math.max(...f.skills.map(s => s.range));
  const ranged = !f.meleeOnly;
  const spacing = ranged ? reach * arena.rangedSpacing * (f.tactic === "data" ? 1.2 : 1)
    : Math.min(arena.orbitDistance, movement.bodyRadius + Math.max(0, f.cooldownUntil - m.tick) * speed);
  steer(m, f, ring, target, spacing, speed * (!ranged && distance(f, target) > spacing ? arena.chaseBoost : 1));
}
