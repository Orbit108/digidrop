import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ARENA_SEATS, ArenaMatch, arenaEntry, arenaFloor, prepareArenaBattle } from "../dist/js/arena.js";
import { encodeArenaBattle, encodeArenaEntry, readArenaCode, showcaseArenaEntry } from "../dist/js/arena-code.js";
import { World } from "../dist/js/world.js";
import { createConfig } from "../dist/js/config.js";
import { arenaPosition, hazardPhase, pickArenaFighter } from "../dist/js/arena-view.js";
import { arenaShowcaseChoices } from "../dist/js/arena-ui.js";
import { withArenaSkills } from "../dist/js/arena-skills.js";
import { damageMultiplier, inArea, skillProgress } from "../dist/js/arena-combat.js";
import { SimulationClock } from "../dist/js/simulation-clock.js";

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

function duel(n = 2) {
  const match = new ArenaMatch(config, prepareArenaBattle(config, [first, second], 0));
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

const justiceKick = arm => config.arenaSkills.get("Justimon: " + arm + " Arm").find(s => s.name === "正义飞踢");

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
    assert.equal(b.cooldownUntil, 999);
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

test("展示栏可连续报名同阶个体，移除后可重选，满员后停止报名", () => {
  const world = new World(config, 13);
  const ids = ["Magnamon", "Nidhoggmon", "Magnamon", ...Array(6).fill(first.formId), "Examon"].map(formId => {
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
  players.splice(0, players.length, { entry: first });
  assert.deepEqual(choices(), ids.slice(0, -1));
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
