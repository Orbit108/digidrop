import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ARENA_SEATS, ArenaMatch, arenaEntry, arenaFloor, prepareArenaBattle } from "../.build/js/arena.js";
import { encodeArenaBattle, encodeArenaEntry, readArenaCode, showcaseArenaEntry } from "../.build/js/arena-code.js";
import { World } from "../.build/js/world.js";
import { createConfig } from "../.build/js/config.js";
import { arenaPosition, hazardPhase, pickArenaFighter } from "../.build/js/arena-view.js";
import { dragonFlight } from "../.build/js/arena-effects.js";
import { arenaShowcaseChoices } from "../.build/js/arena-ui.js";
import { withArenaSkills } from "../.build/js/arena-skills.js";
import { damageMultiplier, inArea, independentRemaining, shieldState, skillProgress } from "../.build/js/arena-combat.js";
import { SimulationClock } from "../.build/js/simulation-clock.js";

const [settings, catalog, types, effects] = await Promise.all(["game", "catalog", "arenaSkillTypes", "arenaSkillEffects"].map(async file =>
  JSON.parse(await readFile(new URL("../public/data/" + file + ".json", import.meta.url), "utf8"))));
const configure = (game = settings, effectTable = effects) => withArenaSkills(createConfig(game, catalog), types, effectTable);
const config = configure();
const first = arenaEntry(config, "War Greymon", 1010, 4001);
const second = arenaEntry(config, "Metal Garurumon", 3011, 5900);

test("角斗场点选按画面层级、镜像与透明像素区分同形态选手", () => {
  const match = new ArenaMatch(config, prepareArenaBattle(config, [first, first], 42));
  const [back, front] = match.fighters;
  const sprites = { hasVisiblePixel: (image, u, v) => image === "back" || (u < .5 && v < .5) };
  const rear = { fighter: back, image: "back", x: 100, y: 200, width: 60, height: 40, mirror: 1 };
  const top = { ...rear, fighter: front, image: "top", mirror: -1 };
  const targets = [rear, top];
  assert.equal(pickArenaFighter(targets, sprites, 110, 190), front);
  assert.equal(pickArenaFighter(targets, sprites, 90, 190), back);
  assert.equal(pickArenaFighter(targets, sprites, 110, 210, 8), back);
  assert.equal(pickArenaFighter([top], sprites, 90, 190), undefined);
  assert.equal(pickArenaFighter([top], sprites, 134, 190, 8), front);
  assert.equal(pickArenaFighter(targets, sprites, 150, 200, 8), undefined);
});

test("数码危机跟随对局缩圈时机，按配置依次点亮三角，重新开赛恢复静态", () => {
  const game = structuredClone(settings);
  game.arena.shrinkSeconds = 12;
  game.presentation.effects.arena.triangleSeconds = .5;
  const custom = configure(game);
  const battle = prepareArenaBattle(custom, [first], 42);
  const match = new ArenaMatch(custom, battle);
  const start = game.arena.shrinkSeconds * match.tickRate;
  match.tick = start - 1;
  assert.equal(hazardPhase(match), undefined);
  for (let i = 0; i < 7; i++) {
    match.tick = start + i * match.tickRate / 2;
    assert.equal(hazardPhase(match), i % 3);
  }
  assert.equal(hazardPhase(new ArenaMatch(custom, battle)), undefined);
  game.presentation.effects.arena.triangleSeconds = 0;
  assert.throws(() => configure(game), /presentation/);
});

function duel(n = 2, firstSeat = first, battleConfig = config) {
  const match = new ArenaMatch(battleConfig, prepareArenaBattle(battleConfig, [firstSeat, second], 0));
  match.fighters.forEach((f, i) => {
    f.x = 300 + i * 60; f.y = 273; f.data = i < n ? 4000 : 0;
    f.cooldownUntil = f.dodgeReady = 999;
  });
  return match;
}

const skills = [...config.arenaSkills.values()].flat();
const sample = type => skills.find(s => s.type === type && !s.status && !s.effect)
  ?? skills.find(s => s.type === type);

test("所有可参战形态的每个技能均有明确类型和变体，配置丢失时拒绝构建", () => {
  const eligible = catalog.species.filter(form => form.dp !== null);
  assert.equal(config.arenaSkills.size, eligible.length);
  for (const form of eligible) {
    assert.deepEqual(config.arenaSkills.get(form.id).map(s => s.name), form.skills.map(s => s.name));
  }
  assert.deepEqual(new Set(skills.map(s => s.type)), new Set(Object.keys(types)));
  assert.equal(config.arenaSkills.get("War Greymon")[0].effect, "gaia");
  assert.equal(config.arenaSkills.get("Omegamon")[0].element, "ice");
  const bad = structuredClone(effects);
  delete bad.fx[1];
  assert.throws(() => configure(settings, bad), /技能配置无效/);
});

test("贴身不会自动扣资料，前摇结束后才会命中，所有技能共用本次冷却", () => {
  const m = duel(), [a, b] = m.fighters;
  a.x = b.x - 33;
  m.step();
  assert.equal(a.data, 4000);
  assert.equal(b.data, 4000);
  const s = sample("strike");
  m.combat.start(a, b, s);
  const cast = a.cast;
  assert.equal(a.cooldownUntil, cast.release + m.ticks(s.cooldown));
  while (m.tick < cast.release - 1) m.step();
  assert.equal(b.data, 4000);
  m.step();
  assert.ok(b.data < 4000);
  assert.ok(a.data > 4000);
  let travel = 0;
  while (m.tick < a.cooldownUntil - 1) {
    m.step();
    travel += Math.hypot(a.x - a.previousX, a.y - a.previousY);
    assert.equal(a.lastCast, cast);
  }
  assert.ok(travel > 30);
});

test("十类技能命中静止目标，连发和吐息分段结算，突进不会重复命中", () => {
  for (const type of Object.keys(types)) {
    const m = duel(), [a,b] = m.fighters;
    const s = sample(type);
    b.recoverUntil = 999;
    m.combat.start(a,b,s);
    for (let i = 0; i < m.tickRate * 1.9; i++) m.step();
    const events = m.combat.events.filter(e => e.kind === "damage" && e.cast);
    assert.equal(events.length, s.count, type);
    assert.ok(events.every(e => Number.isSafeInteger(e.amount) && e.amount > 0 && e.slot === 1));
    if (type === "dash") assert.ok(a.x > b.x);
  }
});

test("突进锁定近处目标仍冲满射程，并命中路径末端的对手", () => {
  const m = duel(3), [a, near, far] = m.fighters;
  const skill = sample("dash");
  far.x = a.x + skill.range;
  near.recoverUntil = far.recoverUntil = 999;
  m.combat.start(a, near, skill);
  const cast = a.cast;
  while (m.tick < cast.end) m.step();
  assert.equal(a.x, cast.x + skill.range);
  assert.ok(near.data < 4000 && far.data < 4000);
});

const [plasma, storm, crusade] = config.arenaSkills.get("Magnamon");

function magnamonFight(...offsets) {
  const points = [[0, 0], ...offsets];
  const match = new ArenaMatch(config, { seed: 21, seats: points.map(() =>
    ({ formId: "Magnamon", growthDp: 0, data: 6500, bot: false })) });
  match.random = () => .5;
  match.fighters.forEach((f, i) => Object.assign(f, {
    x: 480 + points[i][0], y: 273 + points[i][1], recoverUntil: 9999, dodgeReady: 9999, cooldownUntil: 9999
  }));
  return match;
}

test("等离子射击沿直线穿过队友，在首个敌人处只爆炸一次，后方原目标不受伤", () => {
  const m = magnamonFight([310, 0], [60, 0], [140, 0], [105, 70]);
  const [a, target, ally, blocker, nearby] = m.fighters;
  a.team = ally.team = "party";
  assert.equal(plasma.element, "light");
  m.combat.start(a, target, plasma);
  const c = a.cast;
  assert.equal(c.release - c.start, m.ticks(.6));
  while (m.tick < c.release - 1) m.step();
  assert.equal(m.combat.shots.length, 0);
  m.step();
  assert.ok(m.combat.shots[0].x > a.x);
  assert.equal(m.combat.shots[0].y, a.y);
  while (m.tick < c.release + m.tickRate) m.step();
  const hits = m.combat.events.filter(e => e.kind === "damage");
  assert.deepEqual(hits.map(e => e.slot), [blocker.slot, nearby.slot]);
  const impacts = m.combat.events.filter(e => e.kind === "impact");
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].x, c.x + 140 - settings.movement.bodyRadius - plasma.contactRadius);
  assert.equal(m.combat.shots.length, 0);
  assert.ok(blocker.x > c.x + 140);
});

test("等离子射击不追踪，目标移走后在指定点引爆并命中后来进入的敌人", () => {
  const m = magnamonFight([250, 0], [0, 160]);
  const [a, target, other] = m.fighters;
  m.combat.start(a, target, plasma);
  const release = a.cast.release;
  while (m.tick < release) m.step();
  target.y -= 140;
  Object.assign(other, { x: target.x, y: a.y + 65 });
  while (m.tick < release + m.tickRate) m.step();
  const impact = m.combat.events.find(e => e.kind === "impact");
  assert.deepEqual([impact.x, impact.y], [730, 273]);
  assert.equal(target.data, target.initialData);
  assert.ok(other.data < other.initialData);
});

test("极限圣战在两秒内环身打出八段光流，进出范围即时生效，减伤延续至收招后", () => {
  const m = magnamonFight([100, 0], [-100, 0], [250, 0]);
  const [a, front, back, late] = m.fighters;
  assert.deepEqual([crusade.name, crusade.element], ["极限圣战", "light"]);
  m.combat.start(a, front, crusade);
  const { release, end } = a.cast;
  assert.equal(end - release, m.tickRate * 2);
  const hits = m.fighters.map(() => []);
  while (m.tick <= end) {
    if (m.tick === release + m.tickRate - 1) {
      back.x -= 160;
      late.x -= 110;
    }
    a.burn = { source: front.slot, next: m.tick + 1, end: m.tick + 1, damage: 100 };
    m.step();
    for (const e of m.combat.events) {
      if (e.tick !== m.tick || e.kind !== "damage") continue;
      if (e.slot === a.slot) assert.equal(e.amount, m.tick >= release ? 50 : 100);
      hits[e.slot].push(e.tick - release);
    }
  }
  assert.equal(a.cast, undefined);
  assert.deepEqual(hits[front.slot], [0, 8, 15, 23, 30, 38, 45, 53]);
  assert.equal(hits[back.slot].length, 4);
  assert.equal(hits[late.slot].length, 4);
  assert.equal(front.damageDealt, (release - 1) * 100 + 62 * 50);
});

test("极限圣战光流两秒和收招后三秒均减半缩圈伤害，满五秒恢复原伤害", () => {
  const m = magnamonFight([280, 0]);
  const [a, b] = m.fighters;
  m.tick = m.ticks(settings.arena.suddenDeathSeconds);
  m.combat.start(a, b, crusade);
  const { release, end } = a.cast;
  // A follow-up shot would restore data during the unguarded second.
  a.cooldownUntil = release + m.ticks(6);
  while (m.tick < release - 1) m.step();
  const before = a.data;
  while (m.tick < end - 1) m.step();
  assert.equal(before - a.data, settings.arena.zoneDamagePerSecond);
  const recovery = a.data;
  while (m.tick < release + m.ticks(5) - 1) m.step();
  assert.equal(recovery - a.data, settings.arena.zoneDamagePerSecond * 3 / 2);
  const after = a.data;
  while (m.tick < release + m.ticks(6) - 1) m.step();
  assert.equal(after - a.data, settings.arena.zoneDamagePerSecond);
});

