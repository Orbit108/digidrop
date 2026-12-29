import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { World } from "../.build/js/world.js";
import { decodeSave } from "../.build/js/save.js";
import { createConfig } from "../.build/js/config.js";
import { armors } from "../.build/js/armor.js";
import { armorAt } from "../.build/js/armor-effects.js";
import { evolutionOptions, evolutionBranches } from "../.build/js/evolution.js";
import { evolutionGraph } from "../.build/js/evolution-graph.js";
import { executeGmCommand, gmCompletions } from "../.build/js/gm-console.js";

const data = name => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));
const settings = data("game");
const catalog = data("catalog");
const config = createConfig(settings, catalog);
const make = () => new World(config, 123);
const resume = world => new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
function step(world, count) {
  for (let i = 0; i < count; i++) world.step();
}
function add(world, id, x, y = 300) {
  return Object.assign(world.addDigimon(id, 70), { x, y, nextGrowth: 999999, nextTurn: 999999, vx: 0, vy: 0 });
}
function site(world, armor = "勇气") {
  return world.state.relic = { x: 480, y: 300, armor, work: 0, participants: [] };
}

test("GM 指定遗迹可续存并正常挖掘，已有遗迹和掉落物只在明确替换时移除", () => {
  const world = make();
  world.step();
  assert.ok(executeGmCommand(world, "addRelic 勇气").ok);
  assert.equal(world.state.nextRelicAt, undefined);
  const site = world.state.relic;
  assert.equal(site.armor, "勇气");
  add(world, "V-mon", site.x, site.y);
  world.step();
  assert.equal(site.work, 1);
  assert.equal(executeGmCommand(world, "addRelic 友情").ok, false);
  assert.equal(world.state.relic, site);
  const next = resume(world);
  step(next, 24 * next.state.tickRate - 2);
  assert.equal(next.state.relic.droppedAt, undefined);
  next.step();
  assert.ok(next.state.relic.droppedAt);
  assert.equal(executeGmCommand(next, "addRelic 友情").ok, false);
  const pickup = resume(next);
  step(pickup, pickup.dropTicks);
  assert.equal(pickup.state.entities[0].target.id, "Fladramon");
  assert.ok(executeGmCommand(next, "addRelic 友情 --replace").ok);
  assert.equal(next.state.relic.armor, "友情");
  assert.equal(next.state.relic.work, 0);
  assert.equal(next.state.relic.droppedAt, undefined);
});

test("GM 装甲直接入库并支持数量、补全、读档与手动进化", () => {
  const world = make();
  const body = add(world, "V-mon", 400);
  const energy = world.state.energy;
  for (const name of armors) assert.ok(executeGmCommand(world, "addArmor " + name).ok);
  assert.ok(executeGmCommand(world, " ADDARMOR   勇气  3 ").ok);
  assert.equal(body.target, null);
  assert.equal(body.data, 70);
  assert.equal(world.state.energy, energy);
  const loaded = resume(world);
  assert.equal(loaded.state.armorStock.勇气, 4);
  assert.ok(loaded.useArmor("勇气", body.id));
  assert.equal(loaded.state.entities[0].target.id, "Fladramon");
  assert.equal(loaded.state.armorStock.勇气, 3);
  assert.deepEqual(gmCompletions(config.forms, "addR"), ["elic "]);
  assert.deepEqual(gmCompletions(config.forms, "addRelic "), armors);
  assert.deepEqual(gmCompletions(config.forms, "addArmor 命"), ["运"]);
});

test("装甲首次入库和叠加各播放一次飞入动效，存档只保留库存", () => {
  const world = make();
  add(world, "Greymon", 300);
  Object.assign(site(world, "知识"), { x: 300, droppedAt: 0, work: world.digTicks });
  step(world, world.dropTicks);
  assert.equal(world.state.armorStock.知识, 1);
  assert.deepEqual(world.effects, [
    { kind: "armor", name: "知识", from: { x: 300, y: 275 }, tick: world.dropTicks }
  ]);
  world.step();
  assert.ok(world.addArmor("知识", 3));
  assert.equal(world.state.armorStock.知识, 4);
  assert.equal(world.effects.length, 2);
  assert.deepEqual(world.effects[1], {
    kind: "armor", name: "知识", from: { x: 480, y: 260 }, tick: world.state.tick
  });
  const restored = resume(world);
  assert.deepEqual(restored.effects, []);
  assert.equal(restored.state.armorStock.知识, 4);
});

