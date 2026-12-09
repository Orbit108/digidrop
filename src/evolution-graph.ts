import type { Form } from "./config.js";

export type EvolutionLevel = -1 | 0 | 1;

interface EvolutionColumn { level: EvolutionLevel; forms: Form[] }

export function evolutionGraph(forms: ReadonlyMap<string, Form>, focus: string): EvolutionColumn[] {
  const current = forms.get(focus);
  if (!current) return [];
  const previous = [...forms.values()].filter(form => form.id !== focus && form.evolutions.includes(focus));
  const next: Form[] = [];
  for (const id of current.evolutions) {
    const form = forms.get(id);
    if (form && id !== focus) next.push(form);
  }
  const columns: EvolutionColumn[] = [
    { level: -1, forms: previous }, { level: 0, forms: [current] }, { level: 1, forms: next }
  ];
  return columns.filter(column => column.forms.length);
}
