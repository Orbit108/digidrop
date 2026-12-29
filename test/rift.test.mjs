import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ArenaMatch, prepareArenaBattle } from "../.build/js/arena.js";
import { withArenaSkills } from "../.build/js/arena-skills.js";
import { createConfig } from "../.build/js/config.js";
import { executeGmCommand } from "../.build/js/gm-console.js";
import { decodeSave } from "../.build/js/save.js";
import { reachableUltimateOptions } from "../.build/js/evolution.js";
import { miraclePhase } from "../.build/js/miracle-effects.js";
import { World } from "../.build/js/world.js";

const read = name => JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url)));
const settings = read("game"), catalog = read("catalog");
const configure = game => withArenaSkills(createConfig(game, catalog), read("arenaSkillTypes"), read("arenaSkillEffects"));
const config = configure(settings);
// These seeded outcomes exercise specific survivor counts, independent of live boss tuning.
const fixedSettings = structuredClone(settings);
Object.assign(fixedSettings.rift.dungeons.find(d => d.armor === "奇迹"), { data: 24000, damageScale: 1.5, cooldownRate: 1 });
const fixedBattle = configure(fixedSettings);
const resume = world => new World(world.config, 0, decodeSave(JSON.stringify(world.state), world.config));
function team(world) {
  return ["Agumon", "Greymon", "Gabumon", "Garurumon", "Growmon", "V-mon"].map(id => world.addDigimon(id, 4800));
}

test("裂隙按现实时间保留一小时，读档及暂停不续期，截止时不能开战", t => {
  const now = t.mock.method(Date, "now", () => 10000000);
  const world = new World(config, 8);
  const ids = team(world).map(f => f.id);
  world.addRift("奇迹");
  assert.equal(world.riftSecondsLeft, 3600);
  assert.equal(world.state.riftExpiresAt, 13600000);
  now.mock.mockImplementation(() => 13599999);
  const next = resume(world);
  assert.equal(next.riftSecondsLeft, 1);
  now.mock.mockImplementation(() => 13600000);
  assert.equal(next.challengeRift(ids), undefined);
  assert.equal(resume(next).state.rift, undefined);
  next.step();
  assert.equal(next.state.rift, undefined);
  assert.equal(next.state.riftExpiresAt, undefined);
  assert.ok(next.addRift("命运"));
  assert.equal(next.riftSecondsLeft, 3600);
});

test("旧裂隙首次读档补足时限，放弃后可再次出现，错误的时限无法载入", t => {
  t.mock.method(Date, "now", () => 1000);
  const world = new World(config, 8);
  world.addRift("奇迹");
  delete world.state.riftExpiresAt;
  const next = resume(world);
  assert.equal(next.state.riftExpiresAt, 3601000);
  assert.equal(next.abandonRift(), true);
  assert.equal(next.abandonRift(), false);
  assert.equal(resume(next).state.rift, undefined);
  assert.equal(next.state.riftExpiresAt, undefined);
  assert.ok(next.addRift("奇迹"));
  next.state.riftExpiresAt = "3601000";
  assert.throws(() => resume(next), /试炼/);
});

test("按养成时间判定，已有试炼跨多轮及读档仍唯一，停用的试炼不阻塞旧存档", () => {
  const game = structuredClone(settings);
  Object.assign(game.rift, { intervalSeconds: 1, chance: 1 });
  game.rift.dungeons = [game.rift.dungeons[1]];
  const world = new World(configure(game), 8);
  for (let i = 1; i < world.state.tickRate; i++) world.step();
  assert.equal(world.state.rift, undefined);
  world.step();
  assert.equal(world.state.rift, "命运");
  assert.ok(world.riftSecondsLeft > 0);
  const next = resume(world);
  for (let i = 0; i < 3 * next.state.tickRate; i++) next.step();
  assert.equal(next.dungeon.boss, "Rapidmon (Armor)");
  assert.equal(next.state.events.filter(e => e.text === "命运试炼已开启").length, 1);
  assert.equal(executeGmCommand(next, "rift 命运").ok, false);
  game.rift.dungeons = [settings.rift.dungeons[0]];
  assert.equal(resume(next).state.rift, undefined);
  game.rift.chance = 0;
  const disabled = new World(configure(game), 7);
  for (let i = 0; i < 90; i++) disabled.step();
  assert.equal(disabled.dungeon, undefined);
});