test("GM 命令参数不合法或 GM 关闭时不改动场景与库存", () => {
  const world = make();
  const before = structuredClone(world.state);
  for (const command of ["addArmor", "addArmor 未知", "addArmor 勇气 -1", "addArmor 爱心 0", "addArmor 友情 1.5",
    "addArmor 奇迹 2 3", "addArmor 奇迹 9007199254740992", "addRelic", "addRelic 勇气 abc", "addRelic 未知 --replace"]) {
    assert.equal(executeGmCommand(world, command).ok, false, command);
  }
  assert.deepEqual(world.state, before);
  const game = structuredClone(settings);
  game.gm.enabled = false;
  const disabled = new World(createConfig(game, catalog), 123);
  assert.equal(executeGmCommand(disabled, "addArmor 勇气").ok, false);
  assert.equal(executeGmCommand(disabled, "addRelic 勇气").ok, false);
  assert.equal(disabled.addArmor("勇气"), false);
  assert.equal(disabled.addRelic("勇气", true), false);
  assert.deepEqual(disabled.state, before);
});

test("自然生成的遗迹只掉落九种装甲，奇迹和命运仍可用于 GM 测试并续存", () => {
  const world = make();
  const drops = new Set();
  for (let i = 0; i < 256; i++) {
    world.state.nextRelicAt = world.state.tick + 1;
    world.step();
    drops.add(world.state.relic.armor);
    delete world.state.relic;
  }
  assert.deepEqual(drops, new Set(["勇气", "友情", "爱心", "纯真", "知识", "诚实", "希望", "光明", "温柔"]));
  for (const name of ["奇迹", "命运"]) {
    assert.ok(world.addRelic(name, true));
    assert.ok(world.addArmor(name));
    const loaded = resume(world);
    assert.equal(loaded.state.relic.armor, name);
    assert.equal(loaded.state.armorStock[name], 1);
  }
});

test("旧存档的遗迹剩余等待时间最多 7 分钟，较短的倒计时不重置", () => {
  const world = make();
  world.state.tick = world.ticks(600);
  world.state.nextRelicAt = world.state.tick + world.ticks(800);
  const loaded = resume(world);
  assert.equal(loaded.state.nextRelicAt - loaded.state.tick, loaded.ticks(420));
  step(loaded, loaded.ticks(360));
  assert.equal(resume(loaded).state.nextRelicAt - loaded.state.tick, loaded.ticks(60));
});

test("默认间隔下读档后按时生成遗迹，查询不改计时，拾取后才安排下一轮", () => {
  const world = make();
  const status = w => {
    const before = structuredClone(w.state);
    const result = executeGmCommand(w, "relicStatus");
    assert.ok(result.ok && result.readOnly);
    assert.deepEqual(w.state, before);
    return result.message;
  };
  assert.deepEqual(gmCompletions(config.forms, "relic"), ["Status"]);
  assert.match(status(world), /开始运行/);
  world.step();
  const due = world.state.nextRelicAt;
  assert.deepEqual(settings.relic.intervalSeconds, [180, 420]);
  assert.ok(due >= world.ticks(180) && due <= world.ticks(420));
  step(world, due - world.state.tick - world.ticks(61));
  const next = resume(world);
  assert.match(status(next), /1 分 1 秒/);
  step(next, next.ticks(61) - 1);
  assert.equal(next.state.relic, undefined);
  next.step();
  const relic = next.state.relic;
  assert.equal(next.state.tick, due);
  assert.match(status(next), /遗迹 · 已挖掘 0%/);
  add(next, "V-mon", relic.x, relic.y);
  step(next, next.digTicks / 2);
  assert.match(status(next), /50% · 1 只正在挖掘/);
  step(next, next.digTicks / 2);
  assert.match(status(next), /装甲待拾取/);
  assert.equal(next.state.nextRelicAt, undefined);
  step(next, next.dropTicks);
  const wait = next.state.nextRelicAt - next.state.tick;
  assert.ok(wait >= next.ticks(180) && wait <= next.ticks(420));
  step(next, wait);
  assert.ok(next.state.relic);
});

