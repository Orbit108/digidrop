import type { Form, GameConfig } from "./config.js";
import type { Point } from "./world.js";

export const armors = ["勇气", "友情", "爱心", "纯真", "知识", "诚实", "希望", "光明", "温柔", "奇迹", "命运"] as const;
export type Armor = typeof armors[number];
export const isArmor = (value: unknown): value is Armor => armors.some(name => name === value);

export interface Relic extends Point {
  armor: Armor;
  work: number;
  participants: number[];
  droppedAt?: number;
}

export function armorTarget(config: GameConfig, source: Form, armor: Armor) {
  return source.evolutions.find(id => config.forms.get(id)!.armor === armor);
}