test("校验首领与装甲、概率、队伍人数和重名试炼", () => {
  for (const change of [r => r.dungeons[1].boss = "Rapidmon", r => r.dungeons.push(r.dungeons[0]),
    r => r.chance = 1.1, r => r.partySize = 0, r => r.dungeons[0].damageScale = -1,
    ...[0, -1, Infinity, null, "2"].map(value => r => r.dungeons[0].cooldownRate = value)]) {
    const game = structuredClone(settings);
    change(game.rift);
    assert.throws(() => createConfig(game, catalog), /rift/);
  }
});

test("试炼首领单独调整共享与独立冷却，保留原施法时间、我方技能和普通角斗场技能", () => {
  for (const [rate, shared, independent] of [[2, 2, 3], [.5, 8, 12]]) {
    const game = structuredClone(settings);
    const armor = "奇迹";
    const dungeon = game.rift.dungeons.find(d => d.armor === armor);
    dungeon.cooldownRate = rate;
    const tuned = configure(game);
    const bossId = dungeon.boss;
    const nova = tuned.arenaSkills.get(bossId).find(s => s.type === "nova");
    tuned.arenaSkills.set(bossId, [{ ...nova, cooldown: 4, independentCooldown: 6 }]);
    const world = new World(tuned, 2);
    const ids = team(world).map(f => f.id);
    world.addRift(armor);
    const result = world.challengeRift(ids);
    const replay = new ArenaMatch(tuned, result.battle);
    for (const ally of replay.fighters.slice(0, -1)) {
      assert.equal(ally.skills, tuned.arenaSkills.get(ally.formId));
    }
    while (!replay.winner) replay.step();
    assert.equal(replay.winner.team === "party", result.won);
    assert.deepEqual(replay.awakening, result.awakening);

    const match = new ArenaMatch(tuned, result.battle);
    const enemy = match.fighters.at(-1);
    const skill = enemy.skills[0];
    for (const ally of match.fighters.slice(0, -1)) ally.recoverUntil = 999;
    match.combat.start(enemy, match.fighters[0], skill);
    const release = match.ticks(nova.windup);
    assert.equal(enemy.cast.release, release);
    assert.equal(enemy.recoverUntil, release + match.ticks(nova.recovery));
    assert.equal(enemy.cooldownUntil, release + match.ticks(shared));
    while (match.tick < release) match.step();
    assert.equal(enemy.skillCooldowns.get(skill), release + match.ticks(independent));
    const entry = { formId: bossId, data: 4000, growthDp: 0 };
    const normal = new ArenaMatch(tuned, prepareArenaBattle(tuned, [entry, entry], 1, false));
    assert.equal(normal.fighters[0].skills[0].cooldown, 4);
    assert.equal(normal.fighters[0].skills[0].independentCooldown, 6);
  }
});

test("改变配置后按指定队伍人数、首领资料与奖励结算", () => {
  const game = structuredClone(settings);
  Object.assign(game.rift, { partySize: 2, reward: 137 });
  Object.assign(game.rift.dungeons[0], { data: 1, damageScale: .001 });
  delete game.rift.dungeons[0].cooldownRate; // Older configs use the original cooldowns.
  const world = new World(configure(game), 2);
  const [first, second, reserve] = team(world);
  world.addRift("奇迹");
  const result = world.challengeRift([first.id, second.id]);
  assert.ok(result.won);
  assert.equal(result.battle.seats.at(-1).data, 1);
  const boss = new ArenaMatch(world.config, result.battle).fighters.at(-1);
  assert.equal(boss.skills, world.config.arenaSkills.get(boss.formId));
  assert.deepEqual([first.data, second.data, reserve.data], [4937, 4937, 4800]);
});