test("闪金太阳风暴扣当前资料一次，吸引 1.5 秒，以爆发时位置分三档并向外击退", () => {
  const m = magnamonFight([150, 0], [0, -180], [-270, 0], [0, 150], [220, 0], [-100, 0]);
  const [a, inner, middle, outer, other, outside, ally] = m.fighters;
  a.team = ally.team = "party";
  a.data = 4000;
  const afterCost = 3200;
  m.combat.start(a, inner, storm);
  m.combat.start(a, inner, storm);
  assert.equal(a.data, afterCost);
  assert.equal(a.cast.release, m.ticks(1.5));
  m.step();
  assert.ok(Math.abs(630 - inner.x - 98 / m.tickRate) < .01);
  while (m.tick < m.ticks(1.5) - 1) m.step();
  assert.ok(inner.x - a.x < 70);
  assert.equal(ally.x, 380);
  assert.equal(outside.x, 700);
  assert.ok(m.fighters.every(f => !f.damageDealt));
  // Move two targets just before release to exercise all three damage bands.
  middle.y = a.y - 100;
  outer.x = a.x - 200;
  m.step();
  assert.equal(a.cast, undefined);
  const loss = f => f.initialData - f.data;
  assert.deepEqual([inner, middle, outer, other, outside, ally].map(loss), [1760, 880, 660, 1760, 0, 0]);
  assert.equal(a.damageDealt, 5060);
  assert.equal(a.data, afterCost + 5060 * settings.arena.lootRatio);
  const [x, y, left] = [inner.x, middle.y, outer.x];
  m.step();
  assert.ok(inner.x > x && middle.y < y && outer.x < left);
  assert.equal(ally.push, undefined);
  assert.equal(outside.push, undefined);
});

test("闪金太阳风暴起手消耗不打折，爆发后继续减伤 3.5 秒，满五秒恢复正常伤害", () => {
  const m = magnamonFight([280, 0]);
  const [a, b] = m.fighters;
  m.combat.start(a, b, storm);
  const { start, release } = a.cast;
  const expires = start + m.ticks(5);
  assert.equal(expires - release, m.ticks(3.5));
  assert.equal(a.data, 5200);
  assert.match(storm.label, /当前资料的 20%.*减伤 50%，持续 5 秒/);
  assert.match(crusade.label, /光流持续 2 秒.*减伤 50%，持续 5 秒/);
  while (m.tick <= expires) {
    const before = a.data;
    a.burn = { source: b.slot, next: m.tick + 1, end: m.tick + 1, damage: 40 };
    m.step();
    assert.equal(before - a.data, m.tick < expires ? 20 : 40);
  }
});

test("极限圣战收招后换招仍有减伤，接闪金太阳风暴刷新五秒，减伤不叠加", () => {
  const m = magnamonFight([280, 0]);
  const [a, b] = m.fighters;
  m.combat.start(a, b, crusade);
  const firstExpiry = a.cast.release + m.ticks(5);
  while (m.tick < a.recoverUntil) m.step();
  m.combat.start(a, b, plasma);
  const beam = { ...sample("beam"), damage: 100, windup: .1 };
  m.combat.start(b, a, beam);
  while (m.tick < b.lastCast.release) m.step();
  assert.equal(b.damageDealt, 55);
  while (m.tick < a.recoverUntil) m.step();
  m.combat.start(a, b, storm);
  const expires = m.tick + m.ticks(5);
  assert.ok(m.tick < firstExpiry);
  for (const tick of [m.tick + 1, firstExpiry, expires - 1, expires]) {
    while (m.tick < tick - 1) m.step();
    const before = a.data;
    a.burn = { source: b.slot, next: tick, end: tick, damage: 100 };
    m.step();
    assert.equal(before - a.data, tick < expires ? 50 : 100);
  }
});

test("打断极限圣战或风暴立即结束减伤，风暴不再吸引或爆发，消耗不返还", () => {
  for (const skill of [crusade, storm]) {
    const m = magnamonFight([130, 0]);
    const [a, b] = m.fighters;
    m.combat.start(a, b, skill);
    const c = a.cast;
    while (m.tick < m.ticks(.5)) m.step();
    m.combat.start(b, a, { ...sample("beam"), damage: 100, windup: .1, interrupt: true });
    while (m.tick < b.lastCast.release) m.step();
    assert.equal(c.cancelled, true);
    const before = a.data, enemy = b.data, x = b.x;
    assert.equal(b.damageDealt, 55);
    if (skill === storm) assert.equal(before, 5200 - 55);
    b.recoverUntil = 999;
    a.burn = { source: b.slot, next: m.tick + 1, end: m.tick + 1, damage: 100 };
    while (m.tick <= c.end) m.step();
    assert.equal(a.data, before - 100);
    assert.equal(b.data, Math.min(6500, enemy + 25));
    assert.equal(b.x, x);
  }
});

const [avalon, radiance, dragonRush] = config.arenaSkills.get("Examon");

test("龙帝辉光单独使用光属性，共用 FX 的技能仍按各自配置解析", () => {
  assert.equal(radiance.type, "beam");
  assert.equal(radiance.element, "light");
  assert.equal(radiance.color, effects.elements.light.color);
  assert.deepEqual(effects.fx[32], { type: "beam", element: "neutral" });
  assert.equal(skills.find(s => s.name === "三重能量炮").element, "neutral");
  assert.equal(skills.find(s => s.name === "V箭吐息").element, "fire");
});

test("阿瓦隆之门命中前方矩形内全部敌人，1 秒后每个目标独立爆炸，重叠区域分别受伤", () => {
  const m = duel(6), [a, b, c, behind, side, between] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  c.x = a.x + avalon.range;
  c.y += avalon.radius;
  behind.x = a.x - 45;
  side.x = b.x;
  side.y -= 80;
  between.x = 580;
  m.combat.start(a, b, avalon);
  const cast = a.cast;
  while (m.tick < cast.release) m.step();
  const damageAt = tick => m.combat.events.filter(e => e.tick === tick && e.kind === "damage" && e.cast === cast)
    .map(e => e.slot).sort();
  assert.deepEqual(damageAt(cast.release), [b.slot, c.slot]);
  assert.equal(m.combat.blasts.length, 2);
  b.push = c.push = undefined;
  b.x = 530;
  c.x = 630;
  while (m.tick < cast.release + m.tickRate) m.step();
  const impacts = m.combat.events.filter(e => e.kind === "impact" && e.cast === cast);
  assert.deepEqual(impacts.map(e => e.x).sort(), [b.x, c.x]);
  assert.ok(impacts.every(e => e.tick === cast.release + m.tickRate));
  assert.deepEqual(damageAt(m.tick), [b.slot, c.slot, between.slot, between.slot]);
  assert.equal(m.combat.blasts.length, 0);
});

test("阿瓦隆之门在目标移动后以其新位置判定爆炸范围", () => {
  const m = duel(4), [a, b, near, far] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  assert.equal(avalon.type, "strike");
  m.combat.start(a, b, avalon);
  const cast = a.cast;
  const corner = { x: a.x + avalon.range, y: a.y + avalon.radius };
  assert.ok(inArea(cast, corner, 0));
  assert.ok(!inArea(cast, { ...corner, y: corner.y + 1 }, 0));
  assert.ok(!inArea(cast, { x: a.x - 1, y: a.y }, settings.movement.bodyRadius));
  while (m.tick < cast.release) m.step();
  const hits = () => m.combat.events.filter(e => e.kind === "damage" && e.cast === cast).map(e => e.slot);
  assert.deepEqual(hits(), [b.slot]);
  b.push = undefined;
  far.x = b.x;
  b.x = 560;
  near.x = b.x + avalon.delayedBlast.radius;
  while (m.tick < cast.release + m.tickRate - 1) m.step();
  assert.deepEqual(hits(), [b.slot]);
  m.step();
  assert.deepEqual(hits(), [b.slot, b.slot, near.slot]);
  const impact = m.combat.events.find(e => e.kind === "impact");
  assert.equal(impact.x, b.x);
  assert.equal(impact.tick, cast.release + m.tickRate);
  assert.equal(m.combat.blasts.length, 0);
  assert.equal(far.data, 4000);
});

test("阿瓦隆之门击倒目标后仍在其最后位置爆炸，不伤施法者", () => {
  const m = duel(3), [a, b, c] = m.fighters;
  b.data = 1;
  c.recoverUntil = b.recoverUntil = 999;
  m.combat.start(a, b, avalon);
  const end = a.cast.release + m.tickRate;
  a.recoverUntil = 999;
  while (m.tick < end - 1) m.step();
  assert.equal(b.data, 0);
  assert.equal(c.data, 4000);
  const before = a.data;
  m.step();
  assert.ok(a.data >= before && c.data < 4000);
  assert.deepEqual(m.combat.events.filter(e => e.kind === "damage").map(e => e.slot), [b.slot, c.slot]);
});

test("阿瓦隆之门落空时不会引爆，普通打击也不产生延迟伤害", () => {
  for (const skill of [avalon, sample("strike")]) {
    const m = duel(), [a, b] = m.fighters;
    b.recoverUntil = 999;
    m.combat.start(a, b, skill);
    if (skill === avalon) b.y += 110;
    const end = a.cast.release + m.tickRate;
    while (m.tick < end) m.step();
    assert.equal(m.combat.events.filter(e => e.kind === "damage").length, skill === avalon ? 0 : 1);
    assert.ok(!m.combat.events.some(e => e.kind === "impact"));
  }
});

test("艾可萨兽只有龙激冲有独立冷却，落地后 5 秒可用其他技能，满 12 秒才可再选龙激冲", () => {
  assert.deepEqual(config.arenaSkills.get("Examon").filter(s => s.independentCooldown !== undefined), [dragonRush]);
  assert.equal(dragonRush.independentCooldown, 12);
  // Keep pickups from taking priority over casting on the first eligible frame.
  const game = structuredClone(settings);
  game.arena.meatSeconds = [30, 35];
  game.arena.proteinSeconds = [30, 35];
  const noPickups = configure(game);
  for (const other of [avalon, radiance]) {
    const m = duel(2, first, noPickups), [a, b] = m.fighters;
    b.x = 500;
    b.data = settings.arena.dataCap;
    b.recoverUntil = 999;
    a.skills = [dragonRush, other];
    m.combat.start(a, b, dragonRush);
    const cast = a.cast;
    const ready = cast.release + m.ticks(12);
    b.x = 720; // Even a missed landing consumes the independent cooldown.
    while (m.tick < cast.release - 1) m.step();
    assert.ok(!m.combat.onIndependentCooldown(a, dragonRush));
    m.step();
    assert.equal(a.cooldownUntil, cast.release + m.ticks(5));
    assert.ok(m.combat.onIndependentCooldown(a, dragonRush));
    assert.ok(!m.combat.onIndependentCooldown(b, dragonRush));
    a.recoverUntil = a.cooldownUntil;
    b.x = a.x + (other === avalon ? 60 : 160);
    while (m.tick < cast.release + m.ticks(5)) m.step();
    assert.equal(a.cast.skill, other);
    assert.equal(a.cooldownUntil, a.cast.release + m.ticks(other.cooldown));
    a.skills = [dragonRush];
    while (m.tick < ready - 1) m.step();
    assert.equal(a.lastCast.skill, other);
    assert.ok(m.combat.onIndependentCooldown(a, dragonRush));
    m.combat.start(a, b, dragonRush);
    assert.equal(a.cast, undefined);
    m.step();
    assert.ok(!m.combat.onIndependentCooldown(a, dragonRush));
    assert.equal(a.cast.skill, dragonRush);
    assert.equal(a.cast.start, ready);
  }
});

