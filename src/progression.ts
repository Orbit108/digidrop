import type { Settings } from "./config.js";

export function levelProgress(experience: number, settings: Settings["progression"]) {
  const { firstLevelXp, xpIncreasePerLevel } = settings;
  const spentAt = (levels: number) => levels * firstLevelXp + levels * (levels - 1) / 2 * xpIncreasePerLevel;

  let lower = 0;
  let upper = Math.floor(experience / firstLevelXp);
  while (lower < upper) {
    const levels = lower + Math.ceil((upper - lower) / 2);
    if (spentAt(levels) <= experience) lower = levels;
    else upper = levels - 1;
  }

  return {
    level: lower + 1,
    current: experience - spentAt(lower),
    required: firstLevelXp + lower * xpIncreasePerLevel
  };
}
