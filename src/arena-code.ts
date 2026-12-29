import { ARENA_SEATS, arenaEntry, arenaSeatBaselines, arenaSeatSkills, type ArenaBattle, type ArenaEntry } from "./arena.js";
import type { GameConfig } from "./config.js";
import type { ArenaConfig } from "./arena-skills.js";
import type { World } from "./world.js";

const ENTRY_PREFIX = "DD2-";
const BATTLE_PREFIX = "DA1-";
export const ARENA_CODE_MAX = 8192;

function encode(prefix: string, payload: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const ascii = Array.from(bytes, byte => String.fromCharCode(byte)).join("");
  return prefix + btoa(ascii).replaceAll("/", "_").replaceAll("+", "-").replace(/=+$/, "");
}

function decode(code: string) {
  const input = code.trim();
  const prefix = input.slice(0, 4);
  const encoded = input.slice(4);
  if (prefix === "DD1-") throw new Error("旧版对战码无法确认来源，请从展示栏的个体资料重新复制。");
  if (input.length > ARENA_CODE_MAX || ![ENTRY_PREFIX, BATTLE_PREFIX].includes(prefix) || !/^[\w-]+$/.test(encoded)) {
    throw new Error("请输入有效的对战码或比赛码。");
  }
  try {
    const ascii = atob(encoded.replaceAll("_", "/").replaceAll("-", "+"));
    const bytes = Uint8Array.from(ascii, char => char.charCodeAt(0));
    return { prefix, payload: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown };
  } catch {
    throw new Error("对战码不完整或无法读取。");
  }
}

function readEntry(config: GameConfig, entry: unknown) {
  if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "number" || typeof entry[2] !== "number") {
    throw new Error("参赛数码兽的数据无效。");
  }
  return arenaEntry(config, entry[0], entry[1], entry[2]);
}

// The reader reapplies the arena cap after recovering the original size from this value.
function pack({ formId, growthDp, data, pastureData }: ArenaEntry) { return [formId, growthDp, pastureData ?? data]; }

function rulesFingerprint(config: ArenaConfig, battle: ArenaBattle) {
  const { arena, combat, food, movement, simulation } = config.settings;
  const forms = battle.seats.map(seat => config.forms.get(seat.formId)!);
  const baselines = arenaSeatBaselines(config, battle.seats);
  // Keep existing single-stage codes readable.
  const stageDp = baselines.every(dp => dp === baselines[0]) ? baselines[0] : baselines;
  const source = JSON.stringify(["skill-battle-v3", arena, combat, food.data, food.reach, movement, simulation.ticksPerSecond,
    stageDp, forms.map((form, i) => [form.stage, form.dp, form.attribute, arenaSeatSkills(config, battle.seats[i]),
      ...(form.arenaPassive ? [form.arenaPassive] : [])])]);
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}

export function showcaseArenaEntry(world: World, id: number) {
  const entry = world.state.showcase.find(item => item.id === id);
  if (!entry || entry.dp === null) return;
  const base = world.config.forms.get(entry.formId)?.dp;
  if (base == null) return;
  return arenaEntry(world.config, entry.formId, Math.max(0, entry.dp - base), entry.data);
}

export function encodeArenaEntry(world: World, id: number) {
  const entry = showcaseArenaEntry(world, id);
  return entry && encode(ENTRY_PREFIX, pack(entry));
}

export function encodeArenaBattle(config: ArenaConfig, battle: ArenaBattle) {
  return encode(BATTLE_PREFIX, [battle.seed, battle.seats.map(seat => [...pack(seat), seat.bot]), rulesFingerprint(config, battle)]);
}

export function readArenaCode(config: ArenaConfig, code: string): { entry: ArenaEntry } | { battle: ArenaBattle } {
  const { prefix, payload } = decode(code);
  if (prefix === ENTRY_PREFIX) {
    if (!Array.isArray(payload) || payload.length !== 3) throw new Error("对战码格式无效。");
    return { entry: readEntry(config, payload) };
  }
  if (!Array.isArray(payload) || !Number.isSafeInteger(payload[0]) || payload[0] < 0 || payload[0] > 0xffffffff
    || !Array.isArray(payload[1]) || payload[1].length < 2 || payload[1].length > ARENA_SEATS) throw new Error("比赛阵容无效。");
  const battle: ArenaBattle = {
    seed: payload[0],
    seats: payload[1].map(seat => {
      if (!Array.isArray(seat) || seat.length !== 4 || typeof seat[3] !== "boolean") throw new Error("比赛阵容无效。");
      return { ...readEntry(config, seat), bot: seat[3] };
    })
  };
  const stages = new Set(battle.seats.filter(seat => !seat.bot).map(seat => config.forms.get(seat.formId)!.stage));
  if (battle.seats.some(seat => seat.bot && !stages.has(config.forms.get(seat.formId)!.stage))) {
    throw new Error("比赛阵容无效。");
  }
  if (payload[2] !== rulesFingerprint(config, battle)) throw new Error("比赛码与当前角斗场规则不一致。");
  return { battle };
}
