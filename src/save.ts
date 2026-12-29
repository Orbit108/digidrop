import { isLocalSpritePath, movementTactics, type GameConfig } from "./config.js";
import { restoreDestiny } from "./destiny.js";
import { previousForm } from "./rift.js";
import { isArmor } from "./armor.js";
import { evolutionRequirement, matchesJogress, thresholdForTargetDp } from "./evolution.js";
import type { Creature, Entity, EvolutionHistory, FormPortrait, ShowcaseEntry, Snapshot } from "./world.js";

export const SAVE_KEY = "digidrop.save";

// Only targets covered by the original single-to-jogress save migration can finish solo.
const legacyJointTargets = new Set(["Paildramon", "Dinobeemon", "Shakkoumon", "Silphymon", "Examon", "Omegamon"]);

type FixedDpCreature = Omit<Creature, "dpBonus">;
type PreviousSnapshot = Omit<Snapshot, "version" | "experience" | "capacityFloor"> & { version: 6 };
type FixedDpSnapshot = Omit<PreviousSnapshot, "version" | "entities"> & {
  version: 5;
  entities: (Exclude<Entity, Creature> | FixedDpCreature)[];
};
type DiscoverySnapshot = Omit<FixedDpSnapshot, "version"> & { version: 4 };
type HistorySnapshot = Omit<DiscoverySnapshot, "version" | "discovered"> & { version: 3 };
type LegacySnapshot = Omit<HistorySnapshot, "version" | "entities" | "showcase"> & {
  version: 1 | 2;
  entities: (Exclude<Entity, Creature> | Omit<FixedDpCreature, "history">)[];
  showcase?: Omit<ShowcaseEntry, "history">[];
};

function validPortrait(value: FormPortrait) {
  return value && typeof value.formId === "string" && typeof value.name === "string"
    && isLocalSpritePath(value.frame);
}

function validHistory(value: EvolutionHistory): boolean {
  return value && typeof value.complete === "boolean" && Array.isArray(value.ancestors)
    && value.ancestors.every(validPortrait) && (value.jogress === undefined || (Array.isArray(value.jogress)
      && value.jogress.every(merge => merge && Number.isSafeInteger(merge.sourceIndex) && merge.sourceIndex >= 0
        && merge.sourceIndex < value.ancestors.length && validPortrait(merge.partner) && validHistory(merge.history))));
}