test("遗迹倒计时可续存，不占格；没有成长期时保留原遗迹，混合体不挖掘", () => {
  const game = structuredClone(settings);
  game.relic.intervalSeconds = [1, 1];
  const world = new World(createConfig(game, catalog), 100);
  add(world, "Greymon", 480);
  add(world, "Flamon", 480, 352);
  world.step();
  const next = resume(world);
  step(next, next.state.nextRelicAt - next.state.tick);
  assert.equal(next.usedCapacity, world.usedCapacity);
  const original = structuredClone(next.state.relic);
  assert.ok(armors.includes(original.armor));
  next.state.entities[0].x = original.x;
  next.state.entities[0].y = original.y;
  step(next, 100);
  assert.deepEqual(next.state.relic, original);
  assert.equal(next.state.nextRelicAt, undefined);
});

test("成长期自动前往遗迹，合作加速，拖开后再靠近及读档不重复发放", () => {
  const world = make();
  site(world);
  const a = add(world, "V-mon", 350);
  const b = add(world, "Hawkmon", 610);
  step(world, 60);
  assert.deepEqual(world.state.relic.participants, [a.id, b.id]);
  assert.equal(a.data, 1070);
  assert.equal(b.data, 1070);
  assert.ok(world.beginDrag(a.id));
  const work = world.state.relic.work;
  step(world, 10);
  assert.equal(world.state.relic.work, work + 10);
  // Put the first digger inside the pickup radius so it is unambiguously closest.
  world.releaseDrag({ x: 470, y: 300 });
  const next = resume(world);
  step(next, 10);
  assert.equal(next.state.relic.work, work + 30);
  assert.deepEqual(next.state.entities.map(body => body.data), [1070, 1070]);
  const remaining = Math.ceil((next.digTicks - next.state.relic.work) / 2);
  step(next, remaining - 1);
  assert.equal(next.state.relic.droppedAt, undefined);
  next.step();
  assert.ok(next.state.relic.droppedAt);
  const reopened = resume(next);
  step(reopened, reopened.dropTicks);
  assert.equal(reopened.state.relic, undefined);
  assert.ok(reopened.state.nextRelicAt > reopened.state.tick);
  assert.equal(reopened.state.entities.filter(body => body.data === 2070).length, 1);
  assert.equal(reopened.state.entities[0].target.id, "Fladramon");
  assert.equal(reopened.state.armorStock, undefined);
});

test("装甲点击区位于场地下沿之外，满栏时每件仍可单独点选", () => {
  const world = make();
  const { width, height, bottom } = settings.field;
  world.state.armorStock = Object.fromEntries(armors.map(name => [name, 1]));
  const floorEdge = bottom + 27;
  assert.equal(armorAt(world, { x: width / 2, y: floorEdge }), undefined);
  const y = (floorEdge + height) / 2;
  const hits = new Set(Array.from({ length: width }, (_, x) => armorAt(world, { x, y })).filter(Boolean));
  assert.deepEqual([...hits], armors);
});

test("变暗的装甲仍能点按，只有场上存在可立即进化的适配个体时才允许拖动", () => {
  const world = make();
  world.state.armorStock = { 勇气: 2 };
  const slot = { x: 480, y: 490 };
  assert.equal(world.canDragArmor("勇气"), false);
  assert.equal(armorAt(world, slot), "勇气");
  add(world, "Greymon", 320);
  assert.equal(world.canDragArmor("勇气"), false);
  const body = add(world, "V-mon", 510);
  assert.equal(world.canDragArmor("勇气"), true);
  assert.equal(world.canDragArmor("友情"), false);
  assert.ok(world.useArmor("勇气", body.id));
  assert.equal(world.canDragArmor("勇气"), false);
  assert.equal(armorAt(world, slot), "勇气");
  add(world, "V-mon", 700);
  assert.equal(world.canDragArmor("勇气"), true);
});

