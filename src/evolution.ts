import type { Form, GameConfig, TargetDpCost } from "./config.js";

interface EvolutionOption {
  target: Form;
  threshold: number;
  cost: number;
}

function costForTargetDp(dp: number, curve: TargetDpCost[]) {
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
  return form.evolutions.map(id => {
    const target = config.forms.get(id)!;
    if (rule.trigger === "growth") return { target, threshold: rule.threshold, cost: rule.cost };
    const cost = costForTargetDp(target.dp!, config.settings.evolution.targetDpCosts);
    return { target, threshold: cost, cost };
  });
}
