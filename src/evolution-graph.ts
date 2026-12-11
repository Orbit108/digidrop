import type { Form, JogressEvolution } from "./config.js";

export type EvolutionLevel = -1 | 0 | 1;

interface EvolutionColumn { level: EvolutionLevel; forms: Form[] }

export function evolutionGraph(forms: ReadonlyMap<string, Form>, focus: string, jogress: readonly JogressEvolution[] = []): EvolutionColumn[] {
  const current = forms.get(focus);
  if (!current) return [];
  const materials = new Set(jogress.filter(recipe => recipe.target === focus).flatMap(recipe => recipe.materials.map(material => material.formId)));
  const previous = [...forms.values()].filter(form => form.id !== focus && (form.evolutions.includes(focus) || materials.has(form.id)));
  const next: Form[] = [];
  const jointTargets = jogress.filter(recipe => recipe.materials.some(material => material.formId === focus)).map(recipe => recipe.target);
  for (const id of new Set([...current.evolutions, ...jointTargets])) {
    const form = forms.get(id);
    if (form && id !== focus) next.push(form);
  }
  const columns: EvolutionColumn[] = [
    { level: -1, forms: previous }, { level: 0, forms: [current] }, { level: 1, forms: next }
  ];
  return columns.filter(column => column.forms.length);
}
