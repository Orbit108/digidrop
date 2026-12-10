export interface Attribute {
  label: string;
  color: string;
  beats: string[];
  lossMultiplier: number;
}

export type EvolutionRule = { trigger: "growth"; threshold: number; cost: number }
  | { trigger: "win"; chance: number };

export interface TargetDpCost { dp: number; cost: number }
export const movementTactics = ["forage", "huntLower", "duel"] as const;
export type Tactic = typeof movementTactics[number];

export const soundCues = ["click", "toggle", "meat", "egg", "battle", "hatch", "death", "grab", "land", "showcase"] as const;
export type SoundCue = typeof soundCues[number];
export interface SoundNote {
  wave: "sine" | "triangle" | "square" | "sawtooth" | "noise";
  from: number;
  to: number;
  seconds: number;
  offset?: number;
  attack?: number;
  gain: number;
}
export interface SoundSettings {
  volume: number;
  maxVoices: number;
  cues: Record<SoundCue, { spacing: number; notes: SoundNote[] }>;
  evolution: { gain: number; clip: string; revealOffsetSeconds: number };
}

export interface Settings {
  simulation: { ticksPerSecond: number; autosaveSeconds: number; backgroundUpdateSeconds: number };
  energy: { initial: number; eggCost: number; deathRefund: number; retirementRefund: number; recycleRefund: number };
  progression: {
    initialCapacity: number; levelsPerSlot: number; firstLevelXp: number; xpIncreasePerLevel: number;
    minimumEvolutionStage: number; discoveryXp: number; showcaseXp: number; evolutionXp: number;
  };
  showcase: { minimumStage: number };
  egg: { fallSeconds: number; hatchSeconds: number; dropHeight: number; initialDataMin: number; initialDataMax: number; rebirthByDefault: boolean };
  growth: {
    intervalSeconds: number; amount: number; baseDpScale: number;
    minimumDpGain: number; dpGainBonus: number; dataGainBonus: number;
  };
  movement: {
    speedMin: number; speedMax: number; turnSecondsMin: number; turnSecondsMax: number;
    bodyRadius: number; knockbackSpeed: number; knockbackSeconds: number;
  };
  food: {
    data: number; intakePerSecond: number; reach: number; cooldownSeconds: number; sprite: string; spriteSize: number;
    recycleScatter: { radius: number; height: number; seconds: number };
  };
  behavior: {
    perceptionRadius: number; threatRadius: number; recheckSeconds: number; randomTacticSeconds: number;
    tacticChance: Record<Tactic, number>; profiles: Record<string, Tactic | "random">;
  };
  field: { capacity: number; width: number; height: number; left: number; right: number; top: number; bottom: number };
  combat: { cooldownSeconds: number; lootMinDpRatio: number; lootMaxDpRatio: number; attributes: Record<string, Attribute> };
  evolution: { durationSeconds: number; targetDpCosts: TargetDpCost[]; stages: Record<string, EvolutionRule> };
  sound: SoundSettings;
  presentation: {
    spriteSize: number; spriteSourceFacing: "left" | "right"; spriteVisibleSizeByStage: Record<string, number>;
    animationSeconds: number; effectSeconds: number; energyToastSeconds: number; recentEvents: number; eggColors: string[];
    effects: { lootSeconds: number; deathSeconds: number; rebirthSeconds: number };
  };
}

export interface Form {
  id: string;
  name: string;
  stage: number;
  stageName: string;
  dp: number | null;
  attribute: string | null;
  eggWeight?: number;
  artProvider?: string;
  frames: string[];
  evolutions: string[];
  skills: { name: string; fx: number; v: string }[];
}

interface Catalog {
  version: 1;
  species: Form[];
}

export interface DigimonProfile {
  level: string;
  type: string;
  attribute: string;
  moves: string[];
  summary: string;
  source: string | null;
}

export interface GameConfig {
  settings: Settings;
  forms: ReadonlyMap<string, Form>;
  eggs: readonly [id: string, weight: number][];
}

export function isLocalSpritePath(path: unknown): path is string {
  return typeof path === "string" && /^(?:[\w-]+\/)+[\w-]+\.png$/.test(path);
}