test("试炼以转换后的个人资料为满血和回复上限，普通角斗场保留统一上限", () => {
  {
    const armor = "奇迹";
    const world = new World(config, 17);
    const party = team(world);
    [2000, 3000, 4250, 6500, 7200, 9000].forEach((n, i) => party[i].data = n);
    world.addRift(armor);
    const result = world.challengeRift(party.map(f => f.id));
    const match = new ArenaMatch(config, result.battle);
    const members = match.fighters.slice(0, -1);
    assert.deepEqual(members.map(f => match.dataCap(f)), [3000, 3000, 4250, 6500, 6500, 6500]);
    assert.ok(match.fighters.every(f => f.data === match.dataCap(f)));
    const f = members[2];
    f.data -= 100;
    match.items.push({ kind: "meat", x: f.x, y: f.y, expiresAt: 20 });
    match.step();
    assert.equal(f.data, 4250);
  }
  const entry = { formId: "Agumon", data: 3000, growthDp: 0 };
  const match = new ArenaMatch(config, prepareArenaBattle(config, [entry, entry], 17, false));
  assert.equal(match.dataCap(match.fighters[0]), 6500);
});

test("报名只接受六个不同且可出战的养成个体，无效请求不消耗试炼", () => {
  const world = new World(config, 2);
  const members = team(world);
  const ids = members.map(f => f.id);
  assert.ok(executeGmCommand(world, "rift 奇迹").ok);
  assert.deepEqual(world.riftCandidates(), members);
  for (const invalid of [ids.slice(1), ids.concat(1), [ids[1], ...ids.slice(1)], [-1, ...ids.slice(1)]]) {
    assert.equal(world.challengeRift(invalid), undefined);
  }
  world.beginDrag(ids[0]);
  assert.equal(world.challengeRift(ids), undefined);
  world.cancelDrag();
  members[0].target = { id: "Greymon", completesAt: 100 };
  members[1].landing = { startsAt: 0, landsAt: 10, height: 4 };
  members[2].formId = "Magnamon";
  members[3].formId = "Agnimon";
  assert.deepEqual(world.riftCandidates(), members.slice(4));
  assert.equal(world.challengeRift(ids), undefined);
  assert.equal(world.state.rift, "奇迹");
  assert.ok(members.every(f => f.data === 4800));
});

test("奇迹试炼混编实战无友伤，淘汰成员同得资料，装甲只入库一次", () => {
  const armor = "奇迹", boss = "Magnamon";
  const world = new World(fixedBattle, 2);
  const members = team(world);
  const ids = members.map(f => f.id);
  world.state.capacityFloor = 7;
  world.addRift(armor);
  const bench = world.addDigimon("V-mon", 1);
  world.state.seed = 3;
  const result = world.challengeRift(ids);
  const match = new ArenaMatch(world.config, result.battle);
  assert.equal(match.fighters.at(-1).form.id, boss);
  assert.equal(match.fighters.length, 7);
  const damage = members.map(() => 0);
  while (!match.winner) {
    match.step();
    for (const f of match.fighters) {
      if (f.opponentSlot !== undefined) assert.notEqual(f.team, match.fighters[f.opponentSlot].team);
    }
    for (const event of match.combat.events) {
      if (event.kind === "damage" && event.tick === match.tick) {
        assert.notEqual(match.fighters[event.source].team, match.fighters[event.slot].team);
        if (match.fighters[event.slot].team === "boss") damage[event.source] += event.amount;
      }
    }
  }
  assert.equal(match.winner.team, "party");
  assert.equal(result.won, true);
  const slot = damage.indexOf(Math.max(...damage));
  assert.ok(damage[slot] > 0);
  assert.deepEqual(result.mvp, { slot, formId: members[slot].formId, damage: damage[slot] });
  const alive = match.fighters.filter(f => f.data > 0);
  assert.ok(alive.length > 1 && alive.length < 6);
  assert.ok(members.every(f => f.data === 9800));
  assert.equal(bench.data, 1);
  assert.equal(world.challengeRift(ids), undefined);
  const next = resume(world);
  assert.deepEqual(next.state.armorStock, { [armor]: 1 });
  assert.equal(next.state.rift, undefined);
  assert.equal(next.state.riftExpiresAt, undefined);
  assert.equal(next.challengeRift(ids), undefined);
});