test("龙激冲腾空 1.5 秒，圈内受四段伤害，落地才灼烧、打断并眩晕整整 1 秒", () => {
  const m = duel(5), [a, aim, path, b, c] = m.fighters;
  aim.x = 600;
  b.x = 640;
  c.x = 550;
  for (const f of m.fighters) f.recoverUntil = 999;
  m.combat.start(a, aim, dragonRush);
  const cast = a.cast;
  aim.y = 410;
  m.combat.start(b, a, { ...sample("chargedProjectile"), windup: 3 });
  while (m.tick < cast.diveStart - 1) m.step();
  assert.equal(a.x, 300);
  m.step();
  assert.equal(arenaPosition(a, .5).x, 600);
  assert.equal(a.y, 273);
  assert.equal(b.data, 4000);
  assert.equal(cast.release - cast.diveStart, m.ticks(1.5));
  while (m.tick < cast.release - 1) m.step();
  const hits = f => m.combat.events.filter(e => e.kind === "damage" && e.cast === cast && e.slot === f.slot);
  for (const f of [b, c]) {
    assert.deepEqual(hits(f).map(e => e.tick), [1, 2, 3, 4].map(i => cast.diveStart + i * m.ticks(.3)));
    assert.equal(f.stunUntil, 0);
    assert.equal(f.burn, undefined);
  }
  assert.ok(b.cast);
  m.step();
  a.recoverUntil = 999; // Keep the caster from walking into the stunned fighters.
  assert.ok(b.lastCast.cancelled);
  for (const f of [aim, path]) {
    assert.equal(f.data, 4000);
    assert.equal(f.stunUntil, 0);
  }
  for (const f of [b, c]) {
    assert.equal(hits(f).length, 5);
    assert.ok(f.burn);
    assert.equal(f.stunUntil, cast.release + m.tickRate);
    f.recoverUntil = 0;
  }
  while (m.tick < b.stunUntil - 1) {
    m.step();
    assert.equal(skillProgress(b, m.tick, m.tickRate), .5);
  }
  assert.deepEqual([b.x, c.x], [640, 550]);
  m.step();
  assert.ok(b.x !== 640 || b.y !== 273);
});

test("龙激冲每段重查范围，离开后不再受伤，中途进入者也会被命中", () => {
  const m = duel(3), [a, b, c] = m.fighters;
  b.x = 500;
  c.x = 700;
  b.recoverUntil = c.recoverUntil = 999;
  m.combat.start(a, b, dragonRush);
  const cast = a.cast;
  while (m.tick < cast.diveStart + m.ticks(.6)) m.step();
  const afterTwo = b.data;
  assert.ok(afterTwo < 4000);
  assert.equal(c.data, 4000);
  b.x = 700;
  c.x = 500;
  while (m.tick < cast.release) m.step();
  assert.equal(b.data, afterTwo);
  assert.equal(b.stunUntil, 0);
  assert.ok(c.stunUntil > m.tick);
  assert.deepEqual(m.combat.events.filter(e => e.kind === "damage" && e.cast === cast).map(e => e.slot),
    [b.slot, b.slot, c.slot, c.slot, c.slot]);
});

test("龙激冲悬停时体型最大，随下降逐渐缩小，靠近上沿也保持放大直到落地", () => {
  for (const sign of [-1, 1]) {
    const m = duel(), [a, b] = m.fighters;
    a.x = 450;
    b.x = 450 + sign * 180;
    b.y = 125;
    m.combat.start(a, b, dragonRush);
    const c = a.cast;
    const pose = p => dragonFlight(c, c.diveStart + (c.release - c.diveStart) * p, 280);
    assert.equal(pose(-.1), undefined);
    const high = pose(0), low = pose(.65), landing = pose(1);
    assert.deepEqual([pose(.2).x, pose(.2).y], [high.x, high.y]);
    const slow = pose(.6).y - pose(.5).y;
    const fast = landing.y - pose(.9).y;
    assert.ok(slow > 0 && fast > slow * 4);
    assert.ok(high.centerY > 0 && high.centerY < b.y);
    assert.ok(high.x > 0 && high.x < 960);
    assert.ok(high.y < low.y && low.y < landing.y);
    assert.ok((low.x - high.x) * sign > 0 && (landing.x - low.x) * sign > 0);
    for (const h of [56, 168, 280]) {
      let previous = 1.45;
      for (let tick = c.diveStart; tick < c.release; tick++) {
        const { scale, p } = dragonFlight(c, tick, h);
        if (p <= .2) assert.equal(scale, 1.45);
        else assert.ok(scale < previous && scale > 1);
        previous = scale;
      }
    }
    assert.deepEqual([landing.x, landing.y, landing.scale], [b.x, b.y, 1]);
    assert.equal(landing.centerY, b.y - 140);
    assert.deepEqual([a.x, a.y], [c.x, c.y]);
  }
});

test("龙激冲腾空时清除旧目标，单挑对手不空放技能，落地当帧恢复选敌", () => {
  const m = duel(), [a, b] = m.fighters;
  b.x = 500;
  m.combat.start(a, b, dragonRush);
  const cast = a.cast;
  b.x = 650;
  b.opponentSlot = a.slot;
  b.recoverUntil = cast.diveStart + 1;
  b.cooldownUntil = cast.diveStart;
  b.skills = [sample("beam")];
  while (m.tick < cast.release - 1) {
    m.step();
    if (m.tick >= cast.diveStart) {
      assert.equal(b.opponentSlot, undefined);
      assert.equal(b.lastCast, undefined);
    }
  }
  m.step();
  assert.equal(b.opponentSlot, a.slot);
  assert.equal(b.cast.start, cast.release);
  assert.equal(b.cast.distance, 150);
});

test("地面选手改选其他敌人，区域技和蓄力弹不锁定空中的艾可萨兽", () => {
  for (const type of ["beam", "targetArea", "chargedProjectile"]) {
    const m = duel(3), [a, b, c] = m.fighters;
    b.x = 450;
    c.x = 800;
    m.combat.start(a, b, dragonRush);
    const cast = a.cast;
    b.opponentSlot = a.slot;
    b.x = 550;
    b.recoverUntil = b.cooldownUntil = cast.diveStart + 1;
    b.skills = [{ ...sample(type), range: 160 }];
    c.recoverUntil = 999;
    while (m.tick <= cast.diveStart) m.step();
    assert.equal(b.opponentSlot, c.slot);
    assert.equal(b.lastCast, undefined, type);
    c.x = b.x + 140;
    m.step();
    assert.equal(b.cast.distance, 140, type);
    assert.equal(b.cast.angle, 0);
  }
});

test("龙激冲从悬停到重砸免疫攻击、打断和已有灼烧，落地当帧恢复受伤", () => {
  const m = duel(), [a, b] = m.fighters;
  b.x = 500;
  b.recoverUntil = 999;
  m.combat.start(a, b, dragonRush);
  const cast = a.cast;
  a.burn = { source: b.slot, damage: 150, next: cast.diveStart, end: cast.release - 1 };
  const attack = { ...sample("nova"), windup: 1 / m.tickRate, recovery: 2, damage: 100, interrupt: true };
  const received = () => m.combat.events.filter(e => e.kind === "damage" && e.slot === a.slot);
  while (m.tick < cast.diveStart - 1) m.step();
  for (const tick of [cast.diveStart, cast.diveStart + m.ticks(.8), cast.release - 1]) {
    while (m.tick < tick - 1) m.step();
    m.combat.start(b, a, attack);
    m.step();
    assert.equal(a.cast, cast);
    assert.equal(received().length, 0);
    assert.ok(a.data >= 4000);
  }
  assert.equal(a.burn, undefined);
  m.combat.start(b, a, attack);
  m.step();
  assert.equal(m.tick, cast.release);
  assert.deepEqual(received().map(e => e.tick), [cast.release]);
  assert.equal(m.combat.events.filter(e => e.kind === "damage" && e.cast === cast).length, 5);
  assert.equal(b.stunUntil, cast.release + m.tickRate);
});

test("龙激冲空中不承受缩圈伤害，也不会被判定为即将淘汰", () => {
  const m = duel(3), [a, b, c] = m.fighters;
  m.tick = m.ticks(settings.arena.suddenDeathSeconds) - m.ticks(dragonRush.windup);
  b.recoverUntil = c.recoverUntil = Infinity;
  m.combat.start(a, b, dragonRush);
  const cast = a.cast;
  b.x = 680;
  c.x = 780;
  while (m.tick < cast.diveStart) m.step();
  a.data = b.data = 1;
  m.step();
  assert.equal(a.data, 1);
  assert.equal(b.data, 0);
  assert.equal(m.winner, undefined);
  while (m.tick < cast.release - 1) m.step();
  assert.equal(a.data, 1);
  m.step();
  assert.equal(a.data, 0);
  assert.equal(m.winner, c);
});

test("阿瓦隆之门的延迟爆炸不能命中已经腾空的艾可萨兽", () => {
  const m = duel(3), [a, b, c] = m.fighters;
  a.recoverUntil = c.recoverUntil = 999;
  m.combat.start(b, a, avalon);
  while (b.cast) m.step();
  const afterStrike = a.data;
  assert.ok(afterStrike < 4000);
  m.combat.start(a, c, dragonRush);
  const cast = a.cast;
  const detonation = m.combat.blasts[0].tick;
  assert.ok(detonation > cast.diveStart && detonation < cast.release);
  while (m.tick < detonation) m.step();
  assert.ok(a.data >= afterStrike);
  assert.ok(!m.combat.events.some(e => e.kind === "damage" && e.slot === a.slot && e.tick === detonation));
});

test("龙激冲蓄力被打断后不瞬移也不造成伤害或眩晕", () => {
  const m = duel(), [a, b] = m.fighters;
  b.x = 500;
  m.combat.start(a, b, dragonRush);
  const rush = a.cast;
  m.combat.start(b, a, { ...sample("beam"), damage: 100, interrupt: true });
  while (a.cast) m.step();
  assert.ok(rush.cancelled);
  assert.ok(!m.combat.onIndependentCooldown(a, dragonRush));
  assert.equal(a.cooldownUntil, m.tick + m.ticks(dragonRush.cooldown / 2));
  a.recoverUntil = 999;
  while (m.tick <= rush.release) m.step();
  assert.equal(a.x, rush.x);
  assert.equal(b.stunUntil, 0);
  assert.ok(!m.combat.events.some(e => e.cast === rush));
});

test("龙激冲按每只选手入场时的体型扩大预警和实际伤害范围，不修改技能模板", () => {
  const entries = [30_000, 120_000, 480_000].map(data => arenaEntry(config, "Examon", 0, data));
  const battle = prepareArenaBattle(config, entries, 99);
  const replay = readArenaCode(config, encodeArenaBattle(config, battle)).battle;
  for (const slot of [0, 1, 2]) {
    const m = new ArenaMatch(config, replay);
    const a = m.fighters[slot], [target, edge, outside] = m.fighters.slice(3);
    for (const f of m.fighters) {
      f.data = [a, target, edge, outside].includes(f) ? 4000 : 0;
      f.recoverUntil = f.dodgeReady = 999;
      f.y = 260;
    }
    a.x = 200;
    target.x = 500;
    const rush = a.skills[2];
    assert.equal(rush.radius, dragonRush.radius * (slot + 1));
    edge.x = target.x + rush.radius + settings.movement.bodyRadius;
    outside.x = edge.x + 40;
    m.combat.start(a, target, rush);
    assert.ok(inArea(a.cast, edge, settings.movement.bodyRadius));
    assert.ok(!inArea(a.cast, outside, settings.movement.bodyRadius));
    while (a.cast) m.step();
    assert.ok(edge.data < 4000 && edge.stunUntil > m.tick);
    assert.equal(outside.data, 4000);
    assert.equal(outside.stunUntil, 0);
  }
  assert.equal(dragonRush.radius, 60);
});

const [gaia, tornado] = config.arenaSkills.get("War Greymon");

function chargingGaia(gap = 250, data = 4000) {
  const m = duel(2, { ...first, data: 4000 }), [a, b] = m.fighters;
  a.data = data;
  b.x = a.x + gap;
  for (const f of m.fighters) f.recoverUntil = 999;
  m.combat.start(a, b, gaia);
  return { m, a, b, cast: a.cast };
}

