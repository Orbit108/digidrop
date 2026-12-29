import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createConfig } from "../.build/js/config.js";
import { spriteScaleForData } from "../.build/js/body-size.js";
import { resolveCombat } from "../.build/js/combat.js";
import { evolutionBranches, evolutionOptions } from "../.build/js/evolution.js";
import { evolutionGraph } from "../.build/js/evolution-graph.js";
import { jogressPhase, jogressPosition, jogressScale } from "../.build/js/field-effects.js";
import { executeGmCommand, gmCompletions } from "../.build/js/gm-console.js";
import { decodeSave } from "../.build/js/save.js";
import { SimulationClock } from "../.build/js/simulation-clock.js";
import { spriteGlowColor } from "../.build/js/sprites.js";
import { World } from "../.build/js/world.js";
import { Renderer } from "../.build/js/renderer.js";

const [settings, catalog] = await Promise.all(["game", "catalog"].map(async name =>
  JSON.parse(await readFile(new URL(`../public/data/${name}.json`, import.meta.url), "utf8"))));
const babyI = settings.evolution.stages["1"];
const babyII = settings.evolution.stages["2"];
const babyGrowth = settings.growth.amount * settings.growth.dataGainPercent / 100;
const make = (editSettings = () => {}) => {
  const game = structuredClone(settings);
  editSettings(game);
  return new World(createConfig(game, catalog), 475849);
};
const stepFor = (world, seconds) => {
  for (let i = 0; i < world.ticks(seconds); i++) world.step();
};
const add = (world, name, data, x = 480, y = 290) => {
  const body = {
    kind: "creature", formId: name, id: world.state.nextId++, data, dpBonus: 0, x, y,
    bornAt: world.state.tick, vx: 0, vy: 0, facing: 1, nextGrowth: world.state.tick + 1_000_000,
    nextTurn: world.state.tick + 1_000_000, coolUntil: 0, target: null, history: { complete: true, ancestors: [] }
  };
  world.state.entities.push(body);
  world.state.energy -= settings.energy.eggCost;
  return body;
};
const invariant = world => assert.equal(
  world.state.energy + world.state.entities.length * settings.energy.eggCost,
  settings.energy.initial + world.capacity - settings.progression.initialCapacity
);

test("GM 命令按名称或形态 ID 添加个体，保留容量和存档规则", () => {
  const world = make();
  assert.equal(executeGmCommand(world, "addDigimon XV兽 --data 20000").ok, true);
  assert.equal(executeGmCommand(world, "addDigimon metal greymon").ok, true);
  const [exVeemon, metalGreymon] = world.state.entities;
  assert.equal(exVeemon.formId, "XV-mon");
  assert.equal(exVeemon.data, 20_000);
  assert.equal(exVeemon.history.complete, false);
  assert.equal(metalGreymon.formId, "Metal Greymon");
  assert.ok(metalGreymon.data >= settings.egg.initialDataMin && metalGreymon.data <= settings.egg.initialDataMax);
  assert.ok(world.state.discovered.includes("XV-mon"));
  assert.equal(world.state.stats.hatched, 0);
  assert.equal(world.state.energy, 4);
  const saved = JSON.stringify(world.state);
  assert.deepEqual(decodeSave(saved, world.config).entities, world.state.entities);
  assert.match(executeGmCommand(world, "addDigimon 拉比兽").message, /Rapidmon \(Armor\)/);
  assert.equal(executeGmCommand(world, "addDigimon 未知形态").ok, false);
  assert.equal(executeGmCommand(world, "addDigimon Agumon --data -1").ok, false);
  assert.equal(JSON.stringify(world.state), saved);
  for (let i = 2; i < world.capacity; i++) assert.equal(executeGmCommand(world, "addDigimon XV-mon").ok, true);
  assert.equal(world.state.energy, 0);
  assert.equal(world.state.entities.length, world.capacity);
  assert.equal(executeGmCommand(world, "addDigimon XV-mon").ok, false);
  assert.equal(executeGmCommand(make(game => { game.gm.enabled = false; }), "addDigimon XV-mon").ok, false);
});

test("GM 行内补全只提供命令、名称、形态 ID 或参数的剩余文字", () => {
  const { forms } = make().config;
  assert.deepEqual(gmCompletions(forms, " AD"), ["dDigimon ", "dRelic ", "dArmor "]);
  assert.equal(gmCompletions(forms, "addDigimon  飞虫")[0], "兽 ");
  assert.equal(gmCompletions(forms, "addDigimon metal grey")[0], "mon ");
  assert.deepEqual(gmCompletions(forms, "addDigimon 拉比兽"), []);
  assert.deepEqual(gmCompletions(forms, "addDigimon Rapidm"), ["on ", "on (Armor) "]);
  assert.equal(gmCompletions(forms, "addDigimon Rapidmon (Armor) --d")[0], "ata ");
  assert.deepEqual(gmCompletions(forms, "addDigimon 飞虫兽 --data 20000"), []);
});

test("下蛋固定扣费，孵化结果在落地前已确定，能量不足时不生成新蛋", () => {
  const world = make();
  for (let i = 0; i < settings.energy.initial; i++) assert.equal(world.drop({ x: 300, y: 250 }), true);
  assert.equal(world.drop({ x: 300, y: 250 }), false);
  const ids = world.state.entities.map(egg => egg.formId);
  assert.ok(world.config.eggs.every(([id]) => world.config.forms.get(id).stage === 1));
  invariant(world);
  stepFor(world, settings.egg.fallSeconds);
  assert.ok(world.state.entities.every(egg => egg.kind === "egg"));
  stepFor(world, settings.egg.hatchSeconds);
  assert.deepEqual(world.state.entities.map(creature => creature.formId), ids);
  assert.ok(world.state.entities.every(creature => creature.kind === "creature" && world.form(creature).stage === 1
    && creature.data >= 2600 && creature.data <= 2800));
  invariant(world);
});

test("首次图鉴激活、完全体进化和展示分别加经验，达到扩容级时只发一次能量", () => {
  const game = structuredClone(settings);
  game.progression.firstLevelXp = 120;
  game.progression.xpIncreasePerLevel = 20;
  const singleEggCatalog = structuredClone(catalog);
  const firstHatch = singleEggCatalog.species.find(form => form.eggWeight > 0);
  for (const form of singleEggCatalog.species) {
    if (form !== firstHatch) delete form.eggWeight;
  }
  const config = createConfig(game, singleEggCatalog);
  const world = new World(config, 475849);
  const { discoveryXp, evolutionXp, showcaseXp, initialCapacity } = game.progression;
  assert.equal(world.drop({ x: 230, y: 365 }), true);
  assert.equal(world.drop({ x: 300, y: 365 }), true);
  stepFor(world, game.egg.fallSeconds + game.egg.hatchSeconds);
  assert.equal(world.state.experience, discoveryXp);
  assert.deepEqual(world.state.discovered, [firstHatch.id]);

  const mature = add(world, "Greymon", 100, 700);
  mature.target = { id: "Metal Greymon", completesAt: world.state.tick + 1 };
  world.step();
  assert.equal(world.state.experience, discoveryXp * 2 + evolutionXp);
  assert.equal(world.progress.level, 2);
  assert.equal(world.capacity, initialCapacity);

  const before = world.usedCapacity;
  assert.equal(world.retire(mature.id), false);
  const emeritus = add(world, "Mihiramon", 200, 800);
  assert.equal(world.retire(emeritus.id), true);
  assert.equal(world.retire(emeritus.id), false);
  assert.equal(world.state.experience, discoveryXp * 2 + evolutionXp + showcaseXp);
  assert.equal(world.progress.level, 3);
  assert.equal(world.capacity, initialCapacity + 1);
  assert.equal(world.usedCapacity, before + 1);

  const resumed = new World(config, 0, decodeSave(JSON.stringify(world.state), config));
  assert.deepEqual(resumed.progress, world.progress);
  assert.equal(resumed.state.energy, world.state.energy);
  const second = add(resumed, "Greymon", 100, 850);
  second.target = { id: "Metal Greymon", completesAt: resumed.state.tick + 1 };
  resumed.step();
  assert.equal(resumed.state.experience, world.state.experience + evolutionXp);
});

test("旧档保留已占容量，容量封顶后仍可升级", () => {
  const world = make();
  const old = { ...world.state, version: 6, energy: settings.field.capacity - 2, discovered: ["Agumon"] };
  const restored = new World(world.config, 0, decodeSave(JSON.stringify(old), world.config));
  assert.equal(restored.state.experience, 0);
  assert.equal(restored.capacity, old.energy);
  assert.equal(restored.state.energy, old.energy);

  const late = { ...restored.state, experience: 10_000_000 };
  const highLevel = new World(world.config, 0, decodeSave(JSON.stringify(late), world.config));
  const lastCapacityLevel = 1 + (settings.field.capacity - settings.progression.initialCapacity) * settings.progression.levelsPerSlot;
  assert.ok(highLevel.progress.level > lastCapacityLevel);
  assert.equal(highLevel.capacity, settings.field.capacity);
  assert.equal(highLevel.nextCapacityLevel, undefined);
});

test("投肉冷却一秒，刷新后延续且不影响投蛋", () => {
  const world = make();
  const point = { x: 480, y: 290 };
  assert.equal(world.placeMeat({ ...point, x: NaN }), false);
  assert.equal(world.meatCooldownTicks, 0);
  assert.equal(world.placeMeat(point), true);
  assert.equal(world.placeMeat(point), false);
  assert.equal(world.drop(point), true);
  stepFor(world, 0.5);

  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  const remainingTicks = world.ticks(1) - world.ticks(0.5);
  assert.equal(resumed.meatCooldownTicks, remainingTicks);
  for (let i = 0; i < remainingTicks - 1; i++) resumed.step();
  assert.equal(resumed.placeMeat(point), false);
  resumed.step();
  assert.equal(resumed.placeMeat(point), true);
  assert.equal(resumed.meat.length, 2);
});

test("手动投放的肉从空中落下，落地后每块提供 1000 整数资料", () => {
  const world = make();
  const eater = add(world, "Gabumon", 100);
  const energy = world.state.energy;
  const capacity = world.usedCapacity;
  assert.ok(world.placeMeat(eater));
  assert.equal(world.meat[0].data, 1000);
  const dropped = world.meat[0];
  assert.deepEqual(dropped.flight, {
    kind: "drop", from: { x: eater.x, y: eater.y - settings.egg.dropHeight },
    startsAt: 0, landsAt: world.ticks(settings.egg.fallSeconds)
  });
  while (world.state.tick < dropped.flight.landsAt - 1) world.step();
  assert.equal(eater.data, 100);
  assert.equal(dropped.data, 1000);
  stepFor(world, .5);
  assert.equal(eater.data, 600);
  assert.equal(world.meat[0].data, 500);
  assert.equal(world.state.energy, energy);
  assert.equal(world.usedCapacity, capacity);

  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  stepFor(resumed, .5);
  assert.equal(resumed.state.entities.find(entity => entity.id === eater.id).data, 1100);
  assert.equal(resumed.meat.length, 0);
  assert.equal(resumed.state.stats.battles, 0);
});

