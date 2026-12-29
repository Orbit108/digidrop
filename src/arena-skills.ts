import type { Form, GameConfig, SoundCue } from "./config.js";

const kinds = ["strike", "slash", "dash", "projectile", "chargedProjectile", "beam", "breath", "volley", "targetArea", "nova"] as const;
const effects = ["gaia", "tornado", "starfall", "blizzard", "tyrant", "cannon", "claws", "quake",
  "accelKick", "criticalKick", "blitzKick", "spin"] as const;
type Kind = typeof kinds[number];
interface Template {
  label: string;
  damage: number;
  range: number;
  windup: number;
  cooldown: number;
  recovery: number;
  cue: SoundCue;
  radius: number;
  speed: number;
  angle: number;
  lunge: number;
  count: number;
  interval: number;
  spread: number;
}
interface Element {
  color: string;
  power: number;
  status?: "burn" | "slow" | "push" | "drain";
}
interface Mapping { type: Kind; element: string }
interface Special {
  effect?: typeof effects[number];
  independentCooldown?: number;
  freezeSeconds?: number;
  frozenDamageMultiplier?: number;
  forwardOnly?: boolean;
  interrupt?: boolean;
  idleChargeDrain?: number;
  backstep?: number;
  pierceBodies?: number;
  refundOnHit?: number;
  contactRadius?: number;
  channel?: { seconds: number; pulses: number; damageReduction: number; guardSeconds: number };
  solarStorm?: {
    costRatio: number; damageReduction: number; guardSeconds: number;
    pullSpeed: number; pushDistance: number; pushSeconds: number;
    innerRadius: number; middleRadius: number; middleDamage: number; outerDamage: number;
  };
  delayedBlast?: { seconds: number; radius: number; damageRatio: number };
  missiles?: { maxPerTarget: number; freeDistance: number };
  variableCharge?: { maxSeconds: number; maxRadius: number; minOrb: number; maxOrb: number; maxDamageMultiplier: number };
  dodgeBoost?: { seconds: number; cooldown: number; chance: number };
  dive?: { pulses: number; interval: number; damageRatio: number; stunSeconds: number };
  launch?: { distance: number; seconds: number; stunSeconds: number; impactRatio: number };
}
export type SkillOverride = Partial<Template & Mapping> & Special;
export type ArenaSkill = Template & Mapping & Element & Special & { name: string };
export type SkillTypes = Record<Kind, Partial<Template>>;
export interface SkillEffects {
  fx: Record<string, Mapping>;
  elements: Record<string, Element>;
}
export type ArenaConfig = GameConfig & { arenaSkills: ReadonlyMap<string, readonly ArenaSkill[]> };

export function passiveDescription(passive: NonNullable<Form["arenaPassive"]>) {
  const threshold = Math.round(passive.threshold * 100) + "%";
  return `以开局数码资料的 ${threshold} 为界，高于时减伤 ${Math.round(passive.damageReduction * 100)}%，低于时蓄力速度提升 ${Math.round((passive.chargeSpeed - 1) * 100)}%，等于时两项同时生效`;
}

