import type { GameConfig } from "./config.js";
import type { Creature, Entity, Meat, Point } from "./world.js";

const distanceSquared = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

export function nearestMeat(point: Point, meat: readonly Meat[], radius: number, tick: number) {
  let nearest: Meat | undefined;
  let best = radius ** 2;
  for (const item of meat) {
    if (item.flight && tick < item.flight.landsAt) continue;
    const distance = distanceSquared(point, item);
    if (item.data > 0 && distance <= best) {
      nearest = item;
      best = distance;
    }
  }
  return nearest;
}

export function chooseMovementTarget(
  config: GameConfig, creature: Creature, entities: readonly Entity[], meat: readonly Meat[],
  tick: number, draggedId: number | undefined, random: () => number
): Point | undefined {
  const form = config.forms.get(creature.formId)!;
  const { behavior, food, field, movement } = config.settings;
  const profile = form.attribute === null ? undefined : behavior.profiles[form.attribute];
  const tactic = profile === "random" ? creature.tactic?.kind : profile;
  const nearbyMeat = nearestMeat(creature, meat, behavior.perceptionRadius, tick);
  const foodTarget = nearbyMeat && distanceSquared(creature, nearbyMeat) <= food.reach ** 2 ? creature : nearbyMeat;
  // Random profiles keep their usual threat response when they roll forage.
  if (profile === "forage" && foodTarget) return foodTarget;

  let rival: Creature | undefined;
  let closest = (tactic === "forage" ? behavior.threatRadius : behavior.perceptionRadius) ** 2;
  if (tactic && form.dp !== null) {
    for (const other of entities) {
      if (other.kind !== "creature" || other.id === creature.id || other.id === draggedId || other.target || other.landing) continue;
      const opponent = config.forms.get(other.formId)!;
      if (opponent.dp === null) continue;
      const distance = distanceSquared(creature, other);
      if (distance > closest) continue;
      const matches = tactic === "forage" ? opponent.dp + other.dpBonus >= form.dp + creature.dpBonus
        : creature.coolUntil <= tick && other.coolUntil <= tick
          && (tactic === "duel" ? opponent.stage === form.stage : opponent.stage < form.stage);
      if (matches) {
        rival = other;
        closest = distance;
      }
    }
  }
  if (rival && tactic && random() < behavior.tacticChance[tactic]) {
    if (tactic !== "forage") return rival;
    const dx = creature.x - rival.x;
    const dy = creature.y - rival.y;
    const distance = Math.hypot(dx, dy) || 1;
    const radius = movement.bodyRadius;
    const length = behavior.threatRadius;
    const left = field.left + radius, right = field.right - radius;
    const top = field.top + radius, bottom = field.bottom - radius;
    const x = Math.max(left, Math.min(right, creature.x + dx * length / distance));
    const y = Math.max(top, Math.min(bottom, creature.y + dy * length / distance));
    if (distanceSquared(creature, { x, y }) > radius ** 2) return { x, y };
    // At a wall, move along it until there is room to put distance between the pair.
    return Math.abs(dx) >= Math.abs(dy)
      ? { x: creature.x, y: creature.y - top > bottom - creature.y ? top : bottom }
      : { x: creature.x - left > right - creature.x ? left : right, y: creature.y };
  }
  if (!foodTarget || foodTarget === creature) return foodTarget;
  if (tactic === "forage" || random() < (tactic ? behavior.tacticChance[tactic] : behavior.tacticChance.forage)) return foodTarget;
}