test("幼年期Ⅰ和Ⅱ会靠近落地的肉，并以一半速度获得整数资料", () => {
  for (const formId of ["Botamon", "Koromon"]) {
    const world = make(game => { game.behavior.tacticChance.forage = 1; });
    const baby = add(world, formId, 100, 440);
    assert.ok(world.placeMeat({ x: 480, y: 290 }));
    const { landsAt } = world.meat[0].flight;
    while (world.state.tick < landsAt - 1) world.step();
    assert.equal(baby.data, 100);
    assert.equal(baby.vx, 0);
    world.step();
    assert.ok(baby.vx > 0);
    while (baby.data === 100 && world.state.tick < landsAt + world.ticks(2)) world.step();
    const atFirstBite = baby.data;
    assert.ok(atFirstBite > 100 && Number.isInteger(atFirstBite));
    assert.equal(world.combatDp(baby), null);
    stepFor(world, 1);
    assert.equal(baby.data - atFirstBite, 500);
    assert.equal(world.meat[0].data + baby.data - 100, 1000);
    stepFor(world, 1);
    assert.equal(baby.data, 1100);
    assert.equal(world.meat.length, 0);
  }
});

test("多个个体共享肉的剩余资料，拖拽和进化时不进食", () => {
  const world = make();
  const first = add(world, "Gabumon", 0, 457);
  const second = add(world, "Agumon", 0, 503);
  const evolving = add(world, "Agumon", 0, 480);
  evolving.target = { id: world.form(evolving).evolutions[0], completesAt: world.ticks(10) };
  world.placeMeat({ x: 480, y: 290 });
  assert.ok(world.beginDrag(first.id));
  while (world.state.tick < world.meat[0].flight.landsAt - 1) world.step();
  world.step();
  assert.equal(first.data, 0);
  assert.equal(evolving.data, 0);
  assert.ok(second.data > 0);
  world.cancelDrag();
  stepFor(world, .5);
  assert.equal(first.data + second.data, 1000);
  assert.equal(evolving.data, 0);
  assert.equal(world.meat.length, 0);
});

test("数据种在强敌附近优先靠近落地的肉，停下吃完后再避战", () => {
  const world = make(config => { config.behavior.tacticChance.forage = 1; });
  const gatherer = add(world, "Gabumon", 100);
  add(world, "Greymon", 100, 550);
  world.placeMeat({ x: 480, y: 350 });
  gatherer.nextTurn = world.meat[0].flight.landsAt;
  while (world.state.tick < world.meat[0].flight.landsAt) world.step();
  assert.ok(gatherer.vy > 0 && Math.abs(gatherer.vx) < 1e-9);
  stepFor(world, 1.5);
  assert.ok(gatherer.data > 100);
  assert.equal(gatherer.vx, 0);
  assert.equal(gatherer.vy, 0);
  for (let i = 0; i < world.ticks(1) && world.meat.length; i++) world.step();
  assert.equal(gatherer.data, 100 + settings.food.data);
  assert.equal(world.meat.length, 0);
  const nextTurn = gatherer.nextTurn;
  while (world.state.tick < nextTurn) world.step();
  assert.ok(gatherer.vx < 0);
});

test("数据种在肉落地前避战，病毒找低阶，疫苗找同阶，自由与可变种随机选择并保存策略", () => {
  const game = () => make(config => { config.behavior.tacticChance = { forage: 1, huntLower: 1, duel: 1 }; });
  const forage = game();
  const gatherer = add(forage, "Gabumon", 100);
  const threat = add(forage, "Greymon", 100, 550);
  forage.placeMeat({ x: 480, y: 370 });
  gatherer.nextTurn = 0;
  forage.step();
  assert.ok(gatherer.vx < 0);
  forage.recycle(threat.id);
  while (forage.state.tick < forage.meat[0].flight.landsAt - 1) forage.step();
  gatherer.nextTurn = forage.state.tick;
  forage.step();
  assert.ok(gatherer.vy > 0 && Math.abs(gatherer.vy) > Math.abs(gatherer.vx));

  for (const [formId, axis] of [["Devimon", "vy"], ["Greymon", "vx"]]) {
    const hunt = game();
    const actor = add(hunt, formId, 100);
    add(hunt, "Togemon", 100, 540);
    add(hunt, "Gabumon", 100, 480, 365);
    actor.nextTurn = 0;
    hunt.step();
    assert.ok(actor[axis] > 0);
    assert.ok(Math.abs(actor[axis === "vx" ? "vy" : "vx"]) < 1e-9);
  }

  for (const formId of ["V-mon", "Agnimon"]) {
    const world = game();
    const individual = add(world, formId, 100);
    individual.nextTurn = 0;
    world.step();
    assert.ok(["forage", "huntLower", "duel"].includes(individual.tactic?.kind));
    const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
    assert.deepEqual(resumed.state.entities[0].tactic, individual.tactic);
    resumed.state.entities[0].nextTurn = resumed.state.tick;
    resumed.step();
    assert.deepEqual(resumed.state.entities[0].tactic, individual.tactic);
  }
});

test("幼年期依次完成两次自然进化，进化期间不可交战", () => {
  const world = make();
  const baby = add(world, "Botamon", babyI.threshold - babyGrowth);
  const other = add(world, "War Greymon", 90_000, 492);
  world.step();
  assert.equal(world.state.stats.battles, 0);
  baby.nextGrowth = world.state.tick + 1;
  world.step();
  assert.ok(world.form(baby).evolutions.includes(baby.target.id));
  assert.equal(world.config.forms.get(baby.target.id).stage, 2);
  assert.equal(baby.data, babyI.threshold - 75);
  assert.equal(world.state.stats.battles, 0);
  stepFor(world, 2.9);
  assert.equal(world.state.stats.battles, 0);
  assert.equal(other.data, 90_000);
  other.x = 800;
  stepFor(world, .1);
  assert.equal(baby.target, null);
  assert.equal(world.form(baby).stage, 2);
  assert.equal(world.form(baby).dp, null);
  baby.data = babyII.threshold - babyGrowth;
  baby.nextGrowth = world.state.tick + 1;
  world.step();
  assert.equal(world.config.forms.get(baby.target.id).stage, 3);
  assert.equal(baby.data, babyII.threshold - 325);
  stepFor(world, 3);
  assert.equal(world.form(baby).stage, 3);
  assert.equal(baby.target, null);
  assert.notEqual(world.form(baby).dp, null);
  assert.deepEqual(baby.history.ancestors.map(form => world.config.forms.get(form.formId).stage), [1, 2]);
});

test("所有初始资料值经历两次半价自然进化后按时进入成长期并保留剩余资料", () => {
  const config = createConfig(settings, catalog);
  const { initialDataMin, initialDataMax } = settings.egg;
  const { intervalSeconds } = settings.growth;
  const { durationSeconds } = settings.evolution;
  const firstCost = babyI.cost;
  const secondCost = babyII.cost;
  for (let initialData = initialDataMin; initialData <= initialDataMax; initialData++) {
    const world = new World(config, initialData);
    const baby = add(world, "Botamon", initialData);
    baby.nextGrowth = world.ticks(intervalSeconds);
    const growthSteps = Math.ceil((babyII.threshold + firstCost - initialData) / babyGrowth);
    const expectedTick = world.ticks(growthSteps * intervalSeconds + durationSeconds);
    const expectedData = initialData + (growthSteps + Math.floor(durationSeconds / intervalSeconds)) * babyGrowth - firstCost - secondCost;
    for (let tick = 1; tick < expectedTick; tick++) world.step();
    assert.equal(world.form(baby).stage, 2, `初始资料 ${initialData}`);
    world.step();
    assert.equal(world.form(baby).stage, 3, `初始资料 ${initialData}`);
    assert.equal(baby.data, expectedData, `初始资料 ${initialData}`);
  }
});

test("所有阶段按基础 DP 结算整数成长，幼年期只增加资料", () => {
  const world = make();
  const samples = [
    ["Botamon", null, 0, 20],
    ["Agumon", 1000, 22, 28],
    ["Gabumon", 2000, 17, 26],
    ["Greymon", 5000, 11, 23],
    ["War Greymon", 12000, 6, 22]
  ];
  const residents = samples.map(([id], index) => {
    const body = add(world, id, 2000, 150 + index * 160);
    body.nextGrowth = world.ticks(settings.growth.intervalSeconds);
    return body;
  });
  stepFor(world, 1.9);
  assert.ok(residents.every(body => body.dpBonus === 0 && body.data === 2000));
  stepFor(world, 6.1);
  for (const [index, body] of residents.entries()) {
    const [, baseDp, dpGain, dataGain] = samples[index];
    assert.equal(body.data, 2000 + 4 * dataGain * 1.25);
    assert.equal(body.dpBonus, 4 * dpGain);
    assert.equal(world.combatDp(body), baseDp === null ? null : baseDp + 4 * dpGain);
  }
});

test("DP、属性克制、自由和可变种的败方倍率与平局", () => {
  const world = make();
  const fight = (a, b, attrA, attrB, baseA = 3000, baseB = 3000) => {
    const form = (dp, attribute) => ({ ...world.config.forms.get("Agumon"), dp, attribute });
    return resolveCombat({ form: form(a, attrA), data: baseA }, { form: form(b, attrB), data: baseB }, settings.combat);
  };
  for (const [a, b] of [["vaccine", "virus"], ["virus", "data"], ["data", "vaccine"], ["free", "data"]]) {
    assert.deepEqual(fight(1000, 1000, a, b), { result: "win", winner: "a", loot: 500 });
  }
  assert.deepEqual(fight(5000, 1000, "virus", "free"), { result: "win", winner: "a", loot: 1800 });
  assert.deepEqual(fight(5000, 1001, "virus", "free"), { result: "win", winner: "a", loot: 1802 });
  assert.deepEqual(fight(5000, 1000, "virus", "free", 3000, 29), { result: "win", winner: "a", loot: 29 });
  assert.deepEqual(fight(1000, 1000, "free", "free", 3000, 3200), { result: "win", winner: "b", loot: 600 });
  assert.deepEqual(fight(1000, 1000, "virus", "virus"), { result: "draw" });
  assert.deepEqual(fight(1000, 1000, "unclassified", "data", 3000, 3200), { result: "win", winner: "b", loot: 500 });
  assert.deepEqual(fight(1000, 1000, "free", "unclassified", 3000, 3200), { result: "win", winner: "a", loot: 500 });
  for (const attribute of ["vaccine", "virus", "data", "unclassified"]) {
    assert.deepEqual(fight(1000, 1000, "variable", attribute, 3000, 3200), { result: "win", winner: "a", loot: 500 });
  }
  assert.deepEqual(fight(5000, 1000, "virus", "variable"), { result: "win", winner: "a", loot: 1800 });
  assert.deepEqual(fight(1000, 1000, "free", "variable", 3200, 3000), { result: "win", winner: "a", loot: 600 });
  assert.deepEqual(fight(1000, 1000, "variable", "free"), { result: "draw" });
});