test("普通战斗暴龙兽的勇气之盾不占主动技能，黑暗盖亚之力仍为固定蓄力", () => {
  assert.equal(tornado.name, "战斗龙卷风");
  assert.equal(tornado.effect, "tornado");
  assert.equal(config.forms.get("War Greymon").arenaPassive.name, "勇气之盾");
  assert.deepEqual(config.arenaSkills.get("War Greymon"), [gaia, tornado]);
  const [dark] = config.arenaSkills.get("Black War Greymon");
  assert.equal(config.forms.get("Black War Greymon").arenaPassive, undefined);
  assert.equal(dark.variableCharge, undefined);
  assert.equal(dark.windup, 1.2);
  assert.equal(dark.radius, 105);
});

test("盖亚之力安全时蓄满 5 秒，敌人中途靠近时提前释放，最少蓄力 1 秒", () => {
  for (const seconds of [1, 3, 5]) {
    const { m, a, b, cast } = chargingGaia(seconds === 1 ? 60 : 250);
    const release = m.ticks(seconds);
    while (m.tick < release - 1) m.step();
    assert.equal(a.cast, cast);
    if (seconds === 3) b.x = a.x + 60;
    m.step();
    assert.equal(a.cast, undefined);
    assert.equal(cast.release, release);
    assert.equal(cast.end, release);
    assert.equal(a.cooldownUntil, release + m.ticks(gaia.cooldown));
    assert.equal(a.recoverUntil, release + m.ticks(gaia.recovery));
    assert.equal(cast.charge.radius, 105 + 30 * (seconds - 1));
    assert.equal(cast.charge.orb, 26 + 9 * (seconds - 1));
    assert.equal(m.combat.shots[0].cast, cast);
    assert.equal(gaia.radius, 105);
  }
});

test("盖亚之力按实际蓄力进度线性增伤，勇气之盾加速后也能打出满蓄力伤害", () => {
  for (const [ticks, data, base] of [[30, 4000, 1250], [90, 4000, 1875], [150, 4000, 2500], [100, 2000, 2500]]) {
    const { m, a, b, cast } = chargingGaia(250, data);
    while (m.tick < ticks - 1) m.step();
    a.hitTick = m.tick;
    m.step();
    assert.equal(cast.release, ticks);
    assert.equal(cast.charge.damage, base);
    assert.equal(gaia.damage, 1250);
    m.random = () => .5;
    const expected = Math.round(base * gaia.power * damageMultiplier(m, a, b, .5));
    while (m.combat.shots.length) m.step();
    assert.equal(4000 - b.data, expected);
  }
});

test("盖亚之力在扩大的范围覆盖第二个敌人时出手，爆炸保留发射时的半径", () => {
  const { m, b, cast } = chargingGaia();
  const [, , edge, outside] = m.fighters;
  edge.data = outside.data = 4000;
  edge.x = b.x + 165 + settings.movement.bodyRadius;
  outside.x = b.x + 255;
  while (m.tick < m.ticks(3) - 1) m.step();
  assert.ok(!inArea(cast, edge, settings.movement.bodyRadius));
  m.step();
  assert.equal(cast.release, m.ticks(3));
  assert.ok(inArea(cast, edge, settings.movement.bodyRadius));
  while (m.combat.shots.length) m.step();
  assert.equal(cast.charge.radius, 165);
  assert.ok(b.data < 4000 && edge.data < 4000);
  assert.equal(outside.data, 4000);
});

test("盖亚之力判断正在接近的飞行弹，提前出手时尚未受伤，背向飞弹不触发", () => {
  for (const approaching of [true, false]) {
    const { m, a, b, cast } = chargingGaia(280);
    while (m.tick < 20) m.step();
    m.combat.start(b, a, { ...sample("projectile"), windup: .1, speed: 180, range: 320 });
    if (!approaching) b.cast.angle = 0;
    while (m.tick < m.ticks(2)) m.step();
    assert.equal(a.data, 4000);
    assert.equal(!a.cast, approaching);
    if (approaching) assert.ok(cast.release > m.tickRate && cast.release < m.tick);
  }
});

test("盖亚之力察觉敌方前摇后提前出手，未满足最低蓄力就被打断则不发射", () => {
  const { m, a, b, cast } = chargingGaia();
  while (m.tick < m.ticks(2)) m.step();
  m.combat.start(b, a, { ...sample("beam"), windup: 1 });
  while (a.cast) m.step();
  assert.equal(b.cast.release - cast.release, m.ticks(.5));
  assert.equal(a.data, 4000);

  const early = chargingGaia();
  early.m.combat.start(early.b, early.a, { ...sample("beam"), windup: .3, interrupt: true });
  while (early.m.tick < early.m.tickRate) early.m.step();
  assert.ok(early.cast.cancelled);
  assert.equal(early.m.combat.shots.length, 0);
  assert.ok(!early.m.combat.events.some(e => e.kind === "release" && e.cast === early.cast));
});

test("勇气之盾按自身开局资料判断，恰好一半时减伤和加速同时生效，灼烧逐跳判断", () => {
  const half = 2000;
  const loss = (hp, initialData = 4000) => {
    const m = duel(2, { ...first, data: initialData }), [a, b] = m.fighters;
    a.data = hp; a.recoverUntil = 999;
    m.combat.start(b, a, { ...sample("strike"), damage: 500 });
    while (b.cast) m.step();
    return hp - a.data;
  };
  const base = loss(half - 1);
  assert.equal(loss(half + 1), Math.round(base * .8));
  assert.equal(loss(half), Math.round(base * .8));
  assert.equal(loss(half, 5000), base);
  const m = duel(2, { ...first, data: 4000 }), [a, b] = m.fighters;
  a.data = half;
  assert.deepEqual(shieldState(a), { guard: true, haste: true });
  a.burn = { next: 1, end: 1 + m.tickRate, source: b.slot, damage: 100 };
  m.step();
  assert.equal(a.data, half - 80);
  while (a.burn) m.step();
  assert.equal(a.data, half - 180);
  const [odd] = duel().fighters;
  assert.equal(odd.initialData, 4001);
  odd.data = 2000;
  assert.deepEqual(shieldState(odd), { guard: false, haste: true });
  odd.data = 2001;
  assert.deepEqual(shieldState(odd), { guard: true, haste: false });
});

test("勇气之盾低血量时以 1.5 倍速度汇聚，蓄力中失血或回血只影响后续进度", () => {
  const half = 2000;
  const { m, a, cast } = chargingGaia(250, half + 1);
  while (m.tick < 30) m.step();
  assert.equal(cast.charge.filled, 30);
  a.data = half;
  while (m.tick < 50) m.step();
  assert.equal(cast.charge.filled, 60);
  a.data = half + 1;
  while (a.cast) m.step();
  assert.equal(cast.release, 140);
  assert.equal(cast.charge.radius, 225);
  assert.equal(a.cooldownUntil, 140 + m.ticks(gaia.cooldown));
  const low = chargingGaia(250, half - 1);
  while (low.a.cast) low.m.step();
  assert.equal(low.cast.release, 100);
  assert.equal(low.cast.charge.orb, 62);
});

const [iceBeam, tomahawk, barrage] = config.arenaSkills.get("Metal Garurumon");

test("钢铁加鲁鲁兽的冰束只冰冻前方直线上的敌人 1 秒，黑色形态沿用原招式", () => {
  const black = config.arenaSkills.get("Metal Garurumon (Black)");
  assert.deepEqual(black.map(s => s.type), ["breath", "chargedProjectile", "volley"]);
  assert.ok(black.every(s => !s.freezeSeconds && !s.missiles && s.element === "ice"));
  const m = duel(5), [behind, wolf, near, far, side] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  side.y += 80;
  m.combat.start(wolf, near, iceBeam);
  while (wolf.cast) m.step();
  for (const v of [near, far]) {
    assert.ok(v.data < 4000);
    assert.equal(v.frozenUntil, m.tick + m.tickRate);
    assert.equal(v.slowUntil, 0);
  }
  for (const v of [behind, side]) assert.equal(v.data, 4000);
});

test("加鲁鲁战斧原地旋转，前后及侧面的敌人各受一次通常伤害", () => {
  const m = duel(5), [behind, wolf, front, side, outside] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  side.x = wolf.x; side.y += 90;
  assert.equal(tomahawk.element, "neutral");
  assert.equal(tomahawk.status, undefined);
  m.combat.start(wolf, front, tomahawk);
  while (m.tick < wolf.recoverUntil - 1) m.step();
  assert.deepEqual([wolf.x, wolf.y], [360, 273]);
  assert.deepEqual(m.combat.events.filter(e => e.kind === "damage").map(e => e.slot).sort(),
    [behind.slot, front.slot, side.slot]);
  assert.equal(outside.data, 4000);
});

test("慈悲交错冷库从身体上下各发射五枚，按距离轮流锁定，每人最多三枚", () => {
  for (const [count, expected] of [[1, [3]], [2, [3, 3]], [3, [3, 3, 3]], [4, [3, 3, 2, 2]]]) {
    const m = duel(count + 1), [a, wolf, ...others] = m.fighters;
    for (const f of m.fighters) f.recoverUntil = 999;
    m.combat.start(wolf, a, barrage);
    while (wolf.cast) m.step();
    const shots = m.combat.shots;
    assert.equal(shots.length, 10);
    for (const side of [-1, 1]) {
      const row = shots.filter(s => (s.y - wolf.y) * side > 0);
      assert.equal(row.length, 5);
      assert.equal(new Set(row.map(s => s.x)).size, 5);
      assert.ok(row.every(s => Math.sin(s.angle) * side > 0));
    }
    assert.deepEqual([a, ...others].slice(0, count).map(v =>
      shots.filter(({ missile }) => missile.curve && missile.aim.x === v.x && missile.aim.y === v.y).length), expected);
    assert.equal(shots.filter(s => !s.missile.curve).length, Math.max(0, 10 - 3 * count));
  }
});

test("定点飞弹沿上下两侧的弧线逐渐转向，贴身和远距离都不会突然折返", () => {
  for (const range of [60, 240]) {
    const m = duel(), [target, wolf] = m.fighters;
    target.recoverUntil = 999;
    target.x = wolf.x + range;
    m.combat.start(wolf, target, barrage);
    while (wolf.cast) m.step();
    const tracks = m.combat.shots.filter(s => s.missile.curve)
      .map(s => ({ s, side: Math.sign(s.y - wolf.y), heading: s.angle, turns: 0 }));
    assert.deepEqual(new Set(tracks.map(t => t.side)), new Set([-1, 1]));
    for (let tick = 1; tick <= m.tickRate * 2 && m.combat.shots.length; tick++) {
      if (tick > 4) target.y += 1;
      m.step();
      for (const track of tracks) {
        const { s, side, heading } = track;
        if (!m.combat.shots.includes(s)) continue;
        if (tick <= 2) assert.ok(side * (s.y - wolf.y) > 19);
        const turn = Math.acos(Math.cos(s.angle - heading));
        assert.ok(turn < Math.PI / 5);
        if (turn > .02) track.turns++;
        track.heading = s.angle;
      }
    }
    assert.ok(tracks.every(t => t.turns >= 4));
    assert.equal(m.combat.shots.length, 0);
    assert.equal(m.combat.events.filter(e => e.kind === "impact" && e.x === target.x).length, 3);
  }
});

test("飞弹在前摇结束发射时锁定坐标，敌人移开可躲避，后来进入爆炸范围的敌人承受溅射", () => {
  const m = duel(4), [a, wolf, b, bystander] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  a.x = 490; b.x = 540; bystander.x = 740;
  m.combat.start(wolf, a, barrage);
  while (m.tick < wolf.cast.release - 1) m.step();
  a.x = 590; b.x = 640;
  m.step();
  for (let i = 0; i < 6; i++) m.step();
  a.y = b.y = 365;
  bystander.x = 615;
  for (let i = 0; i < m.tickRate && m.combat.shots.length; i++) m.step();
  const impacts = m.combat.events.filter(e => e.kind === "impact");
  assert.equal(impacts.length, 10);
  for (const v of [a, b]) {
    assert.equal(impacts.filter(e => e.x === v.x && e.y === 273).length, 3);
    assert.equal(v.data, 4000);
  }
  assert.equal(m.combat.events.filter(e => e.kind === "damage" && e.slot === bystander.slot).length, 6);
  assert.ok(!m.combat.events.some(e => e.kind === "damage" && e.slot === wolf.slot));
});