export function withArenaSkills(config: GameConfig, types: SkillTypes, effectsTable: SkillEffects): ArenaConfig {
  const arenaSkills = new Map<string, ArenaSkill[]>();
  const invalid = (path: string): never => { throw new Error("角斗场技能配置无效：" + path); };
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  const resolve = (form: Form, skill: Form["skills"][number]): ArenaSkill => {
    const path = form.id + "." + skill?.name;
    const binding = effectsTable.fx[skill?.fx];
    if (!binding || !Number.isInteger(skill.fx) || !skill.name?.trim() || !skill.v) return invalid(path);
    const custom = skill.arena;
    const type = custom?.type ?? binding.type;
    const element = custom?.element ?? (skill.v === "default" ? binding.element : skill.v);
    const variant = effectsTable.elements[element];
    if (!kinds.includes(type) || !variant || !/^#[\da-f]{6}$/i.test(variant.color) || !positive(variant.power)
      || (variant.status && !["burn", "slow", "push", "drain"].includes(variant.status))) return invalid(path);
    const result = { radius: 0, speed: 0, angle: 0, lunge: 0, count: 1, interval: 0, spread: 0,
      ...types[type], ...custom, ...variant, type, element, name: skill.name } as ArenaSkill;
    const { range, damage, windup, cooldown, recovery, count, interval, speed, radius, angle, lunge, spread } = result;
    const validCooldown = cooldown === 0 ? result.independentCooldown !== undefined
      : positive(cooldown) && cooldown > recovery + (count - 1) * interval;
    if (!result.label || !Object.hasOwn(config.settings.sound.cues, result.cue) || (result.effect && !effects.includes(result.effect))
      || ![range, damage, windup, recovery, count].every(positive)
      || ![speed, radius, interval, angle, lunge, spread].every(n => Number.isFinite(n) && n >= 0)
      || !Number.isSafeInteger(damage) || !Number.isSafeInteger(count) || count > 16
      || (count > 1 && !result.missiles && (!interval || !["breath", "volley"].includes(type)))
      || (["dash", "projectile", "chargedProjectile", "volley"].includes(type) && !speed)
      || (["slash", "breath"].includes(type) ? !angle || angle > 360 : !radius)
      || !validCooldown) return invalid(path);
    const { interrupt, idleChargeDrain, refundOnHit, pierceBodies, launch, delayedBlast, dive, missiles, variableCharge, dodgeBoost } = result;
    const { contactRadius, channel, solarStorm: storm } = result;
    if ((contactRadius !== undefined && (type !== "chargedProjectile" || variableCharge
        || !positive(contactRadius) || contactRadius > radius))
      || (channel !== undefined && (type !== "nova" || !channel || !positive(channel.seconds)
        || !Number.isSafeInteger(channel.pulses) || !positive(channel.pulses)
        || channel.pulses > Math.round(channel.seconds * config.settings.simulation.ticksPerSecond)
        || !positive(channel.guardSeconds) || !positive(channel.damageReduction) || channel.damageReduction >= 1))
      || (storm !== undefined && (type !== "nova" || channel || !storm
        || ![storm.costRatio, storm.damageReduction, storm.guardSeconds, storm.pullSpeed, storm.pushDistance, storm.pushSeconds, storm.innerRadius,
          storm.middleRadius, storm.middleDamage, storm.outerDamage].every(positive)
        || storm.costRatio >= 1 || storm.damageReduction >= 1 || storm.innerRadius >= storm.middleRadius || storm.middleRadius >= radius
        || storm.middleDamage >= damage || storm.outerDamage >= storm.middleDamage))
      || (interrupt !== undefined && typeof interrupt !== "boolean")
      || (result.independentCooldown !== undefined && !positive(result.independentCooldown))
      || (result.freezeSeconds !== undefined && !positive(result.freezeSeconds))
      || (dodgeBoost !== undefined && (!dodgeBoost || !positive(dodgeBoost.seconds) || !positive(dodgeBoost.cooldown)
        || !positive(dodgeBoost.chance) || dodgeBoost.chance > 1))
      || (variableCharge !== undefined && (!variableCharge || type !== "chargedProjectile"
        || !Number.isSafeInteger(windup) || !Number.isSafeInteger(variableCharge.maxSeconds) || variableCharge.maxSeconds <= windup
        || ![variableCharge.maxRadius, variableCharge.minOrb, variableCharge.maxOrb, variableCharge.maxDamageMultiplier].every(positive)
        || variableCharge.maxDamageMultiplier < 1
        || variableCharge.maxRadius <= radius || variableCharge.maxOrb <= variableCharge.minOrb))
      || (result.forwardOnly !== undefined && (type !== "dash" || typeof result.forwardOnly !== "boolean"))
      || (result.frozenDamageMultiplier !== undefined && (!positive(result.frozenDamageMultiplier) || result.frozenDamageMultiplier <= 1))
      || (delayedBlast !== undefined && (type !== "strike" || !delayedBlast
        || ![delayedBlast.seconds, delayedBlast.radius, delayedBlast.damageRatio].every(positive)))
      || (missiles !== undefined && (type !== "volley" || !missiles || interval !== 0
        || !Number.isSafeInteger(missiles.maxPerTarget) || !positive(missiles.maxPerTarget)
        || missiles.maxPerTarget > count || !positive(missiles.freeDistance)))
      || (dive !== undefined && (type !== "targetArea" || !dive || !Number.isSafeInteger(dive.pulses) || dive.pulses > 16
        || ![dive.pulses, dive.interval, dive.damageRatio, dive.stunSeconds].every(positive)))
      || (result.backstep !== undefined && (type !== "dash" || !positive(result.backstep)))
      || (idleChargeDrain !== undefined && (!positive(idleChargeDrain) || idleChargeDrain > 1))
      || (refundOnHit !== undefined && (type !== "dash" || !positive(refundOnHit) || refundOnHit > 1))
      || (pierceBodies !== undefined && (type !== "dash" || launch || !positive(pierceBodies)))
      || (launch !== undefined && (type !== "dash" || !launch
        || ![launch.distance, launch.seconds, launch.stunSeconds, launch.impactRatio].every(positive)))) {
      return invalid(path);
    }
    const guard = storm ?? channel;
    if (guard) {
      const protection = `减伤 ${Math.round(guard.damageReduction * 100)}%，持续 ${guard.guardSeconds} 秒`;
      result.label = storm
        ? `消耗当前资料的 ${Math.round(storm.costRatio * 100)}%，起手${protection}。吸引 ${windup} 秒后${result.label}`
        : `${result.label}持续 ${channel!.seconds} 秒，光流开始时${protection}`;
    }
    if (result.freezeSeconds && result.status === "slow") delete result.status;
    if (form.skills.length === 1) result.damage = Math.round(damage * (1 + config.settings.arena.singleSkillBonus));
    return result;
  };
  for (const form of config.forms.values()) {
    if (form.dp === null) continue;
    const p = form.arenaPassive;
    if (p !== undefined && (!p?.name?.trim() || !positive(p.threshold) || p.threshold >= 1
      || !positive(p.damageReduction) || p.damageReduction >= 1 || !positive(p.chargeSpeed) || p.chargeSpeed <= 1)) {
      invalid(form.id + ".arenaPassive");
    }
    if (!form.skills.length) invalid(form.id);
    arenaSkills.set(form.id, form.skills.map(skill => resolve(form, skill)));
  }
  return { ...config, arenaSkills };
}