test("战败按原履历退化一阶，缺失履历时取合法前身，幼年期 DP 与存档一致", () => {
  // Isolate the defeat penalty from changes to the live boss's attribute or balance.
  const game = structuredClone(settings);
  Object.assign(game.rift.dungeons.find(d => d.armor === "奇迹"), { data: 120000, damageScale: 12 });
  const world = new World(configure(game), 8);
  const members = team(world);
  const f = members[1];
  const from = config.forms.get("Agumon");
  f.history.ancestors.push({ formId: from.id, name: from.name, frame: from.frames[0] });
  members[0].dpBonus = 1;
  world.addRift("奇迹");
  const deadline = world.state.riftExpiresAt;
  const result = world.challengeRift(members.map(f => f.id));
  assert.equal(result.won, false);
  assert.equal(result.mvp, undefined);
  assert.equal(f.formId, "Agumon");
  assert.equal(f.history.ancestors.length, 0);
  const next = resume(world);
  assert.deepEqual(next.state.entities.map(f => next.form(f).stage), [2, 3, 2, 3, 3, 2]);
  assert.ok(next.state.entities.every(f => f.data === 4800 && f.dpBonus === 0));
  assert.equal(next.state.rift, "奇迹");
  assert.equal(next.state.riftExpiresAt, deadline);
  assert.equal(next.state.armorStock, undefined);
  next.state.capacityFloor = 9;
  for (let i = 0; i < 3; i++) next.addDigimon("Agumon", 4800);
  assert.ok(next.challengeRift(next.riftCandidates().map(f => f.id)));
});

function miracleFight(size, armor = "奇迹", battleConfig = config) {
  const bossId = armor === "奇迹" ? "Magnamon" : "Rapidmon (Armor)";
  const match = new ArenaMatch(battleConfig, {
    seed: 47, miracle: armor === "奇迹",
    seats: [
      ...Array.from({ length: size }, () => ({ formId: "Agumon", team: "party", data: 6500, growthDp: 0, bot: false })),
      { formId: bossId, team: "boss", data: 24000, growthDp: 0, bot: true }
    ]
  });
  const party = match.fighters.slice(0, size);
  const boss = match.fighters.at(-1);
  for (const f of match.fighters) Object.assign(f, { recoverUntil: 9999, dodgeReady: 9999, cooldownUntil: 9999 });
  Object.assign(boss, { x: 480, y: 270, data: 5000 });
  party.forEach((f, i) => {
    const angle = i * Math.PI * 2 / size;
    Object.assign(f, { x: 480 + 100 * Math.cos(angle), y: 270 + 100 * Math.sin(angle), data: 1 });
  });
  return { match, party, boss };
}

test("奇迹试炼同帧全灭不觉醒，不限最后一击淘汰的人数", () => {
  for (const n of [2, 3, 6]) {
    const { match, party, boss } = miracleFight(n);
    match.combat.start(boss, party[0], boss.skills.find(s => s.type === "nova"));
    const end = boss.cast.end;
    while (match.tick < end && !match.winner) match.step();
    assert.equal(match.winner, boss);
    assert.ok(party.every(f => !f.data && f.eggTick === end));
    assert.equal(match.awakening, undefined);
  }
});

test("可达究极体列表保留直达和常规进化各自的资料门槛", () => {
  const thresholds = (source, target) => reachableUltimateOptions(config, config.forms.get(source))
    .filter(o => o.target.id === target).map(o => o.threshold);
  assert.deepEqual(thresholds("Impmon", "Beelzebumon"), [24200]);
  assert.deepEqual(thresholds("Baalmon", "Beelzebumon"), [35450]);
});

test("奇迹觉醒直接回满至角斗场上限的两倍，按实际回复量还原演出前的血条", () => {
  for (const [arenaCap, remaining, cap] of [[6500, 1, 13000], [6500, 1500, 13000], [6500, 6500, 13000], [8000, 1500, 16000]]) {
    const game = structuredClone(settings);
    game.arena.dataCap = arenaCap;
    const { match, party: [hero, other] } = miracleFight(2, "奇迹", configure(game));
    hero.data = remaining;
    other.data = 0;
    match.step();
    assert.equal(match.dataCap(hero), cap);
    assert.equal(hero.data, cap);
    assert.equal(hero.data - match.awakening.bonus, remaining);
  }
});

