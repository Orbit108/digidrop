import { assetPath } from "./assets.js";
import { isArmor, type Armor } from "./armor.js";
import { withArenaSkills, type SkillOverride, type SkillTypes, type SkillEffects } from "./arena-skills.js";

export interface Attribute {
  label: string;
  color: string;
  beats: string[];
  lossMultiplier: number;
}

export type EvolutionRule = { trigger: "growth"; threshold: number; cost: number }
  | { trigger: "win"; chance: number; thresholdBonus: number };

export interface TargetDpCost { dp: number; cost: number }
interface JogressMaterial { formId: string }
interface JogressRecipe {
  materials: [JogressMaterial, JogressMaterial];
  allowSameStage?: boolean;
  firstData?: "greater" | "greaterOrEqual";
}

export interface JogressEvolution extends JogressRecipe {
  target: string;
}
export const movementTactics = ["forage", "huntLower", "duel"] as const;
export type Tactic = typeof movementTactics[number];

export const soundCues = ["blade", "shot", "volley", "charge", "pulse", "laser", "breath", "click", "toggle", "meat", "egg", "battle", "hatch", "death", "grab", "land", "showcase"] as const;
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
interface EvolutionSound {
  gain: number;
  clip: string;
  revealOffsetSeconds: number;
}
export interface SoundSettings {
  volume: number;
  music: { volume: number; clip: string; loopStart: number; loopSeconds: number };
  maxVoices: number;
  cues: Record<SoundCue, { spacing: number; notes: SoundNote[] }>;
  evolution: EvolutionSound;
  armorEvolution: EvolutionSound;
  jogressMusic: { clip: string };
}

export interface Settings {
  gm: { enabled: boolean; maxInitialData: number };
  simulation: { ticksPerSecond: number; autosaveSeconds: number; backgroundUpdateSeconds: number };
  energy: { initial: number; eggCost: number; deathRefund: number; retirementRefund: number; recycleRefund: number };
  progression: {
    initialCapacity: number; levelsPerSlot: number; firstLevelXp: number; xpIncreasePerLevel: number;
    minimumEvolutionStage: number; discoveryXp: number; showcaseXp: number; evolutionXp: number;
  };
  showcase: { minimumStage: number };
  rift: {
    intervalSeconds: number; chance: number; partySize: number; reward: number;
    dungeons: { armor: Armor; boss: string; weight: number; data: number; damageScale: number; cooldownRate?: number }[];
  };
  relic: { intervalSeconds: [number, number]; digSeconds: number; reward: number; riseSeconds: number };
  arena: {
    startingDataMin: number; dataCap: number;
    orbitDistance: number; turnSeconds: number;
    baseDpWeight: number; baseDpSwing: number; growthDpCap: number; growthDpScale: number;
    lootRatio: number; dpScale: number; maxDpSwing: number; damageVariance: number;
    advantage: number; disadvantage: number; freeAttack: number; freeDefense: number;
    secondaryDamage: number; heavyDamage: number; meleeGuard: number; singleSkillBonus: number;
    interruptedCostRatio: number;
    burnSeconds: number; burnRatio: number; slowSeconds: number; slowRatio: number; drainRatio: number;
    pushSeconds: number; pushSpeed: number; windForce: number;
    reactionSeconds: [number, number]; dodgeChance: number; dodgeCooldown: number;
    dodgeSeconds: number; dodgeSpeed: number; openingSeconds: [number, number];
    rangedSpacing: number; chaseBoost: number; pickupRadius: number;
    meatSeconds: [number, number]; proteinSeconds: [number, number]; itemLifetimeSeconds: number;
    proteinDp: number; proteinDurationSeconds: number;
    shrinkSeconds: number; suddenDeathSeconds: number; zoneDamagePerSecond: number;
  };
  egg: { fallSeconds: number; hatchSeconds: number; dropHeight: number; initialDataMin: number; initialDataMax: number; rebirthByDefault: boolean };
  growth: {
    intervalSeconds: number; amount: number; dataGainPercent: number; baseDpScale: number;
    minimumDpGain: number; dpGainBonus: number; dataGainBonus: number;
  };
  movement: {
    speedMin: number; speedMax: number; turnSecondsMin: number; turnSecondsMax: number;
    bodyRadius: number; knockbackSpeed: number; knockbackSeconds: number;
  };
  food: {
    data: number; intakePerSecond: number; juvenileIntakePercent: number;
    reach: number; cooldownSeconds: number; sprite: string; spriteSize: number;
    recycleScatter: { radius: number; height: number; seconds: number; maxPieces: number };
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
    effects: { lootSeconds: number; deathSeconds: number; rebirthSeconds: number;
      arena: { triangleSeconds: number; standSweepSeconds: number };
      jogress: { riseHeight: number; orbitTurns: number; riseShare: number; burstShare: number; endScale: number; fallSeconds: number } };
  };
}