test("成长后的低基础 DP 个体可以获胜进化，按实际败方的基础 DP 限制掠夺", () => {
  const edited = structuredClone(catalog);
  edited.species.find(form => form.id === "Agumon").evolutions = ["Greymon"];
  const game = structuredClone(settings);
  game.evolution.stages["3"].chance = 1;
  const world = new World(createConfig(game, edited), 475849);
  const winner = add(world, "Agumon", 500);
  const opponent = add(world, "Greymon", 10000, 490);
  winner.dpBonus = 14000;
  world.step();
  assert.equal(opponent.data, 2500);
  assert.equal(winner.target?.id, "Greymon");
  assert.equal(winner.data, 4250);
  assert.equal(world.combatDp(winner), 15000);
  opponent.x = 840;
  stepFor(world, game.evolution.durationSeconds);
  assert.equal(winner.dpBonus, 14000);
  assert.equal(world.combatDp(winner), 19000);
  stepFor(world, game.growth.intervalSeconds);
  assert.equal(world.combatDp(winner), 19011);
  assert.equal(winner.data, 4279);
  const stronger = add(world, "Metal Greymon", 100, winner.x + 1, winner.y);
  stronger.dpBonus = 14000;
  world.step();
  assert.equal(winner.data, 4279 - 5000 * game.combat.lootMinDpRatio);
  assert.ok(world.state.entities.includes(winner));
});

test("完全平局无掠夺，仍弹开且双方冷却，新接触才能结算", () => {
  const world = make();
  const a = add(world, "Agumon", 3100);
  const b = add(world, "Agumon", 3100, 510);
  world.step();
  assert.equal(a.data, b.data);
  assert.equal(world.state.events.at(-1).kind, "draw");
  assert.ok(Math.abs(a.x - b.x) + 1e-9 >= settings.movement.bodyRadius * 2);
  assert.equal(a.coolUntil, b.coolUntil);
  assert.equal(a.coolUntil, world.state.tick + world.ticks(2));
  a.x = 480; b.x = 490; a.vx = b.vx = 0;
  a.nextTurn = b.nextTurn = 1_000_000;
  stepFor(world, 3);
  assert.equal(world.state.stats.battles, 1);
  b.x = 700;
  world.step();
  b.x = 490;
  world.step();
  assert.equal(world.state.stats.battles, 2);
});

test("胜利后先掠夺再进化，死亡和展示入栏分别返还一个蛋的能量", () => {
  const world = make(config => { config.evolution.stages["3"].chance = 1; });
  const survivor = add(world, "Agumon", 7820);
  const loser = add(world, "Guilmon", 100, 491);
  const terminal = add(world, "Blitz Greymon", 2000, 820);
  const startingEnergy = world.state.energy;
  world.step();
  assert.equal(survivor.data, 4170);
  assert.ok(survivor.target);
  assert.equal(world.state.entities.includes(loser), false);
  assert.equal(world.state.energy, startingEnergy + 1);
  assert.equal(world.retire(loser.id), false);
  assert.equal(world.retire(survivor.id), false);
  assert.equal(world.retire(terminal.id), true);
  assert.equal(world.retire(terminal.id), false);
  assert.equal(world.state.energy, startingEnergy + 2);
  assert.equal(world.state.stats.retired, 1);
  assert.equal(world.state.showcase.length, 1);
  assert.equal(world.state.showcase[0].id, terminal.id);
  assert.equal(world.state.showcase[0].formId, terminal.formId);
  assert.equal(world.state.showcase[0].data, terminal.data);
  assert.equal(world.state.entities.includes(terminal), false);
  invariant(world);
});

test("联展先在地面推开双方，再从击退终点旋升，期间读档可续播", () => {
  const world = make();
  const left = add(world, "XV-mon", 0, 480);
  const right = add(world, "Stingmon", 0, 500);
  world.step();
  const { startsAt } = left.target.jogress;
  const duration = world.ticks(settings.movement.knockbackSeconds);
  assert.equal(startsAt - world.state.tick, duration);
  const renderer = Object.assign(Object.create(Renderer.prototype), { world, reducedMotion: { matches: false } });
  const initialGap = right.x - left.x;
  let resumed;
  for (let i = 1; i <= duration; i++) {
    world.step();
    const expectedGap = initialGap + 2 * i * settings.movement.knockbackSpeed / world.state.tickRate;
    assert.ok(Math.abs(right.x - left.x - expectedGap) < 1e-8);
    for (const body of [left, right]) {
      assert.deepEqual(renderer.visualPosition(body), { x: body.x, y: 290, scale: 1 });
    }
    if (i === Math.floor(duration / 2)) {
      resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
    }
  }
  while (resumed.state.tick < startsAt) resumed.step();
  assert.deepEqual(resumed.state, world.state);
  const endpoints = [left.x, right.x];
  world.step();
  assert.deepEqual([left.x, right.x], endpoints);
  assert.ok(renderer.visualPosition(left).scale < 1);
  assert.ok(renderer.visualPosition(right).scale < 1);
});

test("XV兽与飞虫兽交战后联展，刷新续播，落地前保持隔离并只返还一个蛋的能量", () => {
  const world = make(game => { game.energy.initial = game.field.capacity; });
  const sting = add(world, "Stingmon", 0, 480);
  const xv = add(world, "XV-mon", 1, 500);
  world.toggleFavorite(xv.id);
  const energy = world.state.energy;
  const xp = world.state.experience;
  const restore = world => new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));

  world.step();
  assert.equal(world.state.stats.battles, 1);
  assert.equal(sting.target.jogress.partnerId, xv.id);
  assert.equal(xv.target.jogress.partnerId, sting.id);
  assert.ok(sting.x < 480 && xv.x > 500);
  assert.equal(sting.data, 0);
  assert.equal(xv.data, 1);
  assert.ok(!world.state.events.some(event => ["fight", "death", "draw"].includes(event.kind)));
  assert.equal(world.beginDrag(xv.id), false);
  assert.equal(world.recycle(sting.id), false);
  assert.equal(world.state.energy, energy);
  assert.ok(!world.state.discovered.includes("Paildramon"));

  const charge = restore(world);
  assert.equal(charge.jogressPartner(charge.state.entities[0]).id, xv.id);
  while (charge.state.tick < sting.target.completesAt) charge.step();
  const [result] = charge.state.entities;
  assert.equal(charge.state.entities.length, 1);
  assert.equal(result.formId, "Paildramon");
  assert.equal(result.favorite, true);
  assert.deepEqual(charge.state.events.at(-1).subjects.map(s => [s.id, s.favorite]),
    [[sting.id, false], [xv.id, true], [result.id, true]]);
  assert.equal(result.data, 1);
  assert.equal(charge.state.energy, energy + charge.config.settings.energy.eggCost);
  assert.equal(charge.usedCapacity, charge.capacity);
  assert.deepEqual(charge.state.discovered, ["Paildramon"]);
  assert.equal(charge.state.experience, xp + settings.progression.evolutionXp + settings.progression.discoveryXp);
  assert.equal(result.history.ancestors[0].formId, "Stingmon");
  assert.equal(result.history.jogress[0].partner.formId, "XV-mon");
  assert.ok(result.landing.height > 0);

  const falling = restore(charge);
  const [airborne] = falling.state.entities;
  assert.equal(falling.beginDrag(airborne.id), false);
  assert.equal(falling.recycle(airborne.id), false);
  while (falling.state.tick < result.landing.landsAt) falling.step();
  assert.equal(airborne.landing, undefined);
  assert.equal(falling.beginDrag(airborne.id), true);
  assert.equal(falling.state.energy, charge.state.energy);
});

test("图谱保留合体入口并兼容已开始的旧单体路线", () => {
  const world = make();
  const xv = add(world, "XV-mon", 12749, 480);
  const { forms, jogressEvolutions } = world.config;
  const columns = evolutionGraph(forms, "Paildramon", jogressEvolutions);
  assert.deepEqual(columns[0].forms.map(form => form.id), ["XV-mon", "Stingmon"]);
  assert.ok([...forms.values()].every(form => !form.evolutions.includes("Paildramon")));
  const outgoing = evolutionGraph(forms, "XV-mon", jogressEvolutions).find(column => column.level === 1);
  assert.ok(outgoing.forms.some(form => form.id === "Paildramon"));
  xv.target = { id: "Paildramon", completesAt: world.state.tick + 1 };
  const old = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  old.step();
  assert.equal(old.state.entities.find(entity => entity.id === xv.id).formId, "Paildramon");
});

test("个体资料列出普通分支的资料门槛和联展分支的搭档", () => {
  const { config } = make();
  const xv = config.forms.get("XV-mon");
  const normal = evolutionOptions(config, xv);
  const branches = evolutionBranches(config, xv);
  assert.ok(normal.length);
  assert.deepEqual(branches.slice(0, normal.length), normal);
  assert.deepEqual(branches.filter(branch => branch.partner).map(({ target }) => target.id).sort(), ["Dinobeemon", "Paildramon"]);
  assert.equal(branches.find(branch => branch.target.id === "Gold V-dramon").armor, "命运");
  const joint = branches.find(branch => branch.target.id === "Paildramon");
  assert.equal(joint.partner.id, "Stingmon");
  assert.equal(joint.threshold, undefined);

  xv.evolutions = [];
  assert.equal(evolutionBranches(config, xv).length, 2);
  assert.deepEqual(evolutionOptions(config, xv), []);
});

const additionalJogressRoutes = [
  ["Mastemon", "Angewomon", "Lady Devimon"],
  ["Omegamon Zwart", "Black War Greymon", "Metal Garurumon (Black)"],
  ["Rafflesimon", "Rosemon", "Lotusmon"],
  ["Ragna Lordmon", "Durandamon", "Bryweludramon"],
  ["Proximamon", "Siriusmon", "Arcturusmon"],
  ["Susanoomon", "Kaiser Greymon", "Magna Garurumon"],
  ["Alphamon: Ouryuken", "Alphamon", "Ouryumon"],
  ["Shoutmon DX", "Omega Shoutmon", "Zeke Greymon"],
  ["Imperialdramon: Paladin Mode", "Imperialdramon: Fighter Mode", "Omegamon"]
];

test("联展形态只能由指定搭档合体，图谱没有普通进化入口", () => {
  const routes = [
    ["Shakkoumon", "Angemon", "Ankylomon"],
    ["Silphymon", "Tailmon", "Aquilamon"],
    ["Omegamon", "War Greymon", "Metal Garurumon"],
    ["Examon", "Slayerdramon", "Breakdramon"],
    ["Grace Novamon", "Apollomon", "Dianamon"],
    ...additionalJogressRoutes
  ];
  for (const [target, firstForm, secondForm] of routes) {
    const world = make();
    const { forms, jogressEvolutions } = world.config;
    const incoming = jogressEvolutions.filter(recipe => recipe.target === target);
    assert.deepEqual(incoming.map(recipe => recipe.materials), [[
      { formId: firstForm }, { formId: secondForm }
    ]], target);
    assert.ok([...forms.values()].every(form => !form.evolutions.includes(target)), target);
    const previous = evolutionGraph(forms, target, jogressEvolutions).find(column => column.level === -1);
    assert.deepEqual(new Set(previous.forms.map(form => form.id)), new Set([firstForm, secondForm]), target);

    const first = add(world, firstForm, 60_000, 480);
    const second = add(world, secondForm, 60_000, 500);
    first.dpBonus = 101;
    second.dpBonus = 40;
    const energy = world.state.energy;
    world.step();
    assert.equal(first.target?.id, target);
    assert.equal(first.target?.jogress?.partnerId, second.id);
    assert.equal(first.data, 60_000);
    assert.equal(second.data, 60_000);
    const { completesAt } = first.target;
    while (world.state.tick < completesAt) world.step();
    assert.deepEqual(world.state.entities.map(body => body.formId), [target]);
    assert.equal(world.combatDp(first), forms.get(target).dp + 71);
    assert.equal(decodeSave(JSON.stringify(world.state), world.config).entities[0].dpBonus, 71);
    assert.equal(world.state.energy, energy + settings.energy.eggCost);
  }
});