test("奇迹觉醒仅将幸存队员的伤害倍率变为两倍，按实际命中伤害计入 MVP", () => {
  function strike(control) {
    const { match, party: [hero, other], boss } = miracleFight(2);
    boss.damageScale = 3.1;
    assert.equal(hero.damageScale ?? 1, 1);
    other.data = 0;
    match.step();
    assert.equal(hero.damageScale, 2);
    assert.equal(other.damageScale ?? 1, 1);
    assert.equal(boss.damageScale, 3.1);
    // Same form, attack and random roll in both runs. Only remove the boost in the control.
    if (control) hero.damageScale = 1;
    const before = boss.data;
    match.combat.start(hero, boss, boss.skills.find(s => s.type === "nova"));
    const end = hero.cast.end;
    while (match.tick < end) match.step();
    const loss = before - boss.data;
    assert.ok(loss > 0 && boss.data > 0);
    assert.equal(hero.damageDealt, loss);
    return loss;
  }
  const base = strike(true);
  const boosted = strike(false);
  assert.ok(Math.abs(boosted - 2 * base) <= 1); // Each hit rounds to whole data points.
});

test("奇迹试炼全帧结算后仅剩一只，严格低于半血才触发，跃迁仅一次", () => {
  const { match, party, boss } = miracleFight(6);
  const hero = party[0];
  Object.assign(hero, { x: 210, data: 3001, damageDealt: 17 });
  const storm = boss.skills.find(s => s.solarStorm);
  boss.data = Math.round(boss.initialData / 2 / (1 - storm.solarStorm.costRatio));
  match.combat.start(boss, party[1], storm);
  assert.equal(boss.data, boss.initialData / 2);
  const end = boss.cast.end;
  while (match.tick < end) match.step();
  assert.equal(match.awakening, undefined);
  assert.ok(party.slice(1).every(f => f.eggTick === end));
  assert.equal(boss.data, boss.initialData / 2);
  boss.data--;
  const before = hero.form;
  match.step();
  const change = match.awakening;
  assert.equal(change.slot, hero.slot);
  assert.equal(change.from, before);
  assert.equal(change.to, hero.form);
  assert.ok(reachableUltimateOptions(config, before).some(o => o.target === hero.form));
  assert.equal(change.cap, settings.arena.dataCap * 2);
  assert.equal(hero.skills, config.arenaSkills.get(hero.formId));
  assert.ok(hero.dp > before.dp);
  assert.equal(change.bonus, change.cap - 3001);
  assert.equal(hero.data, change.cap);
  assert.equal(match.dataCap(hero), change.cap);
  assert.equal(match.dataCap(boss), 24000);
  assert.equal(hero.damageDealt, 17);
  hero.data = match.dataCap(hero) - 200;
  match.items.push({ kind: "meat", x: hero.x, y: hero.y, expiresAt: match.tick + 10 });
  match.step();
  assert.equal(hero.data, change.cap);
  for (let i = 0; i < 5; i++) match.step();
  assert.equal(match.awakening, change);
});

test("等离子射击从蓄力到命中都禁止觉醒，命中后重新判断存活和首领资料", () => {
  for (const fate of ["survive", "die", "heal"]) {
    const { match, party: [hero, other], boss } = miracleFight(2);
    hero.x = 720;
    hero.data = fate === "die" ? 1 : 6500;
    other.data = 0;
    if (fate === "heal") boss.data = 11999;
    match.combat.start(boss, hero, boss.skills.find(s => s.type === "chargedProjectile"));
    const release = boss.cast.release;
    while (match.tick < release) {
      match.step();
      assert.equal(match.awakening, undefined);
    }
    assert.equal(boss.cast, undefined);
    assert.ok(match.combat.shots.length);
    while (match.combat.shots.length && match.tick < release + 60) {
      assert.equal(match.awakening, undefined);
      match.step();
    }
    assert.equal(match.combat.shots.length, 0);
    assert.ok(hero.data - (match.awakening?.bonus ?? 0) < 6500);
    assert.equal(Boolean(match.awakening), fate === "survive");
    if (fate === "die") assert.equal(match.winner, boss);
    if (fate === "heal") assert.ok(boss.data >= 12000);
  }
});

