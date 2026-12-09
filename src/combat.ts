import type { Form, Settings } from "./config.js";

interface Fighter { form: Form; data: number; combatDp?: number | null }

export function resolveCombat(a: Fighter, b: Fighter, config: Settings["combat"]) {
  const aBaseDp = a.form.dp;
  const bBaseDp = b.form.dp;
  if (aBaseDp === null || bBaseDp === null) return { result: "ineligible" } as const;
  const aAttr = config.attributes[a.form.attribute!];
  const bAttr = config.attributes[b.form.attribute!];
  const dpGap = (a.combatDp ?? aBaseDp) - (b.combatDp ?? bBaseDp);
  let order = dpGap;
  if (order === 0) {
    if (aAttr.beats.includes(b.form.attribute!)) order = 1;
    else if (bAttr.beats.includes(a.form.attribute!)) order = -1;
    else order = a.data - b.data;
  }
  if (order === 0) return { result: "draw" } as const;
  const loser = order > 0 ? b : a;
  const loserBaseDp = order > 0 ? bBaseDp : aBaseDp;
  const minimum = loserBaseDp * config.lootMinDpRatio;
  const maximum = loserBaseDp * config.lootMaxDpRatio;
  const ordinary = Math.min(maximum, Math.max(minimum, Math.abs(dpGap)));
  const loot = Math.min(loser.data, Math.round(ordinary * config.attributes[loser.form.attribute!].lossMultiplier));
  return { result: "win", winner: order > 0 ? "a" : "b", loot } as const;
}
