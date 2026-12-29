import type { Form, GameConfig, JogressEvolution, TargetDpCost } from "./config.js";

export interface EvolutionRequirement {
  threshold: number;
  cost: number;
}

interface EvolutionOption extends EvolutionRequirement {
  target: Form;
}

type EvolutionBranch = (EvolutionOption & { partner?: undefined; armor?: undefined })
  | { target: Form; armor: NonNullable<Form["armor"]>; partner?: undefined; threshold?: undefined }
  | { target: Form; partner: Form; threshold?: undefined; recipe: JogressEvolution; armor?: undefined };

interface JogressParticipant { formId: string; data: number }

export function matchesJogress(recipe: JogressEvolution, a: JogressParticipant, b: JogressParticipant) {
  const [first, second] = recipe.materials;
  const lead = a.formId === first.formId ? a : b;
  const partner = lead === a ? b : a;
  if (lead.formId !== first.formId || partner.formId !== second.formId) return false;
  if (recipe.firstData === "greater") return lead.data > partner.data;
  if (recipe.firstData === "greaterOrEqual") return lead.data >= partner.data;
  return true;
}

export function evolutionRequirement(baseThreshold: number, thresholdBonus: number): EvolutionRequirement {
  return { threshold: baseThreshold + thresholdBonus, cost: Math.ceil(baseThreshold / 2) };
}

export function thresholdForTargetDp(dp: number, curve: readonly TargetDpCost[]) {
  const last = curve.length - 1;
  const upper = curve.findIndex(point => point.dp >= dp);
  const index = upper < 0 ? last : Math.max(1, upper);
  const lowerPoint = curve[index - 1];
  const upperPoint = curve[index];
  const additional = (dp - lowerPoint.dp) * (upperPoint.cost - lowerPoint.cost);
  return lowerPoint.cost + Math.ceil(additional / (upperPoint.dp - lowerPoint.dp));
}

export function evolutionOptions(config: GameConfig, form: Form): EvolutionOption[] {
  const rule = config.settings.evolution.stages[form.stage];
  return form.evolutions.filter(id => !config.forms.get(id)!.armor).map(id => {
    const target = config.forms.get(id)!;
    if (rule.trigger === "growth") return { target, threshold: rule.threshold, cost: rule.cost };
    const threshold = thresholdForTargetDp(target.dp!, config.settings.evolution.targetDpCosts);
    return { target, ...evolutionRequirement(threshold, rule.thresholdBonus) };
  });
}

// Breadth-first traversal keeps one entry per Ultimate and the final threshold of its shortest solo route.
export function reachableUltimateOptions(config: GameConfig, source: Form) {
  const visited = new Set([source]);
  const targets: EvolutionOption[] = [];
  for (const form of visited) {
    if (form.stageName.startsWith("究极体")) continue;
    for (const option of evolutionOptions(config, form)) {
      const { target } = option;
      if (target.stage <= form.stage || visited.has(target)) continue;
      visited.add(target);
      if (target.stageName.startsWith("究极体")) targets.push(option);
    }
  }
  return targets;
}

export function evolutionBranches(config: GameConfig, form: Form): EvolutionBranch[] {
  const branches: EvolutionBranch[] = evolutionOptions(config, form);
  for (const id of form.evolutions) {
    const target = config.forms.get(id)!;
    if (target.armor) branches.push({ target, armor: target.armor });
  }
  for (const recipe of config.jogressEvolutions) {
    const index = recipe.materials.findIndex(material => material.formId === form.id);
    if (index === -1) continue;
    const partner = recipe.materials[1 - index];
    branches.push({
      target: config.forms.get(recipe.target)!,
      partner: config.forms.get(partner.formId)!,
      recipe
    });
  }
  return branches;
}