export function decodeSave(input: string, config: GameConfig): Snapshot {
  const stored = JSON.parse(input) as Snapshot | PreviousSnapshot | FixedDpSnapshot | DiscoverySnapshot | HistorySnapshot | LegacySnapshot;
  if (!stored || ![1, 2, 3, 4, 5, 6, 7].includes(stored.version) || !Array.isArray(stored.entities)
    || (stored.version !== 1 && !Array.isArray(stored.showcase))) throw new Error("无法识别存档");
  const withHistory = stored.version === 3 || stored.version === 4 || stored.version === 5 || stored.version === 6 || stored.version === 7 ? stored : {
    ...stored,
    version: 3 as const,
    entities: stored.entities.map(entity => entity.kind === "egg" ? entity : {
      ...entity,
      history: { complete: config.forms.get(entity.formId)?.dp === null, ancestors: [] }
    }),
    showcase: stored.version === 1 ? [] : stored.showcase!.map(entry => ({
      ...entry, history: { complete: false, ancestors: [] }
    }))
  };
  const withDp: Snapshot | PreviousSnapshot = withHistory.version === 6 || withHistory.version === 7 ? withHistory : {
    ...withHistory,
    version: 6,
    discovered: withHistory.version === 3 ? [] : withHistory.discovered,
    entities: withHistory.entities.map(entity => entity.kind === "creature" ? { ...entity, dpBonus: 0 } : entity)
  };
  const state: Snapshot = withDp.version === 7 ? withDp : {
    ...withDp,
    version: 7,
    experience: 0,
    capacityFloor: Math.min(config.settings.field.capacity, withDp.entities.length + withDp.energy)
  };
  const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const legacy = stored.version < 6;
  const validData = (value: number) => legacy
    ? Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
    : isCount(value);
  const scalars = [state.tick, state.nextId, state.seed, state.energy, state.nextMeatDropAt ?? 0, state.experience, state.capacityFloor];
  if (state.tickRate !== config.settings.simulation.ticksPerSecond ||
    !scalars.every(isCount) || (state.rebirthOnDefeat !== undefined && typeof state.rebirthOnDefeat !== "boolean") || !Array.isArray(state.events) ||
    !Array.isArray(state.discovered) || state.discovered.some(id => typeof id !== "string" || !id)
    || new Set(state.discovered).size !== state.discovered.length ||
    !Array.isArray(state.contacts) || !state.contacts.every(value => typeof value === "string") ||
    !state.stats || ![state.stats.hatched, state.stats.battles, state.stats.retired].every(isCount)) {
    throw new Error("无法识别存档");
  }
  const ids = new Set<number>();
  const site = state.relic;
  const { field } = config.settings;
  if (state.nextRelicAt !== undefined && (!isCount(state.nextRelicAt) || site !== undefined)
    || site !== undefined && (!site || !isArmor(site.armor) || ![site.x, site.y].every(Number.isFinite)
      || site.x < field.left || site.x > field.right || site.y < field.top || site.y > field.bottom
      || !isCount(site.work) || !Array.isArray(site.participants) || site.participants.length > site.work
      || site.participants.some(id => !isCount(id) || id >= state.nextId)
      || new Set(site.participants).size !== site.participants.length
      || site.droppedAt !== undefined && (!isCount(site.droppedAt) || site.droppedAt > state.tick))) {
    throw new Error("存档内的遗迹无效");
  }
  if (state.rift !== undefined) {
    if (!isArmor(state.rift) || state.riftExpiresAt !== undefined && !isCount(state.riftExpiresAt)) {
      throw new Error("存档内的试炼无效");
    }
    // A retired dungeon should not block loading the rest of the pasture.
    if (!config.settings.rift.dungeons.some(d => d.armor === state.rift)
      || state.riftExpiresAt !== undefined && state.riftExpiresAt <= Date.now()) delete state.rift;
  }
  if (!state.rift) delete state.riftExpiresAt;
  const stock = state.armorStock;
  if (stock !== undefined && (!stock || typeof stock !== "object" || Array.isArray(stock)
    || Object.entries(stock).some(([name, amount]) => !isArmor(name) || !isCount(amount)))) {
    throw new Error("存档内的装甲收藏无效");
  }
  const jogressParticipants = new Map<number, Creature>();
  for (const body of state.entities) {
    const form = config.forms.get(body.formId);
    if (!form || !isCount(body.id) || body.id >= state.nextId || ids.has(body.id)
      || !isCount(body.bornAt) || ![body.x, body.y].every(Number.isFinite)) throw new Error("存档内的个体无效");
    ids.add(body.id);
    if (body.kind === "egg") {
      if (stored.version < 5 && form.stage === 2) {
        const earlier = config.eggs.find(([id]) => config.forms.get(id)!.evolutions.includes(form.id));
        body.formId = (earlier ?? config.eggs[0])[0];
      }
      if (config.forms.get(body.formId)?.stage !== 1 || typeof body.color !== "string" || !isCount(body.landAt) || !isCount(body.hatchAt)) {
        throw new Error("存档内的数码蛋无效");
      }
    } else if (body.kind === "creature") {
      let cancelledTargetDp: number | undefined;
      if (stored.version < 5 && form.stage === 1 && body.target && config.forms.get(body.target.id)?.stage === 3) {
        const previousTargetId = body.target.id;
        body.target.id = form.evolutions.find(id => config.forms.get(id)!.evolutions.includes(previousTargetId)) ?? form.evolutions[0];
      }
      if (body.target !== null) {
        const target = config.forms.get(body.target.id);
        const jogress = body.target.jogress;
        const armor = body.target.armor;
        // Only already locked targets in an old save may leave an armor form.
        const soloRoute = form.evolutions.includes(body.target.id) || form.legacyArmorTargets?.includes(body.target.id);
        // A paid solo evolution in an older save has no armor prelude.
        if (armor !== undefined && (!armor || jogress !== undefined || !isArmor(armor.name)
          || target?.armor !== armor.name || !soloRoute
          || !isCount(armor.startsAt) || !isCount(armor.wrapsAt) || armor.startsAt > state.tick
          || armor.startsAt >= armor.wrapsAt || armor.wrapsAt >= body.target.completesAt
          || body.target.completesAt <= state.tick)) throw new Error("存档内的装甲进化无效");
        const removedRoute = target?.removedEvolutionSources?.includes(form.id);
        // Older saves may already have paid for a direct route converted to a joint evolution.
        const convertedRoute = !form.armor && form.dp !== null && target && target.stage > form.stage && legacyJointTargets.has(target.id)
          && config.jogressEvolutions.some(recipe => recipe.target === target.id);
        if (!target || !isCount(body.target.completesAt) || (jogress === undefined
          ? !soloRoute && !convertedRoute && !removedRoute
          : !jogress || form.dp === null || !isCount(jogress.partnerId) || jogress.partnerId === body.id
            || !isCount(jogress.startsAt) || jogress.startsAt >= body.target.completesAt
            || (jogress.startsAt > state.tick && jogress.startsAt !== body.nextTurn)
            || body.target.completesAt <= state.tick)) {
          throw new Error("存档内的进化状态无效");
        }
        if (jogress) jogressParticipants.set(body.id, body);
        else if (removedRoute) cancelledTargetDp = target.dp!;
      }
      const landing = body.landing;
      if (landing !== undefined && (!landing || body.target !== null || form.dp === null
        || !isCount(landing.startsAt) || !isCount(landing.landsAt) || landing.startsAt > state.tick || landing.landsAt <= state.tick
        || !Number.isFinite(landing.height) || landing.height <= 0)) throw new Error("存档内的联展落地状态无效");
      if (!validData(body.data) || !isCount(body.dpBonus) || (form.dp === null && body.dpBonus > 0)
        || (body.showcased !== undefined && typeof body.showcased !== "boolean")
        || (body.favorite !== undefined && typeof body.favorite !== "boolean")
        || !Number.isSafeInteger((form.dp ?? 0) + body.dpBonus) || ![body.vx, body.vy, body.facing].every(Number.isFinite)
        || ![body.nextGrowth, body.nextTurn, body.coolUntil].every(isCount)
        || (body.tactic !== undefined && (!body.tactic || !movementTactics.includes(body.tactic.kind) || !isCount(body.tactic.until)))
        || !validHistory(body.history)) {
        throw new Error("存档内的数码兽无效");
      }
      if (legacy) body.data = Math.round(body.data);
      if (cancelledTargetDp !== undefined) {
        const threshold = thresholdForTargetDp(cancelledTargetDp, config.settings.evolution.targetDpCosts);
        const { cost } = evolutionRequirement(threshold, 0);
        body.data = Math.min(Number.MAX_SAFE_INTEGER, body.data + cost);
        body.target = null;
      }
    } else throw new Error("存档内的个体类型无效");
  }
  if (state.destiny !== undefined) {
    if (state.rift !== "命运") delete state.destiny;
    else {
      const run = state.destiny && restoreDestiny(state.destiny);
      if (!run || !run.ids.every(id => state.entities.some(f => f.id === id && f.kind === "creature"
        && !f.target && !f.landing && /^(成长期|成熟期)/.test(config.forms.get(f.formId)!.stageName)
        && previousForm(config, f)))) throw new Error("存档内的命运试炼无效");
      state.destiny = run;
    }
  }
  for (const body of jogressParticipants.values()) {
    const { id, completesAt, jogress } = body.target!;
    const partner = jogressParticipants.get(jogress!.partnerId);
    const other = partner?.target;
    // Before armor became terminal these pairs had no data condition.
    const oldPartner = id === "Dinobeemon" ? "Shadramon" : id === "Paildramon" ? "Stingmon" : undefined;
    const legacyPair = oldPartner && ((body.formId === oldPartner && partner?.formId === "XV-mon")
      || (body.formId === "XV-mon" && partner?.formId === oldPartner));
    if (other?.jogress?.partnerId !== body.id || other.id !== id || other.completesAt !== completesAt
      || other.jogress.startsAt !== jogress!.startsAt || (!legacyPair && !config.jogressEvolutions.some(recipe =>
        recipe.target === id && matchesJogress(recipe, body, partner!)))) {
      throw new Error("存档内的联展搭档无效");
    }
  }
  for (const entry of state.showcase) {
    if (!validPortrait(entry) || !isCount(entry.id) || entry.id >= state.nextId || ids.has(entry.id)
      || typeof entry.stageName !== "string" || !validHistory(entry.history)
      || (entry.favorite !== undefined && typeof entry.favorite !== "boolean")
      || (entry.dp !== null && (!validData(entry.dp) || entry.dp <= 0))
      || !validData(entry.data)) throw new Error("存档内的展示个体无效");
    if (legacy) {
      entry.data = Math.round(entry.data);
      if (entry.dp !== null) entry.dp = Math.max(1, Math.round(entry.dp));
    }
    ids.add(entry.id);
  }
  if (state.meat !== undefined && !Array.isArray(state.meat)) throw new Error("存档内的肉块无效");
  for (const item of state.meat ?? []) {
    if (!item || !isCount(item.id) || item.id >= state.nextId || ids.has(item.id)
      || !isCount(item.data) || item.data === 0 || ![item.x, item.y].every(Number.isFinite)) {
      throw new Error("存档内的肉块无效");
    }
    const flight = item.flight;
    if (flight !== undefined && (!flight?.from || (flight.kind !== undefined && flight.kind !== "drop")
      || ![flight.from.x, flight.from.y].every(Number.isFinite)
      || !isCount(flight.startsAt) || !isCount(flight.landsAt) || flight.startsAt > state.tick || flight.landsAt <= flight.startsAt)) {
      throw new Error("存档内的肉块落地状态无效");
    }
    ids.add(item.id);
  }
  for (const event of state.events) {
    if (!event || !isCount(event.id) || !isCount(event.tick) || typeof event.text !== "string"
      || (event.subjects !== undefined && !Array.isArray(event.subjects))) throw new Error("存档内的日志无效");
    let previousEnd = 0;
    for (const subject of event.subjects ?? []) {
      if (!subject || !isCount(subject.id) || subject.id >= state.nextId || typeof subject.favorite !== "boolean"
        || !isCount(subject.end) || subject.end <= previousEnd || subject.end > event.text.length) {
        throw new Error("存档内的日志个体无效");
      }
      previousEnd = subject.end;
    }
  }
  if (stored.version < 4) {
    const known = new Set<string>();
    for (const entry of [...state.entities.filter((entity): entity is Creature => entity.kind === "creature"), ...state.showcase]) {
      known.add(entry.formId);
      for (const ancestor of entry.history.ancestors) known.add(ancestor.formId);
    }
    state.discovered = [...known];
  }
  return state;
}