test("敌人升空后，飞弹仍在发射时的落点爆炸，不重新分配", () => {
  const m = duel(3), [a, wolf, b] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  a.x = 610; b.x = 160;
  m.combat.start(a, b, dragonRush);
  m.combat.start(wolf, a, barrage);
  while (wolf.cast) m.step();
  assert.equal(m.combat.shots.filter(s => s.missile.aim.x === a.x).length, 3);
  while (m.tick < a.cast.diveStart) m.step();
  for (let i = 0; i < m.tickRate && m.combat.shots.length; i++) m.step();
  const impacts = m.combat.events.filter(e => e.kind === "impact" && e.cast === wolf.lastCast);
  assert.equal(impacts.filter(e => e.x === 610 && e.y === 273).length, 3);
  assert.equal(impacts.filter(e => e.x === b.x && e.y === b.y).length, 3);
  assert.equal(a.data, 4000);
});

test("前摇结束时无目标，十枚飞弹沿直线向四周散射，穿过敌人后只在终点爆炸", () => {
  const m = duel(3), [a, wolf, b] = m.fighters;
  for (const f of m.fighters) f.recoverUntil = 999;
  m.combat.start(wolf, a, barrage);
  a.x = 720; b.x = 780;
  while (wolf.cast) m.step();
  const shots = m.combat.shots;
  assert.equal(shots.length, 10);
  const step = barrage.speed / m.tickRate, length = barrage.missiles.freeDistance;
  const endpoints = shots.map(({ x, y, angle, missile }, i) => {
    assert.equal(missile.curve, undefined);
    if (i) assert.ok(Math.abs(angle - shots[i - 1].angle - Math.PI * 2 / 10) < 1e-8);
    return [x + (length - step) * Math.cos(angle), y + (length - step) * Math.sin(angle)];
  });
  const right = shots.findIndex(s => Math.cos(s.angle) > .9);
  [b.x, b.y] = endpoints[right];
  a.x = b.x - 100 * Math.cos(shots[right].angle);
  a.y = b.y - 100 * Math.sin(shots[right].angle);
  while (m.tick < wolf.lastCast.release + Math.ceil(length / step) - 2) m.step();
  assert.equal(a.data, 4000);
  assert.equal(b.data, 4000);
  m.step();
  assert.equal(shots.length, 0);
  const impacts = m.combat.events.filter(e => e.kind === "impact");
  assert.equal(impacts.length, 10);
  for (const [x, y] of endpoints) assert.ok(impacts.some(e => Math.hypot(e.x - x, e.y - y) < .001));
  assert.equal(a.data, 4000);
  assert.ok(b.data < 4000);
});

const [cannon, sword] = config.arenaSkills.get("Omegamon");

test("普通奥米加兽两招共享冷却为零，各自独立冷却 5 秒，兹瓦特的同名技能保持原样", () => {
  for (const s of [cannon, sword]) {
    assert.equal(s.cooldown, 0);
    assert.equal(s.independentCooldown, 5);
  }
  assert.equal(cannon.type, "beam");
  assert.equal(cannon.freezeSeconds, 1);
  assert.equal(sword.type, "dash");
  assert.equal(sword.frozenDamageMultiplier, 2);
  const [ice, dark] = config.arenaSkills.get("Omegamon Zwart");
  assert.equal(ice.status, "slow");
  assert.equal(ice.freezeSeconds, undefined);
  assert.equal(ice.cooldown, types.beam.cooldown);
  assert.equal(dark.type, "slash");
  assert.equal(dark.cooldown, types.slash.cooldown);
  assert.equal(dark.frozenDamageMultiplier, undefined);
  assert.equal(dark.element, "dark");
});

test("奥米加兽自动先炮后剑，收招后即可衔接，两个 5 秒独立冷却互不重置", () => {
  const m = duel(), [a, b] = m.fighters;
  a.skills = [cannon, sword];
  a.cooldownUntil = 0;
  b.x = 460;
  b.data = 6500;
  b.recoverUntil = 999;
  m.step();
  const beam = a.cast;
  assert.equal(beam.skill, cannon);
  assert.equal(a.cooldownUntil, beam.release);
  while (m.tick < beam.release) m.step();
  assert.equal(skillProgress(a, m.tick, m.tickRate), 1);
  assert.equal(a.skillCooldowns.get(cannon), beam.release + m.ticks(5));
  assert.equal(m.combat.onIndependentCooldown(a, sword), false);
  const next = a.recoverUntil;
  while (m.tick < next) m.step();
  const dash = a.cast;
  assert.equal(dash.skill, sword);
  assert.equal(dash.start, next);
  assert.equal(a.cooldownUntil, dash.release);
  while (m.tick < dash.end) m.step();
  assert.ok(m.combat.events.some(e => e.cast === dash && e.kind === "damage" && e.frozenBonus === 2));
  assert.equal(a.skillCooldowns.get(sword), dash.release + m.ticks(5));
  assert.equal(a.skillCooldowns.get(cannon), beam.release + m.ticks(5));
  a.recoverUntil = 999;
  for (const c of [beam, dash]) {
    while (m.tick < c.release + m.ticks(5) - 1) m.step();
    assert.ok(m.combat.onIndependentCooldown(a, c.skill));
    m.step();
    assert.ok(!m.combat.onIndependentCooldown(a, c.skill));
  }
});

test("加鲁鲁炮沿光束冰冻所有命中者 1 秒，打断蓄力并阻止移动、施法和闪避，不留下减速", () => {
  const m = duel(4), [a, b, c, outside] = m.fighters;
  outside.y += 100;
  for (const f of m.fighters) f.recoverUntil = 999;
  m.combat.start(b, a, { ...sample("chargedProjectile"), windup: 1.4 });
  const interrupted = b.cast;
  m.combat.start(a, b, cannon);
  const release = a.cast.release;
  while (m.tick < release) m.step();
  assert.ok(interrupted.cancelled);
  assert.equal(outside.frozenUntil, 0);
  for (const f of [b, c]) {
    assert.equal(f.frozenUntil, release + m.tickRate);
    assert.equal(f.slowUntil, 0);
    assert.equal(f.stunUntil, 0);
    assert.ok(!f.dodge && !f.push);
    f.cooldownUntil = f.recoverUntil = 0;
    f.skills = [sample("beam")];
  }
  while (m.tick < release + m.tickRate - 1) m.step();
  assert.deepEqual([b.x, c.x], [360, 420]);
  assert.ok(!b.cast && !c.cast);
  m.step();
  assert.ok(b.cast && c.cast);
});

test("暴龙剑只命中前方突进路径每人一次，逐人按命中瞬间的冰冻判定双倍，减速或眩晕无效", () => {
  function slash(nearIce, farIce) {
    const m = duel(5), [a, near, far, side, rear] = m.fighters;
    far.x = 480;
    side.y += 100;
    rear.x = 265;
    for (const f of m.fighters) f.recoverUntil = 999;
    m.combat.start(a, near, sword);
    const cast = a.cast;
    near.frozenUntil = nearIce ? cast.release + 1 : 0;
    far.frozenUntil = farIce ? cast.release + 10 : cast.release + 1;
    near.slowUntil = far.stunUntil = 100;
    while (m.tick < cast.end) m.step();
    assert.equal(a.x, cast.x + sword.range);
    const hits = m.combat.events.filter(e => e.cast === cast && e.kind === "damage");
    assert.deepEqual(hits.map(e => e.slot), [near.slot, far.slot]);
    assert.equal(side.data, 4000);
    assert.equal(rear.data, 4000);
    return hits.map(e => e.amount);
  }
  const [near, far] = slash(false, false);
  assert.deepEqual(slash(true, false), [near * 2, far]);
  assert.deepEqual(slash(false, true), [near, far * 2]);
});

const justiceKick = arm => config.arenaSkills.get("Justimon: " + arm + " Arm").find(s => s.name === "正义飞踢");

test("眩晕暂停共享和独立冷却，连续眩晕只延长重叠以外的时间，已就绪技能不受影响", () => {
  const m = duel(), [a, b] = m.fighters;
  a.recoverUntil = b.recoverUntil = 999;
  const skill = { ...sample("strike"), cooldown: 5, independentCooldown: 2 };
  m.combat.start(b, a, skill);
  while (b.cast) m.step();
  m.step();
  const shared = b.cooldownUntil, independent = b.skillCooldowns.get(skill);
  const progress = skillProgress(b, m.tick, m.tickRate), remaining = independent - m.tick;
  b.skillCooldowns.set(sword, m.tick - 1);
  const impact = { slot: a.slot, skill: justiceKick("Accel") };
  const start = m.tick;
  m.combat.collide(impact, b);
  while (m.tick < b.stunUntil) {
    m.step();
    if (m.tick === start + m.ticks(.5)) m.combat.collide(impact, b);
    assert.equal(skillProgress(b, m.tick, m.tickRate), progress);
    assert.equal(independentRemaining(b, skill, m.tick), remaining);
    assert.ok(!m.combat.onIndependentCooldown(b, sword));
  }
  assert.equal(m.tick, start + m.ticks(1.5));
  assert.equal(b.cooldownUntil, shared + m.ticks(1.5));
  assert.equal(b.skillCooldowns.get(skill), independent + m.ticks(1.5));
  m.step();
  assert.ok(skillProgress(b, m.tick, m.tickRate) > progress);
  assert.equal(independentRemaining(b, skill, m.tick), remaining - 1);
  while (m.tick < independent + m.ticks(1.5) - 1) m.step();
  assert.ok(m.combat.onIndependentCooldown(b, skill));
  m.step();
  assert.ok(!m.combat.onIndependentCooldown(b, skill));
});

test("加速武装使用青色箭头并击退，电击武装使用黄色电弧并穿透打断", () => {
  const accel = justiceKick("Accel"), blitz = justiceKick("Blitz");
  assert.equal(accel.effect, "accelKick");
  assert.equal(accel.element, "acceleration");
  assert.ok(accel.launch && !accel.interrupt);
  assert.equal(blitz.effect, "blitzKick");
  assert.equal(blitz.element, "lightning");
  assert.ok(blitz.interrupt && !blitz.launch && !blitz.backstep);
  assert.ok(!justiceKick("Critical").backstep);
});

test("加速武装沿锁定方向反向跳 100，贴墙缩短后跳，空踢落点始终相对起跳点前进 200", () => {
  for (const [start, sign, retreat] of [[300, 1, 100], [590, -1, 100], [arenaFloor.left + 25, 1, 25], [arenaFloor.right, -1, 0]]) {
    const m = duel(), [a, b] = m.fighters;
    a.x = start; b.x = start + sign * 180; b.recoverUntil = 999;
    m.combat.start(a, b, justiceKick("Accel"));
    const cast = a.cast;
    b.y = 430;
    while (m.tick < cast.release - 1) {
      m.step();
      assert.ok((a.x - a.previousX) * sign <= 0);
      assert.equal(a.facing, sign);
      assert.ok(m.inside(a, arenaFloor));
    }
    assert.equal(a.x, start - sign * retreat);
    while (a.cast) {
      m.step();
      assert.ok((a.x - a.previousX) * sign >= 0);
    }
    assert.equal(a.x, start + sign * 200);
    assert.deepEqual(cast.struck, []);
  }
});