test("联展分支从双方均可查看，逆序零资料交战后读档仍能完成合体", () => {
  for (const [target, a, b] of additionalJogressRoutes) {
    const world = make();
    const { forms, jogressEvolutions } = world.config;
    for (const [source, partner] of [[a, b], [b, a]]) {
      const branches = evolutionBranches(world.config, forms.get(source)).filter(branch => branch.target.id === target);
      assert.deepEqual(branches.map(branch => branch.partner?.id), [partner], source);
      const next = evolutionGraph(forms, source, jogressEvolutions).find(column => column.level === 1);
      assert.ok(next.forms.some(form => form.id === target), source);
    }
    const first = add(world, b, 0, 480);
    const second = add(world, a, 0, 500);
    world.step();
    assert.equal(first.target?.jogress?.partnerId, second.id, target);
    const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
    while (resumed.state.tick < first.target.completesAt) resumed.step();
    assert.deepEqual(resumed.state.entities.map(body => body.formId), [target]);
    assert.ok(resumed.state.discovered.includes(target));
    assert.equal(resumed.state.entities[0].history.jogress[0].partner.formId, a);
    invariant(resumed);
  }
});

test("同阶联展须显式开启，不能把目标自身或更高阶段用作搭档", () => {
  const edited = structuredClone(catalog);
  const target = edited.species.find(form => form.id === "Rafflesimon");
  const [recipe] = target.jogressEvolutions;
  assert.equal(target.stage, 6);
  delete recipe.allowSameStage;
  assert.throws(() => createConfig(settings, edited), /Rafflesimon\.jogressEvolutions/);
  recipe.allowSameStage = true;
  for (const formId of ["Rafflesimon", "Omegamon"]) {
    recipe.materials[0].formId = formId;
    assert.throws(() => createConfig(settings, edited), /Rafflesimon\.jogressEvolutions/);
  }
});

test("阿波罗兽与狄安娜兽可双向联展，优雅新星兽读档时也必须有搭档", () => {
  const world = make();
  const moon = add(world, "Dianamon", 500, 480);
  const sun = add(world, "Apollomon", 100, 500);
  for (const [body, partner] of [[moon, sun], [sun, moon]]) {
    const branches = evolutionBranches(world.config, world.form(body));
    assert.deepEqual(branches.map(b => [b.target.id, b.partner?.id]), [["Grace Novamon", partner.formId]]);
  }
  const solo = structuredClone(world.state);
  solo.entities[0].target = { id: "Grace Novamon", completesAt: 10 };
  assert.throws(() => decodeSave(JSON.stringify(solo), world.config), /进化状态无效/);
  world.step();
  assert.equal(moon.target?.jogress?.partnerId, sun.id);
  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  while (resumed.state.tick < moon.target.completesAt) resumed.step();
  assert.deepEqual(resumed.state.entities.map(body => body.formId), ["Grace Novamon"]);
  assert.ok(resumed.state.discovered.includes("Grace Novamon"));
  assert.equal(resumed.state.entities[0].data, 600);
});

test("旧存档展示的麒麟兽可继续养成，战胜后普通进化为御魂兽", () => {
  const previous = structuredClone(catalog);
  previous.species.find(form => form.id === "Tyilinmon").evolutions = [];
  const oldWorld = new World(createConfig(settings, previous), 475849);
  const kirin = add(oldWorld, "Tyilinmon", 40_000);
  assert.equal(oldWorld.retire(kirin.id), true);

  const { config } = make(game => { game.evolution.stages["5"].chance = 1; });
  const world = new World(config, 0, decodeSave(JSON.stringify(oldWorld.state), config));
  assert.equal(world.returnFromShowcase(kirin.id, { x: 480, y: 290 }), "returned");
  const [body] = world.state.entities;
  assert.equal(world.canRetire(body), false);
  assert.deepEqual(evolutionOptions(config, world.form(body)).map(option => option.target.id), ["Mitamamon"]);
  add(world, "Agumon", 100, 490);
  world.step();
  assert.equal(body.target?.id, "Mitamamon");
  const finish = body.target.completesAt;
  while (world.state.tick < finish) world.step();
  assert.equal(body.formId, "Mitamamon");
  assert.ok(world.state.discovered.includes("Mitamamon"));
  assert.equal(world.canRetire(body), true);
  invariant(world);
});

test("图鉴与普通进化选项只保留指定来源", () => {
  const { config } = make();
  const routes = [
    ["Imperialdramon: Dragon Mode", ["Paildramon", "Dinobeemon"]],
    ["Valkyrimon", ["Silphymon"]],
    ["Vikemon", ["Shakkoumon", "Zudomon"]],
    ["Dukemon", ["Megalo Growmon"]],
    ["Megidramon", ["Megalo Growmon"]],
    ["Chaos Dukemon", ["Megalo Growmon (Orange)"]],
    ["Apollomon", ["Flaremon"]],
    ["Dianamon", ["Crescemon"]],
    ["Grand Dracumon", ["Matadrmon"]],
    ["DORUgoramon", ["DORUguremon", "Death-X-Doruguremon", "Grademon"]],
    ["Death-X-Dorugoramon", ["DORUgoramon"]],
    ["Plutomon", ["Cerberumon"]],
    ["Venom Vamdemon", ["Vamdemon"]],
    ["Holydramon", ["Angewomon"]],
    ["Ragnamon", ["Destromon", "Hi Andromon"]],
    ["Medieval Dukemon", ["Megalo Growmon", "Megalo Growmon (Orange)"]],
    ["Belphemon: Rage Mode", ["Astamon"]],
    ["Jesmon", ["Savior Hackmon"]]
  ];
  for (const [target, sources] of routes) {
    const previous = evolutionGraph(config.forms, target, config.jogressEvolutions).find(column => column.level === -1);
    assert.deepEqual(previous.forms.map(form => form.id), sources);
    const eligible = [...config.forms.values()].filter(form => form.evolutions.length
      && evolutionOptions(config, form).some(option => option.target.id === target));
    assert.deepEqual(eligible.map(form => form.id), sources);
  }
});

test("新增普通分支在对应前置形态可用", () => {
  const { config } = make();
  const routes = [
    ["Vamdemon", "Belial Vamdemon"],
    ["Aero V-dramon", "Dynasmon"],
    ["Wingdramon", "Dynasmon"],
    ["Holy Angemon", "Lord Knightmon"],
    ["Crescemon", "Lord Knightmon"],
    ["Metal Greymon (Virus)", "Gaioumon"],
    ["Grappu Leomon", "Marsmon"],
    ["Were Garurumon", "Mercurymon"],
    ["Whamon", "Neptunemon"],
    ["Dagomon", "Neptunemon"],
    ["Mega Seadramon", "Giga Seadramon"],
    ["Metal Greymon: Alterous Mode", "War Greymon"],
    ["Missimon", "Commandramon"],
    ["Impmon", "Beelzebumon"],
    ["Shoutmon", "Omega Shoutmon"]
  ];
  for (const [source, target] of routes) {
    const options = evolutionOptions(config, config.forms.get(source));
    assert.ok(options.some(option => option.target.id === target), source + " → " + target);
  }
});

test("巨针兽可直接进化为螺旋兽的两种形态，二者不能互相进化", () => {
  const { config } = make();
  const forms = ["Rasenmon", "Rasenmon: Fury Mode"];
  const options = evolutionOptions(config, config.forms.get("Stiffilmon"));
  assert.deepEqual(options.map(option => option.target.id), forms);
  for (const id of forms) {
    const branches = evolutionBranches(config, config.forms.get(id));
    assert.ok(!branches.some(branch => forms.includes(branch.target.id)));
  }
});

test("旧进化来源不能是自身、无反向路线的更高阶段或仍有效的来源", () => {
  const edited = structuredClone(catalog);
  const target = edited.species.find(form => form.id === "Jesmon");
  for (const source of ["Jesmon", "Omegamon", "Savior Hackmon"]) {
    target.removedEvolutionSources = [source];
    assert.throws(() => createConfig(settings, edited), /Jesmon\.removedEvolutionSources/);
  }
});

test("读档后高等机械人兽可继续进化为诸神黄昏兽，保留已扣资料", () => {
  const world = make();
  const body = add(world, "Hi Andromon", 50_000);
  body.target = { id: "Ragnamon", completesAt: world.state.tick + 1 };
  const restored = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  assert.equal(restored.state.entities[0].data, body.data);
  restored.step();
  assert.equal(restored.state.entities[0].formId, "Ragnamon");
});

test("旧档中失效的单体进化只退回一次资料", () => {
  const routes = [
    ["Alphamon", "Alphamon: Ouryuken", 20_000],
    ["Ouryumon", "Alphamon: Ouryuken", 20_000],
    ["Zeke Greymon", "Shoutmon DX", 13_000],
    ["Rasenmon", "Rasenmon: Fury Mode", 15_000],
    ["Rasenmon: Fury Mode", "Rasenmon", 11_900],
    ["Hexeblaumon", "Medieval Dukemon", 13_000],
    ["Death-X-Doruguremon", "Death-X-Dorugoramon", 15_000],
    ["Anubimon", "Plutomon", 15_000]
  ];
  for (const [source, target, cost] of routes) {
    const world = make();
    const body = add(world, source, 80_000 - cost);
    body.target = { id: target, completesAt: world.state.tick + 10 };
    const restored = decodeSave(JSON.stringify(world.state), world.config);
    const [saved] = restored.entities;
    assert.equal(saved.formId, source);
    assert.equal(saved.target, null);
    assert.equal(saved.data, 80_000, source);
    assert.deepEqual(decodeSave(JSON.stringify(restored), world.config), restored);
  }
});

test("旧存档取消已移除的普通进化，退回已消耗的资料", () => {
  const world = make();
  const previousCatalog = structuredClone(catalog);
  const routes = [
    ["Aero V-dramon", "Imperialdramon: Dragon Mode"],
    ["Angewomon", "Valkyrimon"],
    ["Holy Angemon", "Vikemon"],
    ["Durandamon", "Jesmon"],
    ["Zudomon", "Vikemon"]
  ];
  for (const [source, target] of routes.slice(0, -1)) {
    previousCatalog.species.find(form => form.id === source).evolutions.push(target);
    delete previousCatalog.species.find(form => form.id === target).removedEvolutionSources;
  }
  const previous = createConfig(settings, previousCatalog);
  const beforeCost = 80_000;
  for (const [source, target] of routes) {
    const { cost } = evolutionOptions(previous, previous.forms.get(source)).find(option => option.target.id === target);
    const creature = add(world, source, beforeCost - cost);
    creature.target = { id: target, completesAt: world.state.tick + 10 };
  }
  const restored = decodeSave(JSON.stringify(world.state), world.config);
  for (const creature of restored.entities.slice(0, -1)) {
    assert.equal(creature.target, null);
    assert.equal(creature.data, beforeCost);
  }
  assert.deepEqual(restored.entities.at(-1), world.state.entities.at(-1));
  assert.deepEqual(decodeSave(JSON.stringify(restored), world.config), restored);
});