interface SpriteGrowthBounds {
  maxScale: number;
  spriteWidth: number;
  spriteHeight: number;
  maxBodyRadius: number;
}

export type SpriteGrowth = SpriteGrowthBounds & (
  { dataAtMax: number; dataAtBase?: never; dataStepMultiplier?: never }
  | { dataAtBase: number; dataStepMultiplier: number; dataAtMax?: never }
);

export interface Form {
  id: string;
  name: string;
  stage: number;
  stageName: string;
  armor?: Armor;
  legacyArmorTargets?: string[];
  dp: number | null;
  attribute: string | null;
  eggWeight?: number;
  artProvider?: string;
  spriteGrowth?: SpriteGrowth;
  frames: string[];
  evolutions: string[];
  removedEvolutionSources?: string[];
  jogressEvolutions?: JogressRecipe[];
  arenaPassive?: { name: string; threshold: number; damageReduction: number; chargeSpeed: number };
  skills: { name: string; fx: number; v: string; arena?: SkillOverride }[];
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
  jogressEvolutions: readonly JogressEvolution[];
}

export function isLocalSpritePath(path: unknown): path is string {
  return typeof path === "string" && /^(?:[\w-]+\/)+[\w-]+\.png$/.test(path);
}

export function createConfig(settings: Settings, catalog: Catalog): GameConfig {
  const invalid = (name: string): never => { throw new Error(`游戏配置无效：${name}`); };
  const positive = (num: number) => Number.isFinite(num) && num > 0;
  const count = (num: number) => Number.isSafeInteger(num) && num >= 0;
  const { gm, simulation, energy, progression, showcase, egg, growth, field, movement, food, behavior, combat, evolution, presentation, sound } = settings;
  for (const [name, section] of Object.entries({ simulation, energy, progression, showcase, egg, growth, field, movement, food, behavior, combat, evolution, presentation })) {
    if (!section) invalid(name);
  }
  if (!gm || typeof gm.enabled !== "boolean" || !count(gm.maxInitialData)) invalid("gm");
  if (!count(simulation.ticksPerSecond) || !positive(simulation.ticksPerSecond)
    || !positive(simulation.autosaveSeconds) || !positive(simulation.backgroundUpdateSeconds)) invalid("simulation");
  if (!Object.values(energy).every(count) || !count(energy.recycleRefund) || !positive(energy.eggCost)
    || energy.initial < energy.eggCost || energy.initial > field.capacity || energy.retirementRefund > energy.eggCost) invalid("energy");
  if (![progression.initialCapacity, progression.levelsPerSlot, progression.firstLevelXp, progression.xpIncreasePerLevel,
    progression.minimumEvolutionStage, progression.discoveryXp, progression.showcaseXp, progression.evolutionXp]
    .every(value => count(value) && value > 0) || progression.initialCapacity > field.capacity
    || progression.discoveryXp <= progression.showcaseXp || progression.showcaseXp <= progression.evolutionXp) invalid("progression");
  if (!count(showcase.minimumStage) || !positive(showcase.minimumStage)) invalid("showcase.minimumStage");
  const arena = settings.arena;
  const spawnRange = (range: [number, number]) => Array.isArray(range) && range.length === 2
    && range.every(positive) && range[0] <= range[1];
  const relic = settings.relic;
  if (!relic || !spawnRange(relic.intervalSeconds) || !positive(relic.digSeconds) || !positive(relic.riseSeconds)
    || !count(relic.reward) || !positive(relic.reward)) invalid("relic");
  if (!arena || ![arena.startingDataMin, arena.dataCap, arena.baseDpSwing, arena.growthDpCap, arena.growthDpScale,
    arena.heavyDamage, arena.dpScale, arena.proteinDp, arena.zoneDamagePerSecond].every(value => count(value) && positive(value))
    || arena.startingDataMin > arena.dataCap
    || ![arena.baseDpWeight, arena.lootRatio, arena.secondaryDamage, arena.drainRatio, arena.burnRatio, arena.slowRatio,
      arena.dodgeChance, arena.rangedSpacing, arena.maxDpSwing, arena.damageVariance, arena.meleeGuard, arena.singleSkillBonus,
      arena.interruptedCostRatio]
      .every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    || !spawnRange(arena.reactionSeconds) || !spawnRange(arena.openingSeconds)
    || ![arena.advantage, arena.disadvantage, arena.freeAttack, arena.freeDefense, arena.burnSeconds,
      arena.slowSeconds, arena.pushSeconds, arena.pushSpeed, arena.windForce, arena.dodgeCooldown,
      arena.dodgeSeconds, arena.dodgeSpeed, arena.chaseBoost, arena.pickupRadius].every(positive)
    || !spawnRange(arena.meatSeconds) || !spawnRange(arena.proteinSeconds)
    || ![arena.orbitDistance, arena.turnSeconds, arena.itemLifetimeSeconds, arena.proteinDurationSeconds,
      arena.shrinkSeconds, arena.suddenDeathSeconds].every(positive)
    || arena.suddenDeathSeconds <= arena.shrinkSeconds) invalid("arena");
  if (!positive(egg.fallSeconds) || !positive(egg.hatchSeconds) || !positive(egg.dropHeight)
    || typeof egg.rebirthByDefault !== "boolean" || !count(egg.initialDataMin) || !count(egg.initialDataMax) || egg.initialDataMax < egg.initialDataMin) invalid("egg");
  if (!positive(growth.intervalSeconds) || !count(growth.amount) || !positive(growth.amount)
    || !count(growth.dataGainPercent) || !positive(growth.dataGainPercent)
    || !count(growth.baseDpScale) || !positive(growth.baseDpScale)
    || ![growth.minimumDpGain, growth.dpGainBonus, growth.dataGainBonus].every(count)) invalid("growth");
  if (!Object.values(movement).every(positive) || movement.speedMax < movement.speedMin || movement.turnSecondsMax < movement.turnSecondsMin) invalid("movement");
  if (!count(food.data) || !positive(food.data) || !count(food.intakePerSecond) || !positive(food.intakePerSecond)
    || !count(food.juvenileIntakePercent) || !positive(food.juvenileIntakePercent) || food.juvenileIntakePercent > 100
    || !positive(food.reach) || !positive(food.cooldownSeconds) || !positive(food.spriteSize) || !isLocalSpritePath(food.sprite)
    || !food.recycleScatter || !count(food.recycleScatter.maxPieces)
    || ![food.recycleScatter.radius, food.recycleScatter.height, food.recycleScatter.seconds].every(positive)) invalid("food");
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
    || !positive(presentation.effects?.arena?.triangleSeconds) || !positive(presentation.effects.arena.standSweepSeconds)
    || !positive(presentation.effects?.rebirthSeconds) || !positive(presentation.effects.jogress?.riseHeight)
    || !positive(presentation.effects.jogress?.orbitTurns) || !positive(presentation.effects.jogress?.fallSeconds)) invalid("presentation");
  const { riseShare, burstShare, endScale } = presentation.effects.jogress;
  if (!positive(riseShare) || !positive(burstShare) || riseShare + burstShare >= 1 || !positive(endScale) || endScale > 1) {
    invalid("presentation.effects.jogress");
  }
  if (!sound || !Number.isFinite(sound.volume) || sound.volume < 0 || sound.volume > 1
    || !count(sound.maxVoices) || sound.maxVoices < 1 || !sound.cues) invalid("sound");
  for (const key of soundCues) {
    const cue = sound.cues[key];
    if (!cue || !positive(cue.spacing) || !Array.isArray(cue.notes) || !cue.notes.length || cue.notes.length > sound.maxVoices
      || cue.notes.some(note => !note || !["sine", "triangle", "square", "sawtooth", "noise"].includes(note.wave)
        || !positive(note.from) || !positive(note.to) || !positive(note.seconds) || !positive(note.gain) || note.gain > 1
        || !Number.isFinite(note.offset ?? 0) || (note.offset ?? 0) < 0 || (note.attack !== undefined && !positive(note.attack)))) invalid(`sound.cues.${key}`);
  }
  if (!sound.music || !Number.isFinite(sound.music.volume) || sound.music.volume < 0 || sound.music.volume > 1
    || !Number.isFinite(sound.music.loopStart) || sound.music.loopStart < 0 || !positive(sound.music.loopSeconds)
    || typeof sound.music.clip !== "string" || !/^audio\/[\w-]+\.(?:mp3|wav)$/.test(sound.music.clip)) invalid("sound.music");
  for (const track of ["evolution", "armorEvolution"] as const) {
    const effect = sound[track];
    if (!effect || !positive(effect.gain) || effect.gain > 1 || !positive(effect.revealOffsetSeconds)
      || typeof effect.clip !== "string" || !/^audio\/[\w-]+\.(?:flac|wav)$/.test(effect.clip)) invalid(`sound.${track}`);
  }
  if (typeof sound.jogressMusic?.clip !== "string" || !/^audio\/[\w-]+\.(?:mp3|wav)$/.test(sound.jogressMusic.clip)) invalid("sound.jogressMusic");
  if (soundCues.some(key => sound.cues[key].notes.length + 1 > sound.maxVoices)) invalid("sound.maxVoices");
  for (const [key, attr] of Object.entries(combat.attributes)) {
    if (!attr.label || !attr.color || !positive(attr.lossMultiplier)
      || attr.beats.some(target => target === key || !Object.hasOwn(combat.attributes, target)
        || combat.attributes[target].beats.includes(key))) invalid(`combat.attributes.${key}`);
  }
  for (const [key, rule] of Object.entries(evolution.stages)) {
    const valid = rule.trigger === "growth" ? count(rule.threshold) && count(rule.cost) && rule.cost <= rule.threshold
      : rule.trigger === "win" && count(rule.thresholdBonus) && Number.isFinite(rule.chance) && rule.chance >= 0 && rule.chance <= 1;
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
    const spriteGrowth = form.spriteGrowth;
    if (spriteGrowth !== undefined) {
      const path = `${form.id}.spriteGrowth`;
      if (!spriteGrowth || !Number.isFinite(spriteGrowth.maxScale) || spriteGrowth.maxScale < 1
        || !positive(spriteGrowth.spriteWidth) || !positive(spriteGrowth.spriteHeight)
        || !Number.isFinite(spriteGrowth.maxBodyRadius) || spriteGrowth.maxBodyRadius < movement.bodyRadius) invalid(path);
      const { dataAtBase, dataAtMax, dataStepMultiplier, maxScale } = spriteGrowth;
      if (dataAtBase === undefined) {
        if (dataStepMultiplier !== undefined || !count(dataAtMax) || !positive(dataAtMax)) invalid(`${path}.dataAtMax`);
      } else if (dataAtMax !== undefined || !count(dataAtBase) || !positive(dataAtBase) || !count(maxScale) || maxScale < 2
        || !Number.isFinite(dataStepMultiplier) || dataStepMultiplier <= 1
        || dataAtBase * dataStepMultiplier ** (maxScale - 1) > Number.MAX_SAFE_INTEGER) {
        invalid(`${path}.dataAtBase / dataStepMultiplier`);
      }
    }
    if (form.eggWeight !== undefined) {
      if (!positive(form.eggWeight) || form.stage !== 1) invalid(`${form.id}.eggWeight 只用于幼年期 I`);
      eggs.push([form.id, form.eggWeight]);
    }
    if (form.stageName === "装甲体" ? !isArmor(form.armor) : form.armor !== undefined) invalid(`${form.id}.armor`);
    forms.set(form.id, form);
  }
  if (!eggs.length) invalid("catalog.species 缺少孵化候选");
  for (const form of forms.values()) {
    if (form.evolutions.some(target => !forms.has(target)) || new Set(form.evolutions).size !== form.evolutions.length) invalid(`${form.id}.evolutions`);
    if (form.armor && form.evolutions.length) invalid(`${form.id}.装甲体不能继续进化`);
    if (form.legacyArmorTargets !== undefined && (!form.armor || !Array.isArray(form.legacyArmorTargets)
      || form.legacyArmorTargets.some(id => id === form.id || !forms.has(id)))) invalid(`${form.id}.legacyArmorTargets`);
    const armors = form.evolutions.flatMap(id => forms.get(id)!.armor ?? []);
    if (new Set(armors).size !== armors.length) invalid(`${form.id}.装甲进化重复`);
    const baby = form.stage === 1 || form.stage === 2;
    if (baby !== (form.dp === null)) invalid(`${form.id}.dp`);
    if (form.dp === null ? form.attribute !== null : !count(form.dp) || !positive(form.dp)
      || !form.attribute || !Object.hasOwn(combat.attributes, form.attribute)) invalid(`${form.id}.dp / attribute`);
    if (baby && (!form.evolutions.length || form.evolutions.some(id => forms.get(id)?.stage !== form.stage + 1))) {
      invalid(`${form.id}.evolutions 幼年形态必须进化到下一阶段`);
    }
    if (form.evolutions.length && evolution.stages[form.stage]?.trigger !== (form.dp === null ? "growth" : "win")) invalid(`${form.id}.trigger`);
    if (form.dp !== null && form.evolutions.some(target => forms.get(target)?.dp === null)) invalid(`${form.id}.evolutions 缺少目标 DP`);
    const removedSources = form.removedEvolutionSources;
    if (removedSources !== undefined && (baby || !Array.isArray(removedSources) || removedSources.some(id => {
      const source = forms.get(id);
      // A reversed route may have been retired in both directions in successive releases.
      return !source || source === form || source.dp === null || source.evolutions.includes(form.id)
        || (source.stage > form.stage && !form.evolutions.includes(id) && !source.removedEvolutionSources?.includes(form.id));
    }))) invalid(`${form.id}.removedEvolutionSources`);
  }
  const jogressEvolutions: JogressEvolution[] = [];
  const routesByPair = new Map<string, JogressEvolution[]>();
  for (const target of forms.values()) {
    const recipes = target.jogressEvolutions;
    if (recipes === undefined) continue;
    const path = `${target.id}.jogressEvolutions`;
    if (!Array.isArray(recipes)) invalid(path);
    if (!recipes.length) continue;
    if (target.dp === null) return invalid(path);
    const validateMaterial = (material: JogressMaterial, allowSameStage = false): JogressMaterial => {
      const source = material && forms.get(material.formId);
      if (!source || source.armor || source.dp === null || source.id === target.id || source.stage > target.stage
        || (source.stage === target.stage && !allowSameStage) || source.evolutions.includes(target.id)) return invalid(path);
      return { formId: source.id };
    };
    for (const recipe of recipes) {
      if (!recipe || !Array.isArray(recipe.materials) || recipe.materials.length !== 2) invalid(path);
      const { allowSameStage } = recipe;
      if (allowSameStage !== undefined && typeof allowSameStage !== "boolean") invalid(`${path}.allowSameStage`);
      const first = validateMaterial(recipe.materials[0], allowSameStage);
      const second = validateMaterial(recipe.materials[1], allowSameStage);
      const pair = JSON.stringify([first.formId, second.formId].sort());
      const { firstData } = recipe;
      if (firstData !== undefined && (first.formId === second.formId
        || (firstData !== "greater" && firstData !== "greaterOrEqual"))) invalid(`${path}.firstData`);
      const previous = routesByPair.get(pair) ?? [];
      // 同一对搭档只能按相反的主导方分流，平局恰好归入其中一条路线。
      if (previous.some(route => route.target === target.id || !route.firstData || !firstData
        || route.materials[0].formId === first.formId || route.firstData === firstData)) {
        invalid(`${path} 重复路线或资料条件冲突`);
      }
      const route: JogressEvolution = { materials: [first, second], target: target.id, firstData, allowSameStage };
      routesByPair.set(pair, [...previous, route]);
      jogressEvolutions.push(route);
    }
  }
  const rift = settings.rift;
  if (!rift || !positive(rift.intervalSeconds) || !Number.isFinite(rift.chance) || rift.chance < 0 || rift.chance > 1
    || !count(rift.partySize) || rift.partySize < 1 || rift.partySize > Math.min(7, field.capacity)
    || !count(rift.reward) || !Array.isArray(rift.dungeons) || !rift.dungeons.length) invalid("rift");
  const drops = new Set<Armor>();
  for (const dungeon of rift.dungeons) {
    if (!dungeon || !isArmor(dungeon.armor) || drops.has(dungeon.armor) || forms.get(dungeon.boss)?.armor !== dungeon.armor
      || !positive(dungeon.weight) || !positive(dungeon.damageScale)
      || (dungeon.cooldownRate !== undefined && !positive(dungeon.cooldownRate))
      || !count(dungeon.data) || !positive(dungeon.data)) {
      invalid("rift.dungeons");
    }
    drops.add(dungeon.armor);
  }
  return { settings, forms, eggs, jogressEvolutions };
}

export async function loadConfig() {
  const json = async <T>(path: string): Promise<T> => {
    const response = await fetch(assetPath(path));
    if (!response.ok) throw new Error(`无法读取 ${path} (${response.status})`);
    return response.json() as Promise<T>;
  };
  const [settings, catalog, profiles, types, effects] = await Promise.all([
    json<Settings>("./data/game.json"),
    json<Catalog>("./data/catalog.json"),
    json<Record<string, DigimonProfile>>("./data/digimon-profiles.json"),
    json<SkillTypes>("./data/arenaSkillTypes.json"),
    json<SkillEffects>("./data/arenaSkillEffects.json")
  ]);
  return { ...withArenaSkills(createConfig(settings, catalog), types, effects), profiles };
}