test("加速武装后跳不命中或推开身后对手，前冲时才在首个对手处停下", () => {
  const m = duel(3), [a, b, behind] = m.fighters;
  b.x = 420; behind.x = 260;
  b.recoverUntil = behind.recoverUntil = 999;
  m.combat.start(a, b, justiceKick("Accel"));
  const cast = a.cast;
  assert.ok(inArea(cast, behind, settings.movement.bodyRadius));
  while (m.tick < cast.release - 1) m.step();
  assert.equal(a.x, 200);
  assert.equal(behind.x, 260);
  assert.equal(behind.data, 4000);
  assert.deepEqual(cast.struck, []);
  while (a.cast) m.step();
  assert.deepEqual(cast.struck, [behind.slot]);
  assert.ok(behind.push?.collision);
  assert.equal(b.data, 4000);
});

test("电击武装穿透多个敌人，蓄力和未完成的连发各在被打断时消耗半条", () => {
  const m = duel(3), [a, b, c] = m.fighters;
  m.combat.start(b, a, sample("chargedProjectile"));
  m.combat.start(c, a, { ...sample("volley"), windup: .1, interval: .4 });
  const charge = b.cast, volley = c.cast;
  m.combat.start(a, b, justiceKick("Blitz"));
  const kick = a.cast;
  while (m.tick < kick.end) m.step();
  assert.deepEqual(kick.struck, [b.slot, c.slot]);
  assert.ok(a.x > c.x && charge.cancelled && volley.cancelled);
  const interrupts = m.combat.events.filter(e => e.kind === "interrupt");
  assert.equal(interrupts.length, 2);
  for (const { tick, slot } of interrupts) {
    const f = m.fighters[slot];
    assert.equal(f.cooldownUntil, tick + m.ticks(f.lastCast.skill.cooldown / 2));
    assert.equal(skillProgress(f, tick, m.tickRate), .5);
    assert.equal(skillProgress(f, (tick + f.cooldownUntil) / 2, m.tickRate), .75);
    assert.equal(skillProgress(f, f.cooldownUntil, m.tickRate), 1);
  }
  assert.ok(!b.cast && !c.cast);
  assert.ok(m.combat.events.some(e => e.kind === "release" && e.cast === volley));
  while (m.tick <= charge.release) m.step();
  assert.ok(!m.combat.events.some(e => e.kind === "release" && e.cast === charge));
  assert.ok(!m.combat.shots.length);
});

test("电击飞踢按整条的 25% 扣减冷却进度，最低为零，恢复速度不变", () => {
  for (const [hitTick, expected] of [[12, 0], [72, .35], [120, .75]]) {
    const m = duel(), [a, b] = m.fighters;
    const kick = justiceKick("Blitz");
    m.combat.start(b, a, { ...sample("strike"), windup: .1, cooldown: 3.9, range: 10, lunge: 0 });
    a.recoverUntil = b.recoverUntil = 999;
    while (m.tick < hitTick - m.ticks(kick.windup)) m.step();
    m.combat.start(a, b, kick);
    while (m.tick < hitTick) m.step();
    assert.equal(skillProgress(b, m.tick, m.tickRate), expected);
    const fullTicks = hitTick === 120 ? m.ticks(3.9) : 120;
    const until = hitTick + Math.round((1 - expected) * fullTicks);
    assert.equal(b.cooldownUntil, until);
    while (a.cast) m.step();
    assert.equal(b.cooldownUntil, until);
    const losses = m.combat.events.filter(e => e.kind === "chargeLoss");
    assert.deepEqual(losses.map(e => e.amount), [hitTick === 12 ? 10 : 25]);
    assert.ok(skillProgress(b, until - 1, m.tickRate) < 1);
    assert.equal(skillProgress(b, until, m.tickRate), 1);
  }
});

test("电击飞踢逐个判断施法状态，打断不叠加扣条，未出招的目标也会被扣条", () => {
  const m = duel(4), [a, b, c, d] = m.fighters;
  m.combat.start(b, a, sample("chargedProjectile"));
  c.recoverUntil = d.recoverUntil = 999;
  c.cooldownUntil = 0;
  d.cooldownUntil = 30;
  m.combat.start(a, b, justiceKick("Blitz"));
  while (a.cast) m.step();
  const events = m.combat.events.filter(e => e.kind === "chargeLoss" || e.kind === "interrupt");
  assert.deepEqual(events.map(e => [e.slot, e.kind]), [[b.slot, "interrupt"], [c.slot, "chargeLoss"], [d.slot, "chargeLoss"]]);
  assert.equal(skillProgress(b, events[0].tick, m.tickRate), .5);
  assert.equal(skillProgress(c, events[1].tick, m.tickRate), .75);
  assert.equal(skillProgress(d, events[2].tick, m.tickRate), events[2].tick / 30 - .25);
  assert.equal(d.cooldownUntil, 38);
});

test("以首个命中点为准，电击武装穿过三个身位、临界武装两个，后续命中不延长", () => {
  for (const [arm, range, bodies] of [["Blitz", 300, 3], ["Critical", 200, 2]]) {
    const skill = justiceKick(arm);
    assert.equal(skill.range, range);
    for (const gap of [60, range]) {
      const m = duel(3), [a, b, c] = m.fighters;
      b.recoverUntil = c.recoverUntil = 999;
      b.x = a.x + gap;
      c.x = b.x + 60;
      const expected = b.x + bodies * 2 * settings.movement.bodyRadius;
      m.combat.start(a, gap === 60 ? c : b, skill);
      const cast = a.cast;
      while (a.cast) m.step();
      assert.deepEqual(cast.struck, [b.slot, c.slot]);
      assert.equal(a.x, expected);
    }
  }
});

test("电击武装能在 300 距离起手，空踢不追加穿透，靠墙不越界", () => {
  for (const miss of [true, false]) {
    const m = duel(), [a, b] = m.fighters;
    a.skills = config.arenaSkills.get("Justimon: Blitz Arm");
    a.cooldownUntil = 0;
    a.x = miss ? 300 : 500;
    b.x = a.x + 300;
    b.recoverUntil = 999;
    m.step();
    const cast = a.cast;
    assert.equal(cast?.skill, justiceKick("Blitz"));
    if (miss) b.y = 400;
    while (a.cast) m.step();
    assert.equal(a.x, miss ? cast.x + 300 : arenaFloor.right);
    assert.equal(cast.struck.length, miss ? 0 : 1);
  }
});

test("临界武装首次命中才回充至半条，踢空不返还，穿透多人只触发一次", () => {
  for (const miss of [false, true]) {
    const m = duel(3), [a, b, c] = m.fighters;
    b.recoverUntil = c.recoverUntil = 999;
    const skill = justiceKick("Critical");
    b.x = 440; c.x = 500;
    m.combat.start(a, b, skill);
    const cast = a.cast;
    if (miss) b.y = c.y = 400;
    while (m.tick < cast.release) m.step();
    assert.equal(a.cooldownUntil, cast.release + m.ticks(skill.cooldown));
    assert.ok(skillProgress(a, m.tick, m.tickRate) < .5);
    while (a.cast && !cast.struck.length) m.step();
    if (miss) {
      assert.equal(a.cooldownUntil, cast.release + m.ticks(skill.cooldown));
      assert.equal(a.x, cast.x + skill.range);
    } else {
      assert.equal(skillProgress(a, m.tick, m.tickRate), .5);
      assert.equal(a.cooldownUntil, m.tick + m.ticks(skill.cooldown / 2));
    }
    const until = a.cooldownUntil;
    while (a.cast) m.step();
    assert.equal(a.cooldownUntil, until);
    assert.equal(cast.struck.length, miss ? 0 : 2);
    assert.equal(m.combat.events.filter(e => e.kind === "refund").length, miss ? 0 : 1);
  }
});

test("临界武装前摇被打断只消耗半条，不额外触发命中回充", () => {
  const m = duel(), [a, b] = m.fighters;
  m.combat.start(b, a, { ...justiceKick("Critical"), windup: .6 });
  m.combat.start(a, b, justiceKick("Blitz"));
  while (b.cast) m.step();
  assert.equal(skillProgress(b, m.tick, m.tickRate), .5);
  assert.equal(b.cooldownUntil, m.tick + m.ticks(b.lastCast.skill.cooldown / 2));
  assert.ok(!m.combat.events.some(e => e.kind === "refund"));
});

test("加速武装飞踢伤害与撞击分开结算，撞墙只伤自己，撞人双方各受一次撞击并眩晕一秒", () => {
  for (const obstacle of ["fighter", "wall", "none"]) {
    const m = duel(obstacle === "fighter" ? 3 : 2), [a, b, c] = m.fighters;
    const skill = justiceKick("Accel");
    if (obstacle === "wall") { a.x = 650; b.x = 790; }
    else { b.x = 390; c.x = 490; }
    const start = b.x;
    b.recoverUntil = c.recoverUntil = 999;
    m.combat.start(a, b, skill);
    const cast = a.cast;
    while (a.cast) m.step();
    assert.deepEqual(cast.struck, [b.slot]);
    assert.ok(a.x < start && b.push?.collision);
    const damage = () => m.combat.events.filter(e => e.kind === "damage" && e.cast === cast);
    assert.deepEqual(damage().map(e => e.slot), [b.slot]);
    const afterKick = b.data;
    while (b.push) m.step();
    assert.equal(b.cooldownUntil, 999 + (obstacle === "none" ? 0 : m.tickRate));
    const impacts = damage().filter(e => e.collision);
    assert.deepEqual(impacts.map(e => e.slot), obstacle === "none" ? [] : obstacle === "wall" ? [b.slot] : [b.slot, c.slot]);
    assert.ok(impacts.every(e => e.source === a.slot && e.amount > 0 && e.tick === m.tick));
    assert.equal(a.data, 4000 + damage().reduce((sum, hit) => sum + Math.floor(hit.amount * settings.arena.lootRatio), 0));
    if (obstacle === "none") {
      assert.equal(b.data, afterKick);
      assert.ok(Math.abs(b.x - start - skill.launch.distance) < .001);
      assert.equal(b.stunUntil, 0);
      continue;
    }
    assert.equal(b.data, afterKick - impacts[0].amount);
    if (obstacle === "fighter") {
      assert.equal(c.data, 4000 - impacts[1].amount);
      assert.equal(c.stunUntil, m.tick + m.tickRate);
      assert.ok(!c.push);
      assert.equal(c.x - b.x, settings.movement.bodyRadius * 2);
    } else assert.equal(b.x, arenaFloor.right);
    assert.equal(b.stunUntil, m.tick + m.tickRate);
    b.cooldownUntil = b.recoverUntil = 0;
    const x = b.x, y = b.y;
    while (m.tick < b.stunUntil - 1) m.step();
    assert.equal(damage().length, 1 + impacts.length);
    assert.ok(!b.cast && b.x === x && b.y === y);
    m.step();
    assert.ok(b.cast || b.x !== x || b.y !== y);
  }
});

test("加速武装撞击能中断被撞者并同时淘汰两只，仅按实际损失返还资料", () => {
  const m = duel(3), [a, b, c] = m.fighters;
  const skill = justiceKick("Accel");
  b.x = 390; c.x = 490;
  b.recoverUntil = 999;
  m.combat.start(c, a, sample("chargedProjectile"));
  const charge = c.cast;
  m.combat.start(a, b, skill);
  while (a.cast) m.step();
  const start = a.data;
  b.data = 40; c.data = 60;
  while (b.push && !m.winner) m.step();
  assert.ok(charge.cancelled);
  assert.equal(skillProgress(c, m.tick, m.tickRate), .5);
  assert.equal(m.winner?.slot, a.slot);
  assert.equal(a.data, start + Math.floor(40 * settings.arena.lootRatio) + Math.floor(60 * settings.arena.lootRatio));
  assert.deepEqual(m.combat.events.filter(e => e.collision).map(e => e.amount), [40, 60]);
});