export function createConfig(settings: Settings, catalog: Catalog): GameConfig {
  const invalid = (name: string): never => { throw new Error(`游戏配置无效：${name}`); };
  const positive = (num: number) => Number.isFinite(num) && num > 0;
  const count = (num: number) => Number.isSafeInteger(num) && num >= 0;
  const { simulation, energy, progression, showcase, egg, growth, field, movement, food, behavior, combat, evolution, presentation, sound } = settings;
  for (const [name, section] of Object.entries({ simulation, energy, progression, showcase, egg, growth, field, movement, food, behavior, combat, evolution, presentation })) {
    if (!section) invalid(name);
  }
  if (!count(simulation.ticksPerSecond) || !positive(simulation.ticksPerSecond)
    || !positive(simulation.autosaveSeconds) || !positive(simulation.backgroundUpdateSeconds)) invalid("simulation");
  if (!Object.values(energy).every(count) || !count(energy.recycleRefund) || !positive(energy.eggCost)
    || energy.initial < energy.eggCost || energy.initial > field.capacity || energy.retirementRefund > energy.eggCost) invalid("energy");
  if (![progression.initialCapacity, progression.levelsPerSlot, progression.firstLevelXp, progression.xpIncreasePerLevel,
    progression.minimumEvolutionStage, progression.discoveryXp, progression.showcaseXp, progression.evolutionXp]
    .every(value => count(value) && value > 0) || progression.initialCapacity > field.capacity
    || progression.discoveryXp <= progression.showcaseXp || progression.showcaseXp <= progression.evolutionXp) invalid("progression");
  if (!count(showcase.minimumStage) || !positive(showcase.minimumStage)) invalid("showcase.minimumStage");
  if (!positive(egg.fallSeconds) || !positive(egg.hatchSeconds) || !positive(egg.dropHeight)
    || typeof egg.rebirthByDefault !== "boolean" || !count(egg.initialDataMin) || !count(egg.initialDataMax) || egg.initialDataMax < egg.initialDataMin) invalid("egg");
  if (!positive(growth.intervalSeconds) || !count(growth.amount) || !positive(growth.amount)
    || !count(growth.baseDpScale) || !positive(growth.baseDpScale)
    || ![growth.minimumDpGain, growth.dpGainBonus, growth.dataGainBonus].every(count)) invalid("growth");
  if (!Object.values(movement).every(positive) || movement.speedMax < movement.speedMin || movement.turnSecondsMax < movement.turnSecondsMin) invalid("movement");
  if (!count(food.data) || !positive(food.data) || !count(food.intakePerSecond) || !positive(food.intakePerSecond)
    || !positive(food.reach) || !positive(food.cooldownSeconds) || !positive(food.spriteSize) || !isLocalSpritePath(food.sprite)
    || !food.recycleScatter || ![food.recycleScatter.radius, food.recycleScatter.height, food.recycleScatter.seconds].every(positive)) invalid("food");
  if (!positive(behavior.perceptionRadius) || !positive(behavior.threatRadius) || !positive(behavior.recheckSeconds) || !positive(behavior.randomTacticSeconds)
    || behavior.threatRadius > behavior.perceptionRadius || food.reach > behavior.perceptionRadius
    || !behavior.tacticChance || !behavior.profiles) invalid("behavior");
  if (movementTactics.some(tactic => !Number.isFinite(behavior.tacticChance[tactic]) || behavior.tacticChance[tactic] < 0 || behavior.tacticChance[tactic] > 1)
    || Object.entries(behavior.profiles).some(([attribute, tactic]) =>
      !Object.hasOwn(combat.attributes, attribute) || (tactic !== "random" && !movementTactics.includes(tactic)))) invalid("behavior");
  const diameter = movement.bodyRadius * 2;
  if (!count(field.capacity) || !positive(field.capacity) || !positive(field.width) || !positive(field.height) || field.left < 0 || field.top < 0
    || field.right > field.width || field.bottom > field.height
    || field.right - field.left <= diameter || field.bottom - field.top <= diameter) invalid("field");
  if (!positive(combat.cooldownSeconds) || !positive(combat.lootMinDpRatio)
    || !positive(combat.lootMaxDpRatio) || combat.lootMaxDpRatio < combat.lootMinDpRatio) invalid("combat");
  if (!positive(evolution.durationSeconds)) invalid("evolution.durationSeconds");
  const curve = evolution.targetDpCosts;
  if (!Array.isArray(curve) || curve.length < 2 || curve[0]?.dp !== 0
    || curve.some((point, index) => !point || !count(point.dp) || !count(point.cost)
      || (index > 0 && (point.dp <= curve[index - 1].dp || point.cost <= curve[index - 1].cost)))) {
    invalid("evolution.targetDpCosts");
  }
  if (!positive(presentation.spriteSize) || !["left", "right"].includes(presentation.spriteSourceFacing)
    || !presentation.spriteVisibleSizeByStage || !Object.values(presentation.spriteVisibleSizeByStage).every(positive)
    || !positive(presentation.animationSeconds) || !positive(presentation.effectSeconds) || !positive(presentation.energyToastSeconds)
    || !count(presentation.recentEvents) || !presentation.eggColors.length
    || !positive(presentation.effects?.lootSeconds) || !positive(presentation.effects?.deathSeconds)
    || !positive(presentation.effects?.rebirthSeconds)) invalid("presentation");
  if (!sound || !Number.isFinite(sound.volume) || sound.volume < 0 || sound.volume > 1
    || !count(sound.maxVoices) || sound.maxVoices < 1 || !sound.cues) invalid("sound");
  for (const key of soundCues) {
    const cue = sound.cues[key];
    if (!cue || !positive(cue.spacing) || !Array.isArray(cue.notes) || !cue.notes.length || cue.notes.length > sound.maxVoices
      || cue.notes.some(note => !note || !["sine", "triangle", "square", "sawtooth", "noise"].includes(note.wave)
        || !positive(note.from) || !positive(note.to) || !positive(note.seconds) || !positive(note.gain) || note.gain > 1
        || !Number.isFinite(note.offset ?? 0) || (note.offset ?? 0) < 0 || (note.attack !== undefined && !positive(note.attack)))) invalid(`sound.cues.${key}`);
  }
  const evolutionSound = sound.evolution;
  if (!evolutionSound || !positive(evolutionSound.gain) || evolutionSound.gain > 1
    || !positive(evolutionSound.revealOffsetSeconds)
    || typeof evolutionSound.clip !== "string" || !/^audio\/[\w-]+\.wav$/.test(evolutionSound.clip)) invalid("sound.evolution");
  if (soundCues.some(key => sound.cues[key].notes.length + 1 > sound.maxVoices)) invalid("sound.maxVoices");
  for (const [key, attr] of Object.entries(combat.attributes)) {
    if (!attr.label || !attr.color || !positive(attr.lossMultiplier)
      || attr.beats.some(target => target === key || !Object.hasOwn(combat.attributes, target)
        || combat.attributes[target].beats.includes(key))) invalid(`combat.attributes.${key}`);
  }
  for (const [key, rule] of Object.entries(evolution.stages)) {
    const valid = rule.trigger === "growth" ? count(rule.threshold) && count(rule.cost) && rule.cost <= rule.threshold
      : rule.trigger === "win" && Number.isFinite(rule.chance) && rule.chance >= 0 && rule.chance <= 1;
    if (!valid) invalid(`evolution.stages.${key}`);
  }
  if (!catalog || catalog.version !== 1 || !Array.isArray(catalog.species)) invalid("catalog");
  const forms = new Map<string, Form>();
  const eggs: [string, number][] = [];
  for (const form of catalog.species) {
    if (!form || typeof form.id !== "string" || !form.id.trim()) invalid("catalog.species 缺少 ID");
    if (forms.has(form.id)) invalid(`catalog.species 重复 ID：${form.id}`);
    if (typeof form.name !== "string" || !form.name.trim() || typeof form.stageName !== "string" || !form.stageName.trim()
      || !count(form.stage) || !Array.isArray(form.frames) || !form.frames.length || !form.frames.every(isLocalSpritePath)
      || !Array.isArray(form.evolutions) || !Array.isArray(form.skills)) invalid(form.id);
    if (form.artProvider !== undefined && (typeof form.artProvider !== "string" || !form.artProvider.trim())) {
      invalid(`${form.id}.artProvider`);
    }
    if (form.eggWeight !== undefined) {
      if (!positive(form.eggWeight) || form.stage !== 1) invalid(`${form.id}.eggWeight 只用于幼年期 I`);
      eggs.push([form.id, form.eggWeight]);
    }
    forms.set(form.id, form);
  }
  if (!eggs.length) invalid("catalog.species 缺少孵化候选");
  for (const form of forms.values()) {
    if (form.evolutions.some(target => !forms.has(target)) || new Set(form.evolutions).size !== form.evolutions.length) invalid(`${form.id}.evolutions`);
    const baby = form.stage === 1 || form.stage === 2;
    if (baby !== (form.dp === null)) invalid(`${form.id}.dp`);
    if (form.dp === null ? form.attribute !== null : !count(form.dp) || !positive(form.dp)
      || !form.attribute || !Object.hasOwn(combat.attributes, form.attribute)) invalid(`${form.id}.dp / attribute`);
    if (baby && (!form.evolutions.length || form.evolutions.some(id => forms.get(id)?.stage !== form.stage + 1))) {
      invalid(`${form.id}.evolutions 幼年形态必须进化到下一阶段`);
    }
    if (form.evolutions.length && evolution.stages[form.stage]?.trigger !== (form.dp === null ? "growth" : "win")) invalid(`${form.id}.trigger`);
    if (form.dp !== null && form.evolutions.some(target => forms.get(target)?.dp === null)) invalid(`${form.id}.evolutions 缺少目标 DP`);
  }
  return { settings, forms, eggs };
}

export async function loadConfig() {
  const json = async <T>(path: string): Promise<T> => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`无法读取 ${path} (${response.status})`);
    return response.json() as Promise<T>;
  };
  const [settings, catalog, profiles] = await Promise.all([
    json<Settings>("./data/game.json"),
    json<Catalog>("./data/catalog.json"),
    json<Record<string, DigimonProfile>>("./data/digimon-profiles.json")
  ]);
  return { ...createConfig(settings, catalog), profiles };
}
