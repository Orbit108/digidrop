import { readFile } from "node:fs/promises";
import { createConfig } from "../.build/js/config.js";
import { withArenaSkills } from "../.build/js/arena-skills.js";
import { ArenaMatch, arenaEntry, prepareArenaBattle, arenaRandom } from "../.build/js/arena.js";

const json = async key => JSON.parse(await readFile(new URL("../public/data/" + key + ".json", import.meta.url), "utf8"));
const [game, catalog, types, effects] = await Promise.all(["game", "catalog", "arenaSkillTypes", "arenaSkillEffects"].map(json));
const config = withArenaSkills(createConfig(game, catalog), types, effects);
const trials = Number(process.argv[2] ?? 800);
if (!Number.isInteger(trials) || trials < 1) throw Error("场次必须为正整数");
const random = arenaRandom(23333);
const stats = new Map();
const first = [], durations = [];
const byStage = [3, 4, 5, 6].map(stage => [...config.forms.values()].filter(f => f.stage === stage));
const melee = new Set(["strike", "slash", "dash", "nova"]);
for (let i = 0; i < trials; i++) {
  const pool = byStage[i % byStage.length];
  const form = pool[Math.floor(random() * pool.length)];
  const battle = prepareArenaBattle(config, [arenaEntry(config, form.id, 1100, 5000)], i);
  const match = new ArenaMatch(config, battle);
  while (!match.winner && match.elapsed < 180) {
    match.step();
    if (first.length === i && match.fighters.some(f => !f.data)) first.push(match.elapsed);
  }
  if (!match.winner || match.fighters.filter(f => f.data > 0).length !== 1) throw Error("比赛未正常结束 " + i);
  durations.push(match.elapsed);
  for (const f of match.fighters) {
    const tags = [f.skills.length + " 技能", f.meleeOnly ? "纯近战" : f.skills.some(s => melee.has(s.type)) ? "混合" : "纯远程"];
    if (f.skills.length === 1) tags.push("单技能 · " + f.skills[0].label);
    for (const tag of tags) {
      const row = stats.get(tag) ?? { entries: 0, wins: 0 };
      row.entries++;
      if (f === match.winner) row.wins++;
      stats.set(tag, row);
    }
  }
}
const median = times => times.sort((a,b) => a - b)[Math.floor(times.length / 2)].toFixed(1);
console.log(trials + " 场，首次淘汰中位数 " + median(first) + " 秒，结束中位数 " + median(durations) + " 秒");
for (const [tag, { entries, wins }] of stats) {
  console.log(tag, wins + "/" + entries, (100 * wins / entries).toFixed(2) + "%");
}
