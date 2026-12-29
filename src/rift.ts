import { ArenaMatch, arenaEntry, type ArenaBattle } from "./arena.js";
import type { ArenaConfig } from "./arena-skills.js";
import type { GameConfig } from "./config.js";
import type { Creature } from "./world.js";

type Dungeon = GameConfig["settings"]["rift"]["dungeons"][number];

export function rollDungeon(dungeons: Dungeon[], roll: number) {
  let ticket = roll * dungeons.reduce((sum, d) => sum + d.weight, 0);
  for (const dungeon of dungeons) {
    ticket -= dungeon.weight;
    if (ticket < 0) return dungeon;
  }
  return dungeons[dungeons.length - 1];
}

export function previousForm(config: GameConfig, body: Creature) {
  const stage = config.forms.get(body.formId)!.stage - 1;
  const last = body.history.ancestors.at(-1);
  const previous = last && config.forms.get(last.formId);
  if (previous?.stage === stage) return previous;
  // GM additions and older saves may lack the original route.
  return [...config.forms.values()].find(f => f.stage === stage && f.evolutions.includes(body.formId));
}

function hasSkills(config: GameConfig): config is ArenaConfig {
  return "arenaSkills" in config;
}

// Resolve once before saving. Watching, skipping or closing the replay cannot change the outcome.
export function resolveRift(config: GameConfig, dungeon: Dungeon, party: Creature[], seed: number) {
  if (!hasSkills(config)) return;
  const battle: ArenaBattle = {
    seed,
    miracle: dungeon.armor === "奇迹",
    seats: [
      ...party.map(f => ({ ...arenaEntry(config, f.formId, f.dpBonus, f.data), team: "party" as const, bot: false })),
      { formId: dungeon.boss, data: dungeon.data, growthDp: 0, team: "boss", bot: true,
        damageScale: dungeon.damageScale, cooldownRate: dungeon.cooldownRate }
    ]
  };
  const match = new ArenaMatch(config, battle);
  while (!match.winner) match.step();
  const won = match.winner.team === "party";
  // Count actual damage, including damage over time and contributions from eliminated members.
  // Stable party order resolves ties.
  const best = match.fighters.filter(f => f.team === "party")
    .reduce((a, b) => b.damageDealt > a.damageDealt ? b : a);
  const mvp = won ? { slot: best.slot, formId: best.formId, damage: best.damageDealt } : undefined;
  return { battle, won, mvp, awakening: match.awakening };
}