test("拾取者为成熟期且不适配，装甲叠加进收藏；拖拽失败不扣除，使用成功只扣一次", () => {
  const world = make();
  world.state.armorStock = { 勇气: 1 };
  const collector = add(world, "Greymon", 480);
  const eligible = add(world, "V-mon", 740);
  Object.assign(site(world), { droppedAt: 0, work: world.digTicks });
  step(world, world.dropTicks - 1);
  assert.equal(collector.data, 70);
  world.step();
  assert.equal(collector.data, 1070);
  assert.equal(eligible.data, 70);
  assert.equal(world.state.armorStock.勇气, 2);
  assert.equal(world.effects.filter(effect => effect.kind === "armor").length, 1);
  assert.equal(armorAt(world, { x: 480, y: 490 }), "勇气");
  assert.equal(world.useArmor("勇气", collector.id), false);
  assert.equal(world.useArmor("友情", eligible.id), false);
  assert.equal(world.useArmor("勇气", 9999), false);
  assert.equal(world.useArmor("勇气", eligible.id), true);
  assert.equal(world.useArmor("勇气", eligible.id), false);
  assert.equal(world.beginDrag(eligible.id), false);
  assert.equal(world.recycle(eligible.id), false);
  assert.equal(world.state.armorStock.勇气, 1);
  assert.equal(eligible.target.id, "Fladramon");
  assert.equal(eligible.data, 70);
});

test("同一只挖掘并拾取获得两份资料，直接进化不动库存；旋升和包裹均能续播", () => {
  const world = make();
  world.state.armorStock = { 命运: 3 };
  site(world, "命运");
  const body = add(world, "Terriermon", 430);
  body.dpBonus = 99;
  step(world, world.digTicks + world.dropTicks);
  assert.equal(body.data, 2070);
  assert.equal(body.target.id, "Rapidmon (Armor)");
  const { armor, completesAt } = body.target;
  const rising = resume(world);
  step(rising, armor.wrapsAt - world.state.tick);
  const wrapping = resume(rising);
  step(wrapping, completesAt - wrapping.state.tick);
  step(world, completesAt - world.state.tick);
  assert.deepEqual(wrapping.state, world.state);
  assert.equal(body.formId, "Rapidmon (Armor)");
  assert.equal(body.data, 2070);
  assert.equal(body.dpBonus, 99);
  assert.equal(world.state.armorStock.命运, 3);
  assert.equal(world.effects.some(effect => effect.kind === "armor"), false);
  assert.deepEqual(body.history.ancestors.map(a => a.formId), ["Terriermon"]);
  assert.equal(world.state.events.filter(e => e.kind === "evolved").length, 1);
  assert.equal(world.state.events.find(e => e.kind === "evolved").armor, "命运");
});

test("全部装甲体只走适配分支，已付费的旧档进化继续完成", () => {
  const targets = new Set();
  for (const form of config.forms.values()) {
    assert.ok(evolutionOptions(config, form).every(branch => branch.target.stageName !== "装甲体"));
    for (const branch of evolutionBranches(config, form).filter(branch => branch.armor)) {
      assert.equal(branch.threshold, undefined);
      const world = make();
      const body = add(world, form.id, 480);
      world.state.armorStock = { [branch.armor]: 1 };
      assert.ok(world.useArmor(branch.armor, body.id));
      assert.equal(body.target.id, branch.target.id);
      targets.add(branch.target.id);
    }
  }
  assert.equal(targets.size, 23);
  assert.ok(targets.has("Magnamon"));
  const world = make();
  const old = add(world, "V-mon", 480);
  old.target = { id: "Magnamon", completesAt: 1 };
  const restored = resume(world);
  restored.step();
  assert.equal(restored.state.entities[0].formId, "Magnamon");
  assert.equal(restored.state.entities[0].data, 70);
  assert.equal(restored.state.armorStock, undefined);
});