test("金甲龙兽施法结束后，等最后一次延迟爆炸结算才跃迁", () => {
  const { match, party: [hero, other], boss } = miracleFight(2);
  hero.data = 6500;
  match.combat.start(boss, hero, {
    ...boss.skills.find(s => s.type === "nova"),
    delayedBlast: { seconds: .5, radius: 100, damageRatio: .25 }
  });
  const end = boss.cast.end;
  while (match.tick < end) match.step();
  assert.equal(boss.cast, undefined);
  assert.equal(other.data, 0);
  const afterFirstHit = hero.data;
  const detonation = match.combat.blasts[0].tick;
  while (match.tick < detonation) {
    assert.equal(match.awakening, undefined);
    match.step();
  }
  assert.ok(hero.data > 0 && hero.data - match.awakening.bonus < afterFirstHit);
  assert.equal(match.awakening.tick, detonation);
});

test("命运试炼无金蛋或跃迁，所有可报名形态都有独立究极体路线", () => {
  const { match, party } = miracleFight(2, "命运");
  party[0].burn = { source: 2, damage: 100, next: 1, end: 1 };
  match.step();
  assert.equal(party[0].data, 0);
  assert.equal(party[0].eggTick, undefined);
  assert.equal(party[1].damageScale ?? 1, 1);
  assert.equal(match.awakening, undefined);
  for (const f of config.forms.values()) {
    if (!/^(成长期|成熟期)/.test(f.stageName)) continue;
    const options = reachableUltimateOptions(config, f);
    assert.ok(options.length && options.every(({ target }) => target.stageName.startsWith("究极体") && !target.armor), f.id);
  }
});

test("奇迹演出等最后一只数码蛋成形、数据汇聚后才普通进化，战场坐标和时钟不变", () => {
  const { match, party: [hero, other], boss } = miracleFight(2);
  hero.data = 6400;
  match.combat.start(boss, other, boss.skills.find(s => s.type === "nova"));
  const end = boss.cast.end;
  while (match.tick < end) match.step();
  assert.equal(match.awakening.tick, other.eggTick);
  const { x, y } = hero;
  const start = config.settings.presentation.effects.deathSeconds;
  const duration = config.settings.evolution.durationSeconds;
  assert.equal(miraclePhase(match, start / 2).gather, 0);
  const gathering = miraclePhase(match, start + 1);
  assert.ok(gathering.gather > 0 && gathering.gather < 1);
  assert.equal(gathering.evolve, 0);
  const charging = miraclePhase(match, start + 2.2 + duration / 2);
  assert.equal(charging.gather, 1);
  assert.ok(Math.abs(charging.evolve - .5) < 1e-6);
  assert.equal(charging.reveal, 0);
  const complete = miraclePhase(match, start + 2.2 + duration + 1);
  assert.equal(complete.reveal, 1);
  assert.deepEqual([match.tick, hero.x, hero.y], [end, x, y]);
});

test("奇迹觉醒可复现，结算时沿用原始养成个体及履历", () => {
  const world = new World(fixedBattle, 100);
  const members = team(world);
  for (const f of members) f.data = 4200;
  const before = structuredClone(members);
  world.addRift("奇迹");
  world.state.seed = 5;
  const result = world.challengeRift(members.map(f => f.id));
  assert.equal(result.awakening.cap, 13000);
  const replay = new ArenaMatch(world.config, result.battle);
  while (!replay.winner) replay.step();
  assert.deepEqual(replay.awakening, result.awakening);
  assert.equal(replay.winner.team === "party", result.won);
  assert.equal(result.won, true);
  assert.deepEqual(resume(world).state.entities, before.map(f => ({ ...f, data: f.data + 5000 })));
});