test("加速武装击退穿过缩圈线不会触发撞墙眩晕", () => {
  const m = duel(), [a, b] = m.fighters;
  m.tick = m.ticks((settings.arena.shrinkSeconds + settings.arena.suddenDeathSeconds) / 2);
  a.x = 510; b.x = 600;
  a.cooldownUntil = b.recoverUntil = b.dodgeReady = m.tick + m.tickRate * 2;
  m.combat.start(a, b, justiceKick("Accel"));
  while (a.cast || b.push) m.step();
  assert.ok(b.x > m.ring.right && b.x < arenaFloor.right);
  assert.equal(b.stunUntil, 0);
  assert.ok(!m.combat.events.some(e => e.collision));
});

test("锁定后离开预警区域可躲开，光束可贯穿而飞行弹命中首个目标即消失", () => {
  for (const type of Object.keys(types)) {
    const m = duel(), [a,b] = m.fighters;
    m.combat.start(a,b,sample(type));
    b.y = 450; b.x = 720; b.recoverUntil = 999;
    for (let i = 0; i < m.tickRate * 2; i++) m.step();
    assert.equal(b.data, 4000, type);
  }
  for (const type of ["beam", "projectile"]) {
    const m = duel(3), [a,b,c] = m.fighters;
    b.recoverUntil = c.recoverUntil = 999;
    m.combat.start(a,c,sample(type));
    for (let i = 0; i < m.tickRate; i++) m.step();
    assert.ok(b.data < 4000);
    assert.equal(c.data < 4000, type === "beam");
  }
});

test("同一帧双方都能命中，同归于尽时保留一名胜者", () => {
  const m = duel(), [a,b] = m.fighters;
  a.data = b.data = 10;
  m.combat.start(a,b,sample("strike"));
  m.combat.start(b,a,sample("strike"));
  for (let i = 0; i < m.tickRate; i++) m.step();
  assert.equal(m.combat.events.filter(e => e.kind === "damage").length, 2);
  assert.equal(m.winner.data, 1);
  assert.deepEqual(m.fighters.filter(f => f.data), [m.winner]);
});

test("侧移遵循反应时间和冷却，躲避时不免疫其他伤害", () => {
  const game = structuredClone(settings);
  game.arena.dodgeChance = 1;
  const m = new ArenaMatch(configure(game), prepareArenaBattle(config, [first], 21));
  const [a,b,c] = m.fighters;
  m.fighters.forEach((f,i) => {
    f.data = i < 3 ? 4000 : 0;
    f.cooldownUntil = 999;
    f.x = 320 + i * 90; f.y = 270;
  });
  m.combat.start(a,b,sample("beam"));
  const { start } = b.dodge;
  assert.ok(start >= m.ticks(.2) && start <= m.ticks(.5));
  while (m.tick < start) m.step();
  assert.equal(b.dodgeReady, start + m.ticks(3));
  m.combat.start(c,b,{ ...sample("nova"), windup: .04, radius: 160 });
  while (m.tick < start + 3) m.step();
  assert.ok(b.data < 4000);
  while (m.tick < start + m.ticks(.4)) m.step();
  assert.equal(b.dodge, undefined);
  m.combat.start(c,b,sample("beam"));
  assert.equal(b.dodge, undefined);
});

function dodgeDuel() {
  const game = structuredClone(settings);
  game.arena.dodgeChance = 1;
  game.arena.reactionSeconds = [.2, .2];
  const custom = configure(game);
  const m = new ArenaMatch(custom, prepareArenaBattle(custom, [first], 1));
  m.fighters.forEach((f, i) => Object.assign(f, {
    x: 300 + i * 60, y: 273, data: i < 2 ? 4000 : 0, cooldownUntil: 999, meleeOnly: true
  }));
  m.fighters[1].vx = 3;
  return m;
}

test("战斗龙卷风从释放起 5 秒内将自身闪避冷却缩短至 0.5 秒，以闪避开始时刻为准", () => {
  for (const offset of [-1, 0]) {
    const m = dodgeDuel(), [a, b] = m.fighters;
    a.dodgeReady = m.ticks(3);
    b.dodgeReady = b.recoverUntil = 999;
    m.combat.start(a, b, tornado);
    const { release } = a.cast;
    while (m.tick < release - 1) m.step();
    assert.equal(a.dodgeBoost, undefined);
    assert.equal(a.dodgeReady, m.ticks(3));
    m.step();
    const until = release + m.ticks(5);
    assert.equal(a.dodgeBoost.until, until);
    assert.equal(a.dodgeReady, release + m.ticks(.5));
    assert.equal(b.dodgeBoost, undefined);
    const attackTick = until + offset - m.ticks(.2);
    a.cooldownUntil = 999;
    while (m.tick < attackTick) m.step();
    b.x = a.x + 60; b.y = a.y;
    m.combat.start(b, a, sample("beam"));
    assert.equal(a.dodge.start, until + offset);
    assert.equal(a.dodgeReady, a.dodge.start + m.ticks(offset < 0 ? .5 : settings.arena.dodgeCooldown));
  }
});

test("战斗龙卷风释放后 5 秒内仅自身必定响应可闪避的攻击，期满恢复默认概率", () => {
  for (const [offset, roll, expected] of [[-1, .999999, true], [0, .35, false], [0, .349, true]]) {
    const m = duel(3), [a, b, c] = m.fighters;
    b.recoverUntil = c.recoverUntil = 999;
    m.combat.start(a, b, tornado);
    const attackTick = a.cast.release + m.ticks(5) + offset;
    a.cooldownUntil = 999;
    while (m.tick < attackTick) m.step();
    a.x = 360; b.x = 300; c.x = 420;
    a.y = b.y = c.y = 270;
    c.recoverUntil = c.dodgeReady = 0;
    m.random = () => roll;
    m.combat.start(b, a, sample("beam"));
    assert.equal(Boolean(a.dodge), expected);
    assert.equal(Boolean(c.dodge), roll < settings.arena.dodgeChance);
  }
});

test("战斗龙卷风前摇被打断不缩短闪避冷却", () => {
  const m = duel(), [a, b] = m.fighters;
  m.combat.start(a, b, tornado);
  m.combat.start(b, a, { ...sample("beam"), windup: .1, interrupt: true });
  while (a.cast) m.step();
  assert.ok(a.lastCast.cancelled);
  assert.equal(a.dodgeBoost, undefined);
  assert.equal(a.dodgeReady, 999);
});

test("闪避后不会在落点攻击或蓄力弹爆炸前折返危险区", () => {
  for (const type of ["targetArea", "chargedProjectile"]) {
    const m = dodgeDuel(), [a, b] = m.fighters;
    m.combat.start(a, b, sample(type));
    const cast = a.cast, end = b.dodge.end;
    let clear = false;
    while (a.cast || m.combat.shots.some(shot => shot.cast === cast)) {
      m.step();
      if (m.tick < end - 1) continue;
      const inside = inArea(cast, b, settings.movement.bodyRadius);
      if (clear) assert.equal(inside, false, type);
      if (!inside) clear = true;
    }
    assert.ok(clear, type);
    assert.equal(b.data, 4000, type);
    m.step();
    assert.ok(!b.dodge);
  }
});

test("落点里刷出肉时先避让，攻击结束后再回去拾取", () => {
  const m = dodgeDuel(), [a, b] = m.fighters;
  const meat = { kind: "meat", x: b.x, y: b.y, expiresAt: 999 };
  m.combat.start(a, b, { ...sample("targetArea"), windup: 2 });
  a.recoverUntil = 999;
  const cast = a.cast;
  while (a.cast) {
    m.step();
    const inside = inArea(cast, b, settings.movement.bodyRadius);
    if (m.items.includes(meat)) assert.equal(inside, false);
    else if (!inside) m.items.push(meat);
  }
  assert.ok(m.items.includes(meat));
  assert.equal(b.data, 4000);
  for (let i = 0; i < m.tickRate * 3 && m.items.includes(meat); i++) m.step();
  assert.equal(b.data, 4000 + settings.food.data);
});

test("DP倍率封顶，属性克制、自由和可变种独立结算", () => {
  const m = duel(), [a,b] = m.fighters;
  a.form = { ...a.form, attribute: "vaccine" };
  b.form = { ...b.form, attribute: "virus" };
  a.dp = b.dp + 50000;
  assert.equal(damageMultiplier(m,a,b,.5), 1.25 * 1.15);
  assert.equal(damageMultiplier(m,b,a,.5), .75 * .9);
  a.dp = b.dp;
  for (const attr of ["free", "variable"]) {
    a.form.attribute = attr;
    assert.equal(damageMultiplier(m,a,b,.5), 1.05);
    assert.equal(damageMultiplier(m,b,a,.5), 1.1);
  }
});

test("灼烧持续三秒、减速持续两秒、风击退和暗属性吸收均生效", () => {
  for (const status of ["burn", "slow", "push", "drain"]) {
    const m = duel(), [a,b] = m.fighters;
    b.recoverUntil = 999;
    m.combat.start(a,b,{ ...sample("strike"), damage: 400, status });
    const release = a.cast.release;
    while (m.tick < release) m.step();
    if (status === "slow") assert.equal(b.slowUntil, m.tick + 2 * m.tickRate);
    if (status === "push") { const x = b.x; m.step(); assert.ok(b.x > x); }
    if (status === "drain") assert.equal(a.data - 4000, Math.floor((4000 - b.data) * .4));
    if (status === "burn") {
      const before = b.data, damage = b.burn.damage;
      a.cooldownUntil = 999;
      for (let i = 0; i < 3 * m.tickRate; i++) m.step();
      assert.equal(b.data, before - damage * 3);
      assert.equal(b.burn, undefined);
    }
  }
});

test("高刷新率下两次逻辑更新之间平滑移动，暂停和恢复不额外推进比赛", () => {
  const match = new ArenaMatch(config, prepareArenaBattle(config, [first], 18));
  const clock = new SimulationClock(match.tickRate);
  const step = () => match.step();
  const fighter = match.fighters[0];
  const x = fighter.x, y = fighter.y;
  clock.resume(0);
  clock.advance(1500 / match.tickRate, step);
  const halfway = arenaPosition(fighter, clock.interpolation);
  assert.equal(halfway.x, (x + fighter.x) / 2);
  assert.equal(halfway.y, (y + fighter.y) / 2);
  clock.pause();
  clock.advance(1000, step);
  clock.resume(5000);
  clock.advance(5000 + 250 / match.tickRate, step);
  assert.ok(Math.abs(clock.interpolation - .75) < 1e-9);
  assert.equal(match.tick, 1);
});

test("1 至 8 名同阶段选手入场，补位使用真人平均值和同阶段图鉴", () => {
  const solo = prepareArenaBattle(config, [first], 123);
  assert.equal(solo.seats.length, ARENA_SEATS);
  assert.equal(solo.seats.filter(seat => seat.bot).length, 7);
  assert.ok(solo.seats.slice(1).every(seat => seat.growthDp === first.growthDp && seat.data === first.data));
  const battle = prepareArenaBattle(config, [first, second], 89);
  assert.deepEqual(battle, prepareArenaBattle(config, [first, second], 89));
  assert.ok(battle.seats.slice(2).every(seat => seat.bot && seat.growthDp === 2011 && seat.data === 4951));
  assert.ok(battle.seats.every(seat => config.forms.get(seat.formId).stage === 6));
  assert.equal(new Set(battle.seats.map(seat => seat.formId)).size, ARENA_SEATS);
  const full = prepareArenaBattle(config, Array(8).fill(first), 123);
  assert.equal(full.seats.filter(seat => seat.bot).length, 0);
  const rare = arenaEntry(config, "Imperialdramon: Paladin Mode", 0, 4000);
  const rareBattle = prepareArenaBattle(config, [rare], 12);
  assert.equal(rareBattle.seats.length, ARENA_SEATS);
  assert.ok(rareBattle.seats.every(seat => config.forms.get(seat.formId).stage === config.forms.get(rare.formId).stage));
  assert.throws(() => prepareArenaBattle(config, [], 1), /1 至 8/);
  assert.throws(() => prepareArenaBattle(config, Array(9).fill(first), 1), /1 至 8/);
  assert.throws(() => prepareArenaBattle(config, [first, arenaEntry(config, "Agumon", 0, 4000)], 1), /同一养成阶段/);
});