test("魔狼兽和建御雷兽联展按资料分流，交换出场顺序与中途读档不改变结果", () => {
  const wolf = "Fenriloogamon", rider = "Kazuchimon";
  const blade = "Fenriloogamon: Takemikazuchi", mounted = "Kazuchimon: Fenrir Rider";
  for (const [wolfData, riderData, target] of [
    [5001, 5000, blade], [5000, 5001, mounted], [5000, 5000, mounted], [0, 0, mounted]
  ]) {
    for (const reverse of [false, true]) {
      const world = make();
      const pair = [[wolf, wolfData], [rider, riderData]];
      if (reverse) pair.reverse();
      for (const [id, data] of pair) {
        const body = add(world, id, data);
        body.dpBonus = id === wolf ? 6000 : 0;
      }
      world.step();
      const [first, second] = world.state.entities;
      assert.equal(first.target?.jogress?.partnerId, second.id);
      assert.equal(first.target.id, target);
      assert.equal(second.target.id, target);
      const wrong = structuredClone(world.state);
      for (const body of wrong.entities) body.target.id = target === blade ? mounted : blade;
      assert.throws(() => decodeSave(JSON.stringify(wrong), world.config), /联展搭档/);
      const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
      while (resumed.state.tick < first.target.completesAt) resumed.step();
      assert.deepEqual(resumed.state.entities.map(body => body.formId), [target]);
      assert.deepEqual(resumed.state.discovered, [target]);
      assert.equal(resumed.state.entities[0].data, wolfData + riderData);
      assert.equal(resumed.state.entities[0].dpBonus, 3000);
      invariant(resumed);
    }
  }
});

test("芬里尔魔骑使用独立帧图，两个联展结果都可从双方的进化图谱查看", () => {
  const { config } = make();
  const { forms, jogressEvolutions } = config;
  const wolf = "Fenriloogamon", rider = "Kazuchimon";
  const blade = forms.get("Fenriloogamon: Takemikazuchi");
  const mounted = forms.get("Kazuchimon: Fenrir Rider");
  assert.equal(mounted.name, "建御雷兽：芬里尔魔骑");
  assert.equal(mounted.attribute, "vaccine");
  assert.equal(blade.attribute, "virus");
  assert.equal(mounted.frames.length, 2);
  assert.notDeepEqual(mounted.frames, blade.frames);
  for (const id of [wolf, rider]) {
    const branches = evolutionBranches(config, forms.get(id));
    assert.deepEqual(new Set(branches.map(b => b.target.id)), new Set([blade.id, mounted.id]));
    assert.ok(branches.every(b => b.partner.id === (id === wolf ? rider : wolf)));
  }
  for (const target of [blade, mounted]) {
    const previous = evolutionGraph(forms, target.id, jogressEvolutions).find(column => column.level === -1);
    assert.deepEqual(new Set(previous.forms.map(f => f.id)), new Set([wolf, rider]));
  }
});

test("联展拒绝无效的资料条件、重叠的路线和重复的平局归属", () => {
  const edited = structuredClone(catalog);
  const recipe = edited.species.find(f => f.id === "Kazuchimon: Fenrir Rider").jogressEvolutions[0];
  recipe.firstData = "unknown";
  assert.throws(() => createConfig(settings, edited), /firstData/);
  for (const rule of [undefined, "greater"]) {
    recipe.firstData = rule;
    assert.throws(() => createConfig(settings, edited), /资料条件冲突/);
  }
  recipe.firstData = "greaterOrEqual";
  recipe.materials.reverse();
  assert.throws(() => createConfig(settings, edited), /资料条件冲突/);
});

test("联展配方校验重复搭档和无效形态", () => {
  const edited = structuredClone(catalog);
  const target = edited.species.find(form => form.id === "Paildramon");
  const [recipe] = target.jogressEvolutions;
  target.jogressEvolutions.push({ materials: recipe.materials.toReversed() });
  assert.throws(() => createConfig(settings, edited), /Paildramon\.jogressEvolutions 重复路线/);
  target.jogressEvolutions.pop();
  recipe.materials[0].formId = "missing";
  assert.throws(() => createConfig(settings, edited), /Paildramon\.jogressEvolutions/);
});

test("联展旋升从各自原位开始，并在空中的同一点会合", () => {
  const a = { x: 480, y: 290 }, b = { x: 520, y: 300 };
  assert.deepEqual(jogressPosition(a, b, 0, 112, 2), a);
  const rising = jogressPosition(a, b, .35, 112, 2);
  assert.ok(rising.y < a.y && rising.x > 500);
  assert.deepEqual(jogressPosition(a, b, 1, 112, 2), { x: 500, y: 183 });
  assert.deepEqual(jogressPosition(a, b, 1, 112, 2), jogressPosition(b, a, 1, 112, 2));
});

test("联展使用先快后慢的缩小曲线，相撞闪光完成后才开始进化", () => {
  const { riseShare, burstShare, endScale } = settings.presentation.effects.jogress;
  assert.equal(jogressScale(0, endScale), 1);
  assert.equal(jogressScale(1, endScale), endScale);
  const midpoint = jogressScale(.5, endScale);
  assert.ok(1 - midpoint > midpoint - endScale);
  assert.deepEqual(jogressPhase(0, riseShare, burstShare), { phase: "rise", progress: 0 });
  assert.deepEqual(jogressPhase(riseShare, riseShare, burstShare), { phase: "burst", progress: 0 });
  assert.deepEqual(jogressPhase(riseShare + burstShare, riseShare, burstShare), { phase: "evolve", progress: 0 });
  assert.deepEqual(jogressPhase(1, riseShare, burstShare), { phase: "evolve", progress: 1 });
});

