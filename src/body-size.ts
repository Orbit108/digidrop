import type { Form, SpriteGrowth } from "./config.js";

function growthProgress(data: number, growth: SpriteGrowth) {
  if (growth.dataAtBase === undefined) return Math.max(0, Math.min(1, data / growth.dataAtMax));

  const { dataAtBase, dataStepMultiplier, maxScale } = growth;
  if (data <= dataAtBase) return 0;
  const steps = maxScale - 1;
  if (data >= dataAtBase * dataStepMultiplier ** steps) return 1;

  const step = Math.min(steps - 1, Math.floor(Math.log(data / dataAtBase) / Math.log(dataStepMultiplier)));
  const lower = dataAtBase * dataStepMultiplier ** step;
  const upper = lower * dataStepMultiplier;
  const fraction = Math.max(0, Math.min(1, (data - lower) / (upper - lower)));
  return (step + fraction) / steps;
}

export function spriteScaleForData(form: Form, data: number) {
  const growth = form.spriteGrowth;
  return growth ? 1 + (growth.maxScale - 1) * growthProgress(data, growth) : 1;
}

export function bodyRadiusForData(form: Form, data: number, baseRadius: number) {
  const growth = form.spriteGrowth;
  return growth ? baseRadius + (growth.maxBodyRadius - baseRadius) * growthProgress(data, growth) : baseRadius;
}