test("23 个装甲体中金甲龙兽和装甲体拉比兽为 6 阶，其余为 5 阶，均可直接入栏且不能继续进化", () => {
  const forms = [...config.forms.values()].filter(form => form.stageName === "装甲体");
  assert.equal(forms.length, 23);
  const stageSix = new Set(["Magnamon", "Rapidmon (Armor)"]);
  assert.deepEqual(new Set(forms.filter(form => form.stage === 6).map(form => form.id)), stageSix);
  for (const form of forms) {
    assert.equal(form.stage, stageSix.has(form.id) ? 6 : 5, form.id);
    const world = make();
    const body = add(world, form.id, 480);
    world.state.armorStock = Object.fromEntries(armors.map(name => [name, 1]));
    assert.deepEqual(evolutionBranches(config, form), [], form.id);
    assert.ok(!evolutionGraph(config.forms, form.id, config.jogressEvolutions).some(c => c.level === 1), form.id);
    for (const name of armors) assert.equal(world.useArmor(name, body.id), false);
    assert.ok(world.retire(body.id), form.id);
  }
  const world = make();
  const shadow = add(world, "Shadramon", 480);
  add(world, "XV-mon", 500);
  shadow.data = 100000;
  shadow.dpBonus = 20000;
  world.step();
  assert.equal(world.state.stats.battles, 1);
  assert.equal(shadow.target, null);
  const edited = structuredClone(catalog);
  edited.species.find(f => f.id === "Fladramon").evolutions.push("Magnamon");
  assert.throws(() => createConfig(settings, edited), /装甲体不能继续进化/);
  const badPair = structuredClone(catalog);
  badPair.species.find(f => f.id === "Dinobeemon").jogressEvolutions[0].materials[0].formId = "Shadramon";
  assert.throws(() => createConfig(settings, badPair), /Dinobeemon.jogressEvolutions/);
});

test("飞虫兽资料更多时联展为恐蜂兽，其余为机甲龙兽，出场顺序和读档不影响结果", () => {
  for (const [sting, xv, expected] of [[1, 0, "Dinobeemon"], [0, 1, "Paildramon"], [0, 0, "Paildramon"], [500, 500, "Paildramon"]]) {
    for (const reverse of [false, true]) {
      const world = make();
      add(world, "Stingmon", 480).data = sting;
      add(world, "XV-mon", 500).data = xv;
      if (reverse) world.state.entities.reverse();
      world.step();
      const target = world.state.entities[0].target;
      assert.equal(target.id, expected);
      const next = resume(world);
      step(next, target.completesAt - next.state.tick);
      assert.deepEqual(next.state.entities.map(e => [e.formId, e.data]), [[expected, sting + xv]]);
    }
  }
});

test("旧档中已锁定的装甲体后续路线以及旧联展可续播，不开放新入口", () => {
  for (const [id, target] of [["Fladramon", "Magnamon"], ["Digmon", "Jyagamon"], ["Shadramon", "Dinobeemon"]]) {
    const world = make();
    const body = add(world, id, 480);
    world.state.tick = 1;
    body.target = { id: target, completesAt: 3 };
    if (id === "Fladramon") body.target.armor = { name: "奇迹", startsAt: 0, wrapsAt: 2 };
    const next = resume(world);
    step(next, 2);
    assert.equal(next.state.entities[0].formId, target);
  }
  for (const [source, id] of [["Shadramon", "Dinobeemon"], ["Stingmon", "Paildramon"]]) {
    const world = make();
    const a = add(world, source, 460), b = add(world, "XV-mon", 520);
    a.data = b.data + 1;
    a.target = { id, completesAt: 2, jogress: { partnerId: b.id, startsAt: 0 } };
    b.target = { id, completesAt: 2, jogress: { partnerId: a.id, startsAt: 0 } };
    const next = resume(world);
    step(next, 2);
    assert.deepEqual(next.state.entities.map(e => e.formId), [id]);
  }
});

test("拒绝伪造的装甲配方、计时、库存和重复挖掘记录", () => {
  const world = make();
  const body = add(world, "V-mon", 480);
  world.state.armorStock = { 勇气: 2 };
  world.useArmor("勇气", body.id);
  body.target.armor.name = "友情";
  assert.throws(() => resume(world), /装甲进化/);
  body.target.armor.name = "勇气";
  body.target.armor.wrapsAt = body.target.completesAt;
  assert.throws(() => resume(world), /装甲进化/);
  world.state.armorStock.勇气 = -1;
  assert.throws(() => resume(world), /装甲收藏/);
  Object.assign(site(world), { work: 2, participants: [body.id, body.id] });
  assert.throws(() => resume(world), /遗迹/);
});