test("联展泛光按精灵图里的有色像素取色，忽略透明像素和灰色轮廓", () => {
  const color = (r, g, b) => spriteGlowColor(new Uint8ClampedArray([255, 0, 0, 0, 10, 10, 10, 255, r, g, b, 255]));
  assert.match(color(20, 100, 220), /^hsl\(210,/);
  assert.match(color(20, 170, 20), /^hsl\(120,/);
  assert.equal(color(100, 100, 100), undefined);
});

test("艾可萨兽的体型门槛逐段翻倍，精灵与碰撞范围在门槛之间同步增长", () => {
  const world = make();
  const { forms } = world.config;
  const examon = forms.get("Examon");
  assert.deepEqual([0, 29_999, 30_000, 60_000, 120_000, 240_000, 480_000, 600_000].map(data => spriteScaleForData(examon, data)), [1, 1, 1, 2, 3, 4, 5, 5]);
  assert.equal(spriteScaleForData(examon, 45_000), 1.5);
  assert.equal(spriteScaleForData(examon, 360_000), 4.5);
  const creature = add(world, "Examon", 360_000);
  assert.equal(world.bodyRadius(creature), 60.5);
  creature.data = 120_000;
  assert.equal(spriteScaleForData(examon, creature.data), 3);
  assert.equal(world.bodyRadius(creature), 44);
  assert.equal(spriteScaleForData(forms.get("Omegamon"), 100_000), 1);
});

test("长大的艾可萨兽以扩大的地面范围触发战斗，拖拽期间不接触", () => {
  const world = make();
  const examon = add(world, "Examon", 480_000, 400, 330);
  const agumon = add(world, "Agumon", 10_000, 470, 330);
  assert.equal(world.bodyRadius(examon), 66);
  assert.equal(world.bodyRadius(agumon), 22);
  assert.equal(world.beginDrag(examon.id), true);
  world.step();
  assert.equal(world.state.stats.battles, 0);
  world.cancelDrag();
  world.step();
  assert.equal(world.state.stats.battles, 1);
  assert.ok(agumon.x - examon.x >= world.bodyRadius(examon) + world.bodyRadius(agumon));
  world.step();
  assert.equal(world.state.stats.battles, 1);
});

test("放大的地面碰撞在冷却和遇到幼年期时也推开重叠个体", () => {
  for (const formId of ["Agumon", "Botamon"]) {
    const world = make();
    const examon = add(world, "Examon", 480_000, 160, 330);
    const other = add(world, formId, 3_000, 175, 330);
    examon.coolUntil = 100;
    world.step();
    assert.equal(examon.x, 160);
    assert.ok(other.x - examon.x >= world.bodyRadius(examon) + world.bodyRadius(other));
    assert.equal(world.state.stats.battles, 0);
  }
});

test("满容量时战败重孵替换败方，保留容量并兼容开关和蛋的存档", () => {
  const world = make(game => { game.energy.initial = game.field.capacity; });
  const winner = add(world, "Agumon", 2000);
  const loser = add(world, "Guilmon", 100, 491);
  const energy = world.state.energy;
  const occupied = world.usedCapacity;
  const restore = () => new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  assert.equal(restore().rebirthOnDefeat, false);
  world.toggleFavorite(loser.id);
  world.setRebirthOnDefeat(true);
  world.step();
  const egg = world.state.entities.find(entity => entity.kind === "egg");
  assert.ok(egg && world.config.eggs.some(([id]) => id === egg.formId));
  assert.notEqual(egg.id, loser.id);
  assert.equal(egg.bornAt, egg.landAt);
  assert.deepEqual([egg.x, egg.y], [loser.x, loser.y]);
  assert.equal(world.state.energy, energy);
  assert.equal(world.usedCapacity, occupied);
  assert.deepEqual(world.effects.map(effect => effect.kind), ["loot", "death"]);
  assert.equal(world.effects[0].winnerId, winner.id);
  assert.equal(world.effects[1].formId, loser.formId);
  assert.deepEqual(world.effects[1].egg, { id: egg.id, color: egg.color });

  const resumed = restore();
  assert.equal(resumed.rebirthOnDefeat, true);
  assert.deepEqual(resumed.state.events.find(e => e.kind === "fight").subjects.map(s => s.favorite), [false, true]);
  assert.equal(resumed.state.events.find(e => e.kind === "death").subjects[0].favorite, true);
  assert.equal(resumed.effects.length, 0);
  resumed.setRebirthOnDefeat(false);
  stepFor(resumed, settings.egg.hatchSeconds);
  const baby = resumed.state.entities.find(entity => entity.id === egg.id);
  assert.equal(baby.kind, "creature");
  assert.equal(baby.favorite, undefined);
  assert.equal(resumed.form(baby).stage, 1);
  assert.equal(resumed.state.energy, energy);
  assert.equal(resumed.usedCapacity, occupied);
});

test("手动删除按完整千点抛出肉块，落地前不能吃且不占用投肉冷却", () => {
  const world = make();
  const small = add(world, "Agumon", 999, 800);
  assert.equal(world.recycle(small.id), true);
  assert.equal(world.meat.length, 0);
  assert.ok(world.placeMeat({ x: 810, y: 360 }));
  const cooldown = world.meatCooldownTicks;
  const source = add(world, "Agumon", 8999);
  const before = world.state.energy;
  assert.equal(world.recycle(source.id), true);
  assert.equal(world.recycle(source.id), false);
  assert.equal(world.meatCooldownTicks, cooldown);
  assert.equal(world.state.energy, before + 1);
  const burst = world.meat.filter(item => item.flight && item.flight.kind !== "drop");
  assert.equal(burst.length, 8);
  assert.ok(burst.every(item => item.data === 1000 && item.flight.from.x === source.x && item.flight.from.y === source.y));
  assert.equal(new Set(burst.map(item => `${Math.sign(item.x - source.x)},${Math.sign(item.y - source.y)}`)).size, 4);

  const landing = burst[0];
  const eater = add(world, "Gabumon", 100, landing.x, landing.y);
  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  const restoredEater = resumed.state.entities.find(entity => entity.id === eater.id);
  while (resumed.state.tick < landing.flight.landsAt - 1) resumed.step();
  assert.equal(restoredEater.data, 100);
  resumed.step();
  assert.ok(restoredEater.data > 100);
});

test("手动回收每只个体默认最多掉落 128 块肉，可通过配置调整", () => {
  const world = make();
  for (const [data, expected] of [[127_999, 127], [128_000, 128], [200_000, 128]]) {
    const creature = add(world, "Agumon", data);
    const before = world.meat.length;
    assert.equal(world.recycle(creature.id), true);
    assert.equal(world.meat.length - before, expected);
  }
  const custom = make(game => { game.food.recycleScatter.maxPieces = 8; });
  const creature = add(custom, "Agumon", 20_000);
  assert.equal(custom.recycle(creature.id), true);
  assert.equal(custom.meat.length, 8);
});

test("能量和蛋共用养成容量，到 20 后仍可投放现有能量", () => {
  const world = make(game => { game.energy.initial = game.field.capacity; });
  const { capacity } = world.config.settings.field;
  assert.equal(world.usedCapacity, 20);
  for (let index = 0; index < capacity; index++) {
    assert.equal(world.drop({ x: 480, y: 290 }), true);
    assert.equal(world.usedCapacity, capacity);
  }
  assert.equal(world.state.energy, 0);
  assert.equal(world.drop({ x: 480, y: 290 }), false);
  assert.ok(world.state.entities.every(individual => individual.kind === "egg"));
  stepFor(world, settings.egg.fallSeconds + settings.egg.hatchSeconds);
  assert.equal(world.usedCapacity, capacity);
  assert.ok(world.state.entities.every(individual => individual.kind === "creature"));
});

test("战败和展示只返还离场后容量能容纳的能量", () => {
  const world = make(game => { game.energy.initial = game.field.capacity; });
  const { capacity } = world.config.settings.field;
  const first = add(world, "Blitz Greymon", 2000);
  assert.equal(world.retire(first.id), true);
  assert.equal(world.usedCapacity, capacity);
  assert.equal(world.state.events.at(-1).marker, "已入栏");
  const second = add(world, "Blitz Greymon", 2000);
  assert.equal(world.retire(second.id), true);
  assert.equal(world.usedCapacity, capacity);
  assert.equal(world.state.events.at(-1).marker, "已入栏");
  assert.equal(world.state.showcase.length, 2);

  add(world, "Agumon", 7420);
  const loser = add(world, "Guilmon", 100, 491);
  const beforeFight = world.state.energy;
  world.step();
  assert.equal(world.state.entities.includes(loser), false);
  assert.equal(world.state.energy, beforeFight + 1);
  assert.equal(world.usedCapacity, capacity);
});

test("日志按个体标星，同名交战能分辨双方，取消、离场和旧存档均可处理", () => {
  const world = make();
  const first = add(world, "Agumon", 3100);
  const second = add(world, "Agumon", 3100, 510);
  world.step();
  const draw = world.state.events.at(-1);
  assert.equal(draw.kind, "draw");
  world.toggleFavorite(second.id);
  const name = world.form(first).name;
  assert.deepEqual(draw.subjects, [
    { id: first.id, end: name.length, favorite: false },
    { id: second.id, end: draw.text.lastIndexOf(name) + name.length, favorite: true }
  ]);
  const read = state => decodeSave(JSON.stringify(state), world.config);
  const next = new World(world.config, 0, read(world.state));
  next.toggleFavorite(second.id);
  assert.equal(next.state.events[0].subjects.some(s => s.favorite), false);
  next.toggleFavorite(first.id);
  next.recycle(first.id);
  assert.equal(read(next.state).events.at(-1).subjects[0].favorite, true);
  const invalid = structuredClone(world.state);
  invalid.events[0].subjects[1].end = 1;
  assert.throws(() => read(invalid), /日志个体无效/);
  delete draw.subjects;
  assert.equal(read(world.state).events[0].text, draw.text);
});

test("收藏只标记在场的指定个体，进化、存读档和展示栏往返保留星标", () => {
  const world = make();
  const first = add(world, "Metal Greymon", 2000, 200);
  const other = add(world, "Metal Greymon", 2000, 700);
  world.drop({ x: 480, y: 300 });
  const egg = world.state.entities.at(-1);
  assert.equal(world.toggleFavorite(egg.id), false);
  assert.equal(world.toggleFavorite(first.id), true);
  assert.equal(first.favorite, true);
  assert.equal(other.favorite, undefined);
  first.target = { id: "War Greymon", completesAt: world.state.tick + 1 };
  world.step();
  assert.equal(first.formId, "War Greymon");
  assert.equal(first.favorite, true);
  assert.deepEqual(world.state.events.at(-1).subjects.map(s => [s.id, s.favorite]), [[first.id, true], [first.id, true]]);
  assert.equal(world.retire(first.id), true);
  assert.equal(world.toggleFavorite(first.id), false);
  const reload = state => new World(world.config, 0, decodeSave(JSON.stringify(state), world.config));
  const back = reload(world.state);
  assert.equal(back.returnFromShowcase(first.id), "returned");
  const resumed = reload(back.state);
  const favorite = resumed.state.entities.find(body => body.id === first.id);
  assert.equal(favorite.favorite, true);
  assert.equal(resumed.toggleFavorite(first.id), true);
  assert.equal(reload(resumed.state).state.entities.some(body => body.favorite), false);
  favorite.favorite = "false";
  assert.throws(() => reload(resumed.state), /数码兽无效/);
  world.state.showcase[0].favorite = 1;
  assert.throws(() => reload(world.state), /展示个体无效/);
});

test("展示栏拖回指定个体并恢复成长与联展历程，读档后再次入栏不重复奖励", () => {
  const world = make();
  const first = add(world, "Blitz Greymon", 2000);
  const other = add(world, "Blitz Greymon", 3000);
  const ancestor = { formId: "Agumon", name: "亚古兽", frame: world.config.forms.get("Agumon").frames[0] };
  first.history.ancestors.push(ancestor);
  first.history.jogress = [{ sourceIndex: 0, partner: ancestor, history: { complete: false, ancestors: [ancestor] } }];
  first.dpBonus = 517;
  world.retire(first.id);
  world.retire(other.id);
  const xp = world.state.experience;
  const reload = data => new World(world.config, 1, decodeSave(JSON.stringify(data), world.config));
  const resumed = reload(world.state);
  const point = { x: 324, y: 270 };
  assert.equal(resumed.returnFromShowcase(first.id, point), "returned");
  assert.deepEqual(resumed.state.showcase.map(entry => entry.id), [other.id]);
  const [body] = resumed.state.entities;
  assert.equal(body.id, first.id);
  assert.equal(body.data, first.data);
  assert.equal(body.dpBonus, first.dpBonus);
  assert.equal(body.x, point.x);
  assert.equal(body.y, point.y);
  assert.deepEqual(body.history, first.history);
  assert.equal(resumed.returnFromShowcase(first.id, point), "cancelled");
  invariant(resumed);
  const reopened = reload(resumed.state);
  stepFor(reopened, settings.growth.intervalSeconds);
  assert.ok(reopened.state.entities[0].dpBonus > first.dpBonus);
  assert.equal(reopened.retire(first.id), true);
  assert.equal(reopened.state.experience, xp);
  assert.equal(reopened.state.stats.retired, 2);
  assert.deepEqual(reopened.state.showcase.at(-1).history, first.history);
  invariant(reopened);
});

test("点击继续养成自动避开场中个体，只扣一次能量并恢复所选数码兽", () => {
  const world = make();
  const blocker = add(world, "Blitz Greymon", 9000, 480, 312);
  const chosen = add(world, "Blitz Greymon", 5200);
  chosen.dpBonus = 310;
  assert.ok(world.retire(chosen.id));
  const { energy, experience } = world.state;
  assert.equal(world.returnFromShowcase(chosen.id), "returned");
  assert.equal(world.returnFromShowcase(chosen.id), "cancelled");
  const returned = world.state.entities.find(body => body.id === chosen.id);
  assert.ok(world.insideField(returned));
  assert.ok(Math.hypot(returned.x - blocker.x, returned.y - blocker.y) > world.bodyRadius(returned) + world.bodyRadius(blocker));
  assert.equal(returned.dpBonus, chosen.dpBonus);
  assert.equal(returned.data, chosen.data);
  assert.equal(world.state.energy, energy - settings.energy.eggCost);
  assert.equal(world.state.experience, experience);
  assert.equal(world.state.showcase.length, 0);
  invariant(world);
  world.step();
  assert.equal(world.state.stats.battles, 0);
});

test("拖回失败保留展示个体和能量，允许旧档未知形态继续展示", () => {
  const world = make();
  const body = add(world, "Blitz Greymon", 9000);
  world.retire(body.id);
  const reject = (status, point = { x: 480, y: 300 }) => {
    const before = structuredClone(world.state);
    assert.equal(world.returnFromShowcase(body.id, point), status);
    if (status !== "cancelled") assert.equal(world.returnFromShowcase(body.id), status);
    assert.deepEqual(world.state, before);
  };
  reject("cancelled", { x: -1, y: 0 });
  reject("cancelled", { x: 0, y: NaN });
  world.state.showcase[0].formId = "unlisted";
  reject("unavailable");
  world.state.showcase[0].formId = body.formId;
  world.state.energy = 0;
  reject("energy");
  world.state.energy = world.capacity;
  for (let i = 0; i < world.capacity; i++) assert.ok(world.drop({ x: 200, y: 180 }));
  reject("full");
});

test("从展示栏拖回后进化为新形态可再次获得入栏经验", () => {
  const world = make();
  const body = add(world, "Shine Greymon", 10000);
  assert.ok(world.retire(body.id));
  assert.equal(world.returnFromShowcase(body.id, { x: 0, y: 0 }), "returned");
  const [returned] = world.state.entities;
  assert.ok(returned.x > 0 && returned.y > 0);
  returned.target = { id: world.form(returned).evolutions[0], completesAt: world.state.tick + 1 };
  world.step();
  assert.notEqual(returned.formId, body.formId);
  const xp = world.state.experience;
  assert.ok(world.retire(body.id));
  assert.equal(world.state.experience, xp + settings.progression.showcaseXp);
});

test("手动回收在场数码兽返还 1 点，保留图鉴且不占展示栏", () => {
  const world = make(game => { game.energy.initial = game.field.capacity; });
  const individual = add(world, "War Greymon", 2000);
  world.state.discovered.push(individual.formId);
  assert.equal(world.drop({ x: 700, y: 290 }), true);
  const egg = world.state.entities.find(entity => entity.kind === "egg");
  const energy = world.state.energy;
  assert.equal(world.recycle(egg.id), false);
  assert.equal(world.state.energy, energy);
  assert.equal(world.recycle(individual.id), true);
  assert.equal(world.state.energy, energy + 1);
  assert.equal(world.usedCapacity, world.config.settings.field.capacity);
  assert.deepEqual(world.state.entities, [egg]);
  assert.deepEqual(world.state.showcase, []);
  assert.equal(world.state.stats.retired, 0);
  assert.deepEqual(world.state.discovered, [individual.formId]);
  assert.equal(world.state.events.at(-1).marker, "已回收");

  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  assert.equal(resumed.recycle(individual.id), false);
  assert.equal(resumed.state.energy, energy + 1);
});

test("旧档超出容量时回收超出的能量并保留场上已有个体", () => {
  const original = make();
  const { capacity } = original.config.settings.field;
  const restore = () => new World(original.config, 0, decodeSave(JSON.stringify({ ...original.state, version: 6 }), original.config));
  add(original, "Blitz Greymon", 2000);
  original.state.energy = capacity + 10;
  assert.equal(restore().state.energy, capacity - 1);

  while (original.state.entities.length <= capacity) add(original, "Blitz Greymon", 2000);
  original.state.energy = 4;
  const resumed = restore();
  assert.equal(resumed.state.energy, 0);
  assert.equal(resumed.state.entities.length, capacity + 1);
  assert.equal(resumed.drop({ x: 480, y: 290 }), false);
  const [first, second] = resumed.state.entities;
  assert.equal(resumed.retire(first.id), true);
  assert.equal(resumed.state.energy, 0);
  assert.equal(resumed.retire(second.id), true);
  assert.equal(resumed.state.energy, 1);
  assert.equal(resumed.usedCapacity, capacity);
});

test("达到展示阶段或没有后续进化分支的个体可以入栏", () => {
  const world = make();
  const terminal = add(world, "Gold V-dramon", 5000);
  const lower = add(world, "Greymon", 5000);
  const mega = add(world, "Shine Greymon", 10000);
  const special = add(world, "Rasenmon", 15000);
  const higher = add(world, "Imperialdramon: Paladin Mode", 20000);
  const energy = world.state.energy;
  assert.ok(world.form(terminal).stage < settings.showcase.minimumStage);
  assert.ok(world.form(lower).evolutions.length > 0);
  assert.ok(world.form(mega).evolutions.length > 0);
  assert.equal(world.retire(lower.id), false);
  mega.target = { id: world.form(mega).evolutions[0], completesAt: world.state.tick + 1 };
  assert.equal(world.retire(mega.id), false);
  mega.target = null;
  const eligible = [terminal, mega, special, higher];
  for (const individual of eligible) {
    assert.equal(world.canRetire(individual), true);
    assert.equal(world.retire(individual.id), true);
  }
  assert.equal(world.state.energy, energy + eligible.length * settings.energy.retirementRefund);
  assert.deepEqual(world.state.showcase.map(entry => entry.id), eligible.map(individual => individual.id));
  invariant(world);
});

test("展示标签区分首次可展示、同形态已入栏和未达到展示条件", () => {
  const world = make();
  const first = add(world, "War Greymon", 2000);
  const duplicate = add(world, "War Greymon", 3000);
  const other = add(world, "Metal Garurumon", 2000);
  const lower = add(world, "Greymon", 2000);
  assert.equal(world.showcaseStatus(duplicate), "first");
  assert.equal(world.retire(first.id), true);
  assert.equal(world.showcaseStatus(duplicate), "duplicate");
  assert.equal(world.showcaseStatus(other), "first");
  assert.equal(world.showcaseStatus(lower), undefined);
});

test("拖住数码兽时停止移动和碰撞，场内松手后恢复战斗", () => {
  const world = make();
  const held = add(world, "Agumon", 3000, 380);
  const other = add(world, "Agumon", 3000, 410);
  held.vx = 50;
  assert.equal(world.beginDrag(held.id), true);
  assert.equal(world.beginDrag(other.id), false);
  world.moveDrag({ x: other.x, y: other.y });
  stepFor(world, 1);
  assert.equal(held.x, 380);
  assert.equal(world.dragged.position.x, other.x);
  assert.equal(world.state.stats.battles, 0);
  assert.deepEqual(world.state.contacts, []);

  assert.equal(world.releaseDrag({ x: other.x, y: other.y }), "placed");
  assert.equal(world.dragged, undefined);
  assert.equal(held.x, 410);
  world.step();
  assert.equal(world.state.stats.battles, 1);
  assert.equal(world.state.events.at(-1).kind, "draw");
});

test("普通个体拖到场外会留在边缘，符合展示资格才会入栏", () => {
  const world = make();
  const ordinary = add(world, "Greymon", 5000);
  const terminal = add(world, "Mihiramon", 4000);
  assert.equal(world.drop({ x: 550, y: 280 }), true);
  assert.equal(world.beginDrag(world.state.entities.at(-1).id), false);
  const energy = world.state.energy;
  const right = settings.field.right - settings.movement.bodyRadius;
  const outside = { x: settings.field.width + 50, y: 290 };

  assert.equal(world.beginDrag(ordinary.id), true);
  world.moveDrag(outside);
  assert.equal(world.draggingOut, false);
  assert.equal(world.dragged.position.x, right);
  world.cancelDrag();
  assert.equal(world.releaseDrag(outside), undefined);
  assert.equal(ordinary.x, 480);
  assert.equal(world.beginDrag(ordinary.id), true);
  assert.equal(world.releaseDrag(outside), "placed");
  assert.equal(ordinary.x, right);
  assert.equal(world.state.energy, energy);
  assert.deepEqual(world.state.showcase, []);

  assert.equal(world.beginDrag(terminal.id), true);
  world.moveDrag(outside);
  assert.equal(world.draggingOut, true);
  assert.equal(world.releaseDrag(outside), "showcase");
  assert.equal(world.state.showcase[0].id, terminal.id);
  assert.equal(world.state.energy, energy + settings.energy.retirementRefund);
});

test("后台时钟补算延迟的养成步数，手动暂停期间不计时", t => {
  const world = make();
  const clock = new SimulationClock(world.state.tickRate);
  const step = () => world.step();
  const workTime = t.mock.method(performance, "now", () => 0);
  world.drop({ x: 480, y: 290 });
  clock.resume(0);
  clock.advance(1000, step);
  assert.equal(world.state.entities[0].kind, "egg");
  let elapsed = 0;
  workTime.mock.mockImplementation(() => elapsed += 9);
  clock.advance(5000, step);
  assert.equal(world.state.tick, 31);
  assert.equal(clock.hasPendingSteps, true);
  workTime.mock.mockImplementation(() => 0);
  clock.advance(5000, step);
  assert.equal(world.state.tick, 150);
  assert.equal(clock.hasPendingSteps, false);
  assert.equal(world.state.entities[0].kind, "creature");

  clock.pause();
  assert.equal(clock.advance(65000, step), false);
  clock.resume(65000);
  clock.advance(66000, step);
  assert.equal(world.state.tick, 180);
});

test("存档复原后保留未孵化蛋、已选进化目标与随机序列", () => {
  const world = make();
  const baby = add(world, "Botamon", babyI.threshold - babyGrowth);
  baby.nextGrowth = 1;
  world.drop({ x: 430, y: 280 });
  world.step();
  assert.ok(baby.target);
  const text = JSON.stringify(world.state);
  const resumed = new World(world.config, 1, decodeSave(text, world.config));
  assert.equal(JSON.stringify(resumed.state), text);
  stepFor(resumed, 5);
  stepFor(world, 5);
  assert.deepEqual(resumed.state, world.state);
  assert.throws(() => decodeSave('{"version":9}', world.config));
});

test("旧档从基础 DP 开始成长并将资料取整，新档保留成长 DP 和入栏战斗 DP", () => {
  const world = make();
  const individual = add(world, "War Greymon", 2350);
  const archived = add(world, "Blitz Greymon", 6000);
  assert.equal(world.retire(archived.id), true);
  const old = structuredClone(world.state);
  old.version = 5;
  delete old.entities[0].dpBonus;
  old.entities[0].data = 2350.5;
  old.showcase[0].data = 5999.4;

  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(old), world.config));
  const body = resumed.state.entities[0];
  assert.equal(body.id, individual.id);
  assert.equal(body.data, 2351);
  assert.equal(resumed.combatDp(body), 12000);
  assert.equal(resumed.state.showcase[0].data, 5999);
  body.nextGrowth = resumed.state.tick + 1;
  resumed.step();
  const reloaded = new World(world.config, 0, decodeSave(JSON.stringify(resumed.state), world.config));
  const grown = reloaded.state.entities[0];
  assert.equal(reloaded.combatDp(grown), 12006);
  assert.equal(grown.data, 2378);
  stepFor(reloaded, settings.growth.intervalSeconds);
  assert.equal(grown.data, 2406);
  assert.equal(reloaded.retire(grown.id), true);
  const archive = decodeSave(JSON.stringify(reloaded.state), world.config).showcase.at(-1);
  assert.equal(archive.dp, 12012);
  assert.equal(archive.data, 2406);
});