test("关闭限制阶级后能跨阶对战，DP 保留各自阶级的基准且与报名顺序无关", () => {
  const low = arenaEntry(config, "Magnamon", 300, 4200);
  const originalDp = entry => new ArenaMatch(config, prepareArenaBattle(config, [entry], 42)).fighters[0].dp;
  const expected = [originalDp(low), originalDp(first)];
  assert.ok(expected[0] < expected[1]);
  assert.throws(() => prepareArenaBattle(config, [low], 42, false, false), /2 至 8/);
  for (const entries of [[low, first], [first, low]]) {
    const battle = prepareArenaBattle(config, entries, 42, false, false);
    const replay = readArenaCode(config, encodeArenaBattle(config, battle)).battle;
    assert.deepEqual(replay, battle);
    const match = new ArenaMatch(config, replay);
    assert.deepEqual(match.fighters.map(f => f.dp), entries[0] === low ? expected : [...expected].reverse());
    while (!match.winner && match.elapsed < 180) match.step();
    assert.ok(match.winner);
  }
});

test("混阶补位按已报名个体的阶级抽取，比赛码不接受额外阶级的补位", () => {
  const low = arenaEntry(config, "Agumon", 0, 4000);
  const entries = [low, first, second];
  const stageOf = seat => config.forms.get(seat.formId).stage;
  const build = seed => prepareArenaBattle(config, entries, seed, true, false);
  const battle = build(89);
  assert.deepEqual(build(89), battle);
  assert.deepEqual(readArenaCode(config, encodeArenaBattle(config, battle)).battle, battle);
  assert.deepEqual(prepareArenaBattle(config, [first], 89, true, false), prepareArenaBattle(config, [first], 89));
  let lowCount = 0, total = 0;
  for (let seed = 1; seed <= 128; seed++) {
    const seats = build(seed * 7919).seats;
    assert.equal(seats.length, ARENA_SEATS);
    for (const seat of seats.slice(entries.length)) {
      assert.ok(seat.bot);
      assert.ok([stageOf(low), stageOf(first)].includes(stageOf(seat)));
      if (stageOf(seat) === stageOf(low)) lowCount++;
      total++;
    }
  }
  assert.ok(lowCount / total > .25 && lowCount / total < .42);
  battle.seats.at(-1).formId = "Fladramon";
  assert.throws(() => readArenaCode(config, encodeArenaBattle(config, battle)), /比赛阵容无效/);
});

test("关闭自动补全后仅允许 2 至 8 只同阶数码兽参赛，比赛码保留实际阵容", () => {
  for (const count of [0, 1, ARENA_SEATS + 1]) {
    assert.throws(() => prepareArenaBattle(config, Array(count).fill(first), 42, false), /2 至 8/);
  }
  assert.throws(() => prepareArenaBattle(config, [first, arenaEntry(config, "Agumon", 0, 4000)], 42, false), /同一养成阶段/);
  for (let count = 2; count <= ARENA_SEATS; count++) {
    const entries = [first, ...Array(count - 1).fill(second)];
    const battle = prepareArenaBattle(config, entries, 42, false);
    assert.deepEqual(battle.seats, entries.map(entry => ({ ...entry, bot: false })));
    assert.deepEqual(readArenaCode(config, encodeArenaBattle(config, battle)).battle, battle);
  }
  const solo = { seed: 42, seats: [{ ...first, bot: false }] };
  assert.throws(() => readArenaCode(config, encodeArenaBattle(config, solo)), /比赛阵容无效/);
});

test("两只数码兽单独对战时从擂台两侧出发并决出胜者", () => {
  const match = new ArenaMatch(config, prepareArenaBattle(config, [first, second], 89, false));
  const [a, b] = match.fighters;
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 300);
  while (!match.winner && match.elapsed < 180) match.step();
  assert.ok(match.winner === a || match.winner === b);
  assert.equal(match.fighters.filter(fighter => fighter.data > 0).length, 1);
});

test("仅展示栏个体可报名或生成对战码，同形态按个体读取", () => {
  const world = new World(config, 13);
  const a = world.addDigimon(first.formId, first.data);
  const b = world.addDigimon(first.formId, 5522);
  a.dpBonus = first.growthDp;
  b.dpBonus = 382;
  assert.equal(showcaseArenaEntry(world, a.id), undefined);
  assert.equal(encodeArenaEntry(world, a.id), undefined);
  assert.ok(world.retire(a.id));
  assert.deepEqual(showcaseArenaEntry(world, a.id), first);
  assert.equal(encodeArenaEntry(world, b.id), undefined);
  assert.ok(world.retire(b.id));
  assert.deepEqual(readArenaCode(config, encodeArenaEntry(world, a.id)).entry, first);
  assert.deepEqual(readArenaCode(config, encodeArenaEntry(world, b.id)).entry,
    { formId: first.formId, growthDp: 382, data: 5522 });
});

test("艾可萨兽按展示栏资料固定体型，对战码、比赛码和场内资料变化都保留各自尺寸", () => {
  const world = new World(config, 13);
  const entries = [360_000, 60_000].map(data => {
    const body = world.addDigimon("Examon", 5000);
    body.data = data;
    assert.ok(world.retire(body.id));
    const entry = showcaseArenaEntry(world, body.id);
    assert.equal(entry.data, settings.arena.dataCap);
    assert.deepEqual(readArenaCode(config, encodeArenaEntry(world, body.id)).entry, entry);
    return entry;
  });
  const battle = prepareArenaBattle(config, entries, 99);
  const replay = readArenaCode(config, encodeArenaBattle(config, battle)).battle;
  assert.deepEqual(replay, battle);
  const match = new ArenaMatch(config, replay);
  const [large, small] = match.fighters;
  const dimensions = () => [large, small].map(f => [f.grownSprite.width, f.grownSprite.height]);
  assert.deepEqual(dimensions(), [[288, 252], [128, 112]]);
  assert.equal(large.data, settings.arena.dataCap);
  large.data = 1;
  match.items.push({ kind: "meat", x: large.x, y: large.y, expiresAt: 10 });
  match.step();
  assert.equal(large.data, 1 + settings.food.data);
  assert.deepEqual(dimensions(), [[288, 252], [128, 112]]);
});

test("展示栏可连续报名同阶个体，移除后可重选，满员后停止报名", () => {
  const world = new World(config, 13);
  const ids = ["Magnamon", "War Greymon", "Magnamon", ...Array(6).fill("Rapidmon (Armor)"), "Fladramon"].map(formId => {
    const fighter = world.addDigimon(formId, 5000);
    assert.ok(world.retire(fighter.id));
    return fighter.id;
  });
  const players = [];
  const choices = () => arenaShowcaseChoices(world, players).map(item => item.id);
  assert.deepEqual(choices(), ids);
  for (const id of ids.slice(0, ARENA_SEATS)) {
    assert.equal(choices()[0], id);
    players.push({ entry: showcaseArenaEntry(world, id), showcaseId: id });
    assert.ok(!choices().includes(id));
    assert.ok(!choices().includes(ids.at(-1)));
  }
  assert.deepEqual(choices(), []);
  players.splice(1, 1);
  assert.deepEqual(choices(), [ids[1], ids[8]]);
  assert.deepEqual(arenaShowcaseChoices(world, players, false).map(item => item.id), [ids[1], ids[8], ids[9]]);
  players.splice(0, players.length, { entry: arenaEntry(config, "Metal Greymon", 0, 5000) });
  assert.deepEqual(choices(), [ids[9]]);
  players.pop();
  assert.deepEqual(choices(), ids);
});

test("对战码和比赛码可以往返传输，拒绝无法确认来源的旧个人码", () => {
  const world = new World(config, 16);
  const a = world.addDigimon(first.formId, first.data);
  a.dpBonus = first.growthDp;
  world.retire(a.id);
  const entryCode = encodeArenaEntry(world, a.id);
  assert.deepEqual(readArenaCode(config, entryCode).entry, first);
  assert.throws(() => readArenaCode(config, "DD1-WyJXYXIgR3JleW1vbiIsMTAxMCw0MDAxXQ"), /展示栏/);
  assert.throws(() => readArenaCode(config, "DD2-@@@"), /对战码或比赛码/);
  assert.throws(() => readArenaCode(config, "DD2-" + btoa(JSON.stringify([first.formId,-1,4000])).replace(/=+$/, "")), /数据无效/);
  const battle = prepareArenaBattle(config, [first, second], 0);
  const code = encodeArenaBattle(config, battle);
  assert.deepEqual(readArenaCode(config, code).battle, battle);
  const changed = structuredClone(settings);
  changed.arena.proteinDp++;
  assert.throws(() => readArenaCode(configure(changed), code), /规则不一致/);
  const modified = structuredClone(types);
  modified.dash.range++;
  const edited = withArenaSkills(config, modified, effects);
  assert.throws(() => readArenaCode(edited, code), /规则不一致/);
  assert.deepEqual(readArenaCode(edited, entryCode).entry, first);
});

test("蛋白质可以反复拾取，每次刷新 20 秒的 500 DP 增益", () => {
  const battle = prepareArenaBattle(config, [first], 51);
  const match = new ArenaMatch(config, battle);
  const fighter = match.fighters[0];
  const duration = 20 * match.tickRate;
  for (const tick of [0, 100, 220]) {
    match.tick = tick;
    match.items.push({ kind: "protein", x: fighter.x, y: fighter.y, expiresAt: tick + 5 });
    match.step();
    assert.equal(match.items.length, 0);
    assert.equal(fighter.proteinUntil, tick + 1 + duration);
    assert.equal(match.combatDp(fighter), fighter.dp + 500);
  }
  match.tick = fighter.proteinUntil - 1;
  assert.equal(match.combatDp(fighter), fighter.dp + 500);
  match.step();
  assert.equal(match.combatDp(fighter), fighter.dp);
});

test("角斗场的肉增加本局资料，参赛快照保持原始入场值", () => {
  const battle = prepareArenaBattle(config, [first], 6);
  const match = new ArenaMatch(config, battle);
  const fighter = match.fighters[0];
  match.items.push({ kind: "meat", x: fighter.x, y: fighter.y, expiresAt: 10 });
  match.step();
  assert.equal(fighter.data, first.data + settings.food.data);
  assert.equal(battle.seats[0].data, first.data);
});

test("同一个比赛码得出一致的胜者，每局结算时只剩一只数码兽", () => {
  const finish = (battle) => {
    const match = new ArenaMatch(config, battle);
    while (!match.winner && match.tick < match.tickRate * 180) match.step();
    assert.ok(match.winner);
    assert.deepEqual(match.fighters.filter(fighter => fighter.data > 0), [match.winner]);
    return { tick: match.tick, winner: match.winner.slot, fighters: match.fighters };
  };
  for (const seed of [0, 1, 6, 129, 293, 8591]) {
    const battle = prepareArenaBattle(config, [first, second], seed);
    assert.deepEqual(finish(battle), finish(readArenaCode(config, encodeArenaBattle(config, battle)).battle));
  }
});

test("等距开局时，三角函数末位误差不会改变选敌与回放结果", t => {
  const roster = ["War Greymon", "Metal Garurumon", "Hououmon", "Black War Greymon", "Beelzebumon"];
  const battle = prepareArenaBattle(config, roster.map(id => arenaEntry(config, id, 1450, 5400)), 3);
  function play() {
    const m = new ArenaMatch(config, battle);
    m.step();
    const targets = m.fighters.map(f => f.opponentSlot);
    while (!m.winner && m.elapsed < 180) m.step();
    return [targets, m.tick, m.winner.slot, m.winner.data];
  }
  const expected = play();
  for (const key of ["sin", "cos", "atan2", "acos", "asin", "hypot"]) {
    const original = Math[key];
    t.mock.method(Math, key, (...args) => original(...args) * (1 + Number.EPSILON));
  }
  assert.deepEqual(play(), expected);
});