test("逐阶进化的基准路线在降费后每一步仍需积累相同的新增资料", () => {
  const { config } = make();
  const steps = [
    ["Botamon", "Koromon", 2850, 150],
    ["Koromon", "Agumon", 2850, 650],
    ["Agumon", "Greymon", 7500, 7500],
    ["Greymon", "Metal Greymon", 15000, 15000],
    ["Metal Greymon", "War Greymon", 26000, 26000]
  ];
  let oldBalance = 2700;
  let newBalance = 2700;
  for (const [source, target, oldThreshold, oldCost] of steps) {
    const option = evolutionOptions(config, config.forms.get(source)).find(route => route.target.id === target);
    assert.equal(option.threshold - newBalance, oldThreshold - oldBalance, target);
    assert.equal(option.cost, Math.ceil(oldCost / 2), target);
    oldBalance = oldThreshold - oldCost;
    newBalance = option.threshold - option.cost;
  }
});

test("当前阶段和目标 DP 决定分支门槛，胜者只抽取达标分支，扣除所选路线的资料", () => {
  const edited = structuredClone(catalog);
  edited.species.find(form => form.id === "Greymon").evolutions = ["Metal Greymon", "Metal Greymon (Virus)"];
  const game = structuredClone(settings);
  game.evolution.stages["4"].chance = 1;
  const scenario = (data) => {
    const world = new World(createConfig(game, edited), 1000);
    const winner = add(world, "Greymon", data);
    const options = evolutionOptions(world.config, world.form(winner));
    assert.deepEqual(options.map(option => [option.target.dp, option.threshold, option.cost]), [
      [7000, 19150, 7500], [8000, 21350, 8600]
    ]);
    add(world, "Guilmon", 100, 490);
    world.step();
    return winner;
  };
  const below = scenario(19049);
  assert.equal(below.target, null);
  assert.equal(below.data, 19149);
  const lower = scenario(19050);
  assert.equal(lower.target?.id, "Metal Greymon");
  assert.equal(lower.data, 11650);
  const upper = scenario(21350);
  assert.equal(upper.target?.id, "Metal Greymon (Virus)");
  assert.equal(upper.data, 12850);
});

test("幼年期 II 的所有启用分支共用自然进化门槛，目标 DP 不影响抽取资格", () => {
  const modified = structuredClone(catalog);
  modified.species.find(form => form.id === "Koromon").evolutions = ["Agumon", "Gabumon"];
  const world = new World(createConfig(settings, modified), 1000);
  const baby = add(world, "Koromon", babyII.threshold - babyGrowth);
  baby.nextGrowth = 1;
  assert.deepEqual(evolutionOptions(world.config, world.form(baby)).map(option => [
    option.target.dp, option.threshold, option.cost
  ]), [[1000, babyII.threshold, 325], [2000, babyII.threshold, 325]]);
  world.step();
  assert.equal(baby.target?.id, "Gabumon");
  assert.equal(baby.data, babyII.threshold - 325);
});

test("旧存档保留养成区进度，展示栏保存每个终阶个体且不会重复回收", () => {
  const world = make();
  const first = add(world, "Blitz Greymon", 19000);
  const second = add(world, "Blitz Greymon", 20000);
  const { showcase: _showcase, ...old } = world.state;
  const entities = old.entities.map(({ history: _history, ...entity }) => entity);
  const restored = decodeSave(JSON.stringify({ ...old, version: 1, entities }), world.config);
  assert.deepEqual(restored.entities, entities.map(entity => ({ ...entity, history: { complete: false, ancestors: [] } })));
  assert.deepEqual(restored.showcase, []);
  assert.equal(restored.energy, old.energy);
  const resumed = new World(world.config, 0, restored);
  assert.equal(resumed.retire(first.id), true);
  assert.equal(resumed.retire(second.id), true);
  const reopened = new World(world.config, 0, decodeSave(JSON.stringify(resumed.state), world.config));
  stepFor(reopened, 10);
  assert.deepEqual(reopened.state.showcase.map(({ id, data }) => [id, data]), [[first.id, 19000], [second.id, 20000]]);
  assert.equal(reopened.state.entities.length, 0);
  assert.equal(reopened.retire(first.id), false);
  invariant(reopened);
});

test("已完成的实际进化按顺序入档，刷新后再进化不会重复记录", () => {
  const world = make();
  world.state.seed = 1;
  const baby = add(world, "Botamon", babyI.threshold - babyGrowth);
  baby.nextGrowth = 1;
  world.step();
  assert.equal(baby.target?.id, "Koromon");
  assert.deepEqual(baby.history.ancestors, []);
  const resumed = new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
  stepFor(resumed, 3);
  const individual = resumed.state.entities[0];
  assert.deepEqual(individual.history.ancestors.map(form => form.formId), ["Botamon"]);
  for (const next of ["Agumon", "Greymon", "Metal Greymon", "Blitz Greymon"]) {
    assert.ok(resumed.form(individual).evolutions.includes(next));
    individual.target = { id: next, completesAt: resumed.state.tick + 1 };
    resumed.step();
  }
  assert.equal(resumed.retire(individual.id), true);
  const restored = decodeSave(JSON.stringify(resumed.state), world.config);
  const entry = restored.showcase[0];
  assert.equal(entry.formId, "Blitz Greymon");
  assert.equal(entry.history.complete, true);
  assert.deepEqual(entry.history.ancestors.map(form => form.formId), ["Botamon", "Koromon", "Agumon", "Greymon", "Metal Greymon"]);
  assert.ok(entry.history.ancestors.every(form => Object.keys(form).sort().join(",") === "formId,frame,name"));
});

test("旧展示个体保留原资料，并标记为缺少进化记录", () => {
  const world = make();
  const individual = add(world, "Blitz Greymon", 19000);
  assert.equal(world.retire(individual.id), true);
  const { history: _history, ...entry } = world.state.showcase[0];
  const old = { ...world.state, version: 2, showcase: [entry] };
  const restored = decodeSave(JSON.stringify(old), world.config);
  assert.deepEqual(restored.showcase, [{ ...entry, history: { complete: false, ancestors: [] } }]);
  assert.equal(restored.energy, world.state.energy);
});

test("图鉴仅在孵化或进化完成时激活，同种去重并保留已经离场的形态", () => {
  const oneEgg = structuredClone(catalog);
  for (const form of oneEgg.species) {
    if (form.id === "Botamon") form.eggWeight = 1;
    else delete form.eggWeight;
  }
  const world = new World(createConfig(settings, oneEgg), 1000);
  world.drop({ x: 270, y: 250 });
  world.drop({ x: 710, y: 250 });
  assert.deepEqual(world.state.discovered, []);
  stepFor(world, settings.egg.fallSeconds + settings.egg.hatchSeconds);
  assert.deepEqual(world.state.discovered, ["Botamon"]);
  const first = world.state.entities[0];
  first.data = babyI.threshold - babyGrowth;
  first.nextGrowth = world.state.tick + 1;
  world.step();
  const targetId = first.target?.id;
  assert.ok(targetId);
  assert.deepEqual(world.state.discovered, ["Botamon"]);
  stepFor(world, settings.evolution.durationSeconds);
  assert.deepEqual(world.state.discovered, ["Botamon", targetId]);
  world.state.entities.length = 0;
  assert.deepEqual(decodeSave(JSON.stringify(world.state), world.config).discovered, ["Botamon", targetId]);
});

test("项目数码兽配置统一维护孵化权重、属性、DP 和进化路线", () => {
  const edited = structuredClone(catalog);
  const botamon = edited.species.find(form => form.id === "Botamon");
  botamon.eggWeight = 7;
  botamon.evolutions = ["Koromon"];
  const agumon = edited.species.find(form => form.id === "Agumon");
  agumon.dp = 2100;
  agumon.attribute = "data";
  const config = createConfig(settings, edited);
  assert.deepEqual(config.eggs.find(([id]) => id === "Botamon"), ["Botamon", 7]);
  assert.deepEqual(config.forms.get("Botamon").evolutions, ["Koromon"]);
  assert.equal(config.forms.get("Agumon").dp, 2100);
  assert.equal(config.forms.get("Agumon").attribute, "data");
  botamon.evolutions = ["missing"];
  assert.throws(() => createConfig(settings, edited), /Botamon\.evolutions/);
});

test("同一养成阶段保留各形态的图鉴等级", () => {
  const world = make();
  for (const [id, stage, stageName] of [["Greymon", 4, "成熟期"], ["Agnimon", 4, "混合体"],
    ["Metal Greymon", 5, "完全体"], ["Fladramon", 5, "装甲体"]]) {
    const form = world.config.forms.get(id);
    assert.equal(form.stage, stage);
    assert.equal(form.stageName, stageName);
  }
  const rapidmon = add(world, "Rapidmon (Armor)", 2000);
  assert.equal(world.form(rapidmon).stageName, "装甲体");
  assert.equal(world.canRetire(rapidmon), true);
  assert.equal(world.config.forms.get("Omegamon").stageName, "究极体");
});

test("合体战争形态在图鉴筛选和详情中使用对应的普通等级", async () => {
  const profiles = JSON.parse(await readFile(new URL("../public/data/digimon-profiles.json", import.meta.url), "utf8"));
  const { forms } = make().config;
  for (const [id, level] of [["Shoutmon", "成长期"], ["Shoutmon X4", "成熟期"],
    ["Cyberdramon (2010)", "完全体"], ["Shoutmon X7", "究极体"]]) {
    assert.equal(forms.get(id).stageName, level, id);
  }
  for (const form of forms.values()) {
    assert.doesNotMatch(form.stageName, /合体战争/, form.id);
    assert.equal(profiles[form.id].level, form.stageName, form.id);
  }
});

test("仅图鉴属性不明的形态可保留未确认，区分同名数码兽的不同形态", async () => {
  const profiles = JSON.parse(await readFile(new URL("../public/data/digimon-profiles.json", import.meta.url), "utf8"));
  const { forms } = make().config;
  for (const form of forms.values()) {
    if (form.attribute === "unclassified") assert.equal(profiles[form.id].attribute, "不明", form.id);
  }
  assert.equal(forms.get("Andiramon").attribute, "virus");
  assert.equal(forms.get("Andiramon (Deva)").attribute, "data");
  assert.equal(forms.get("Rapidmon").attribute, "vaccine");
  assert.equal(forms.get("Vikemon").attribute, "free");
});

test("图鉴中所有混合体的战斗属性都是可变种", () => {
  const { forms } = make().config;
  const hybrids = [...forms.values()].filter(form => form.stageName === "混合体");
  assert.ok(hybrids.length > 0);
  assert.ok(hybrids.every(form => form.attribute === "variable"));
});

test("数码蛋排除幼年期 II，幼年路线禁止跳阶段", () => {
  const edited = structuredClone(catalog);
  const koromon = edited.species.find(form => form.id === "Koromon");
  koromon.eggWeight = 2;
  assert.throws(() => createConfig(settings, edited), /Koromon\.eggWeight/);
  delete koromon.eggWeight;
  assert.deepEqual(edited.species.find(form => form.id === "Chicomon").evolutions, ["Chibimon"]);
  assert.ok(edited.species.find(form => form.id === "Punimon").evolutions.includes("Tunomon"));
  edited.species.find(form => form.id === "Botamon").evolutions = ["Agumon"];
  assert.throws(() => createConfig(settings, edited), /Botamon\.evolutions/);
});

test("旧存档中的幼年期 II 数码蛋和待完成的跳级进化平滑转入新路线", () => {
  const world = make();
  assert.equal(world.drop({ x: 300, y: 250 }), true);
  const egg = world.state.entities[0];
  egg.formId = "Koromon";
  const baby = add(world, "Botamon", 2200, 500);
  baby.target = { id: "Guilmon", completesAt: 90 };
  const existingRookie = add(world, "Agumon", 3000, 800);
  world.state.discovered = ["Botamon", "Agumon"];
  const restored = decodeSave(JSON.stringify({ ...world.state, version: 4 }), world.config);
  assert.equal(restored.version, world.state.version);
  assert.equal(restored.energy, world.state.energy);
  assert.deepEqual(restored.discovered, world.state.discovered);
  assert.deepEqual(restored.entities[0], { ...egg, formId: "Botamon" });
  assert.deepEqual(restored.entities[1], { ...baby, target: { id: "Koromon", completesAt: 90 } });
  assert.deepEqual(restored.entities[2], existingRookie);
  const resumed = new World(world.config, 0, restored);
  stepFor(resumed, 3);
  assert.equal(resumed.state.entities[0].formId, "Botamon");
  assert.equal(resumed.state.entities[1].formId, "Koromon");
  assert.equal(resumed.state.entities[1].data, 2200);
});

test("旧存档从养成区、展示栏与已记录历程恢复图鉴，未孵化和未完成进化的形态仍锁定", () => {
  const world = make();
  const greymon = add(world, "Greymon", 18000);
  greymon.target = { id: "Metal Greymon", completesAt: 30 };
  const retired = add(world, "Blitz Greymon", 19000);
  retired.history.ancestors = [{ formId: "Agumon", name: "亚古兽", frame: world.config.forms.get("Agumon").frames[0] }];
  assert.equal(world.retire(retired.id), true);
  assert.equal(world.drop({ x: 500, y: 300 }), true);
  const restored = decodeSave(JSON.stringify({ ...world.state, version: 3 }), world.config);
  assert.deepEqual(restored.discovered, ["Greymon", "Blitz Greymon", "Agumon"]);
  assert.equal(restored.energy, world.state.energy);
});
