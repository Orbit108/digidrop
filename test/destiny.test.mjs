import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { canExchange, dealDestiny, decide, initialDestiny, paths, pools, restoreDestiny, verdicts } from "../.build/js/destiny.js";
import { createConfig } from "../.build/js/config.js";
import { decodeSave } from "../.build/js/save.js";
import { World } from "../.build/js/world.js";

const read = name => JSON.parse(readFileSync(new URL("../public/data/" + name + ".json", import.meta.url)));
const config = createConfig(read("game"), read("catalog"));
const setup = (...deck) => initialDestiny([1,2], [5000,5000], deck);
const hp = run => run.players.map(p => p.hp);
const resume = world => new World(config, 0, decodeSave(JSON.stringify(world.state), config));
function create(data = [4200,4200]) {
  const world = new World(config, 99);
  const party = ["Agumon","Gabumon","Greymon"].map((id,i) => world.addDigimon(id,data[i] ?? 4100));
  world.addRift("命运");
  world.state.seed = 12;
  return { world, party, ids: [party[0].id,party[1].id] };
}
function solution(run, result) {
  if (run.result) return run.result === result ? run.choices : undefined;
  for (const swap of [false,true]) {
    const next = decide(run,swap);
    const choices = next && solution(next,result);
    if (choices) return choices;
  }
}

test("两只队员按选中顺序出场，拒绝旧战斗入口和重复提交，资料按角斗场转换", () => {
  const {world,ids,party} = create([9000,2100]);
  assert.equal(world.challengeRift(ids),undefined);
  assert.equal(world.chooseDestiny(undefined,false),undefined);
  assert.equal(world.startDestiny(ids.slice(0,1)),undefined);
  assert.equal(world.startDestiny([ids[0],ids[0]]),undefined);
  assert.equal(world.startDestiny(party.map(f => f.id)),undefined);
  const start = world.startDestiny([...ids].reverse());
  assert.deepEqual(start.initial,[3000,6500]);
  assert.equal(world.startDestiny(ids),undefined);
  assert.equal(world.recycle(ids[0]),false);
  assert.equal(world.canRetire(party[0]),false);
  assert.ok(world.chooseDestiny(start,false));
  assert.equal(world.chooseDestiny(start,true),undefined);
  assert.equal(world.state.destiny.choices.length,1);
  for(let i=0;i<90;i++) world.step();
  assert.equal(party[0].data,9000);
  assert.equal(party[1].data,2100);
  assert.ok(party[2].data>4100);
  assert.deepEqual(resume(world).state.destiny,world.state.destiny);
});

for (const result of ["won","lost"]) test("命运试炼逐轮重载、预览与实际结果一致，奖惩只结算一次 "+result, () => {
  let {world,ids} = create();
  const deadline = world.state.riftExpiresAt;
  const run = world.startDestiny(ids);
  const choices = solution(run,result);
  assert.ok(choices);
  let last;
  for (const swap of choices) {
    const state = world.state.destiny;
    const before = structuredClone(state);
    const preview = decide(state,swap);
    assert.deepEqual(state,before);
    last = world.chooseDestiny(state,swap);
    assert.deepEqual(last,preview);
    assert.equal(world.chooseDestiny(state,swap),undefined);
    world=resume(world);
    if (!last.result) assert.deepEqual(world.state.destiny,last);
  }
  assert.equal(last.result,result);
  assert.equal(world.state.destiny,undefined);
  assert.equal(world.state.rift,result==="won" ? undefined : "命运");
  assert.equal(world.state.riftExpiresAt,result==="won" ? undefined : deadline);
  assert.equal(world.startDestiny(ids),undefined);
  const [a,b,c] = world.state.entities;
  assert.equal(c.data,4100);
  assert.equal(c.formId,"Greymon");
  if(result==="won") {
    assert.equal(last.choices.length,7);
    assert.deepEqual(world.state.armorStock,{命运:1});
    assert.deepEqual([a.data,b.data],[9200,9200]);
    assert.deepEqual([a.formId,b.formId],["Agumon","Gabumon"]);
  } else {
    assert.equal(world.state.armorStock,undefined);
    assert.deepEqual([a.data,b.data],[4200,4200]);
    assert.deepEqual([world.form(a).stage,world.form(b).stage],[2,2]);
    const other = world.addDigimon("Agumon",4200);
    assert.ok(world.startDestiny([c.id,other.id]));
  }
});

for (const end of ["放弃","到期"]) test(`命运试炼中途${end}解除队员锁定，不退化，旧选择失效`, t => {
  const now = t.mock.method(Date, "now", () => 1000);
  const { world, party, ids } = create();
  const run = world.startDestiny(ids);
  assert.ok(world.onTrial(party[0]));
  if (end === "放弃") assert.ok(world.abandonRift());
  else {
    now.mock.mockImplementation(() => 3601000);
    assert.equal(world.chooseDestiny(run,false),undefined);
    assert.equal(resume(world).state.destiny,undefined);
    assert.ok(world.expireRift());
  }
  assert.equal(world.chooseDestiny(run,false),undefined);
  assert.ok(party.every(f => !world.onTrial(f)));
  assert.deepEqual(party.map(f => f.formId),["Agumon","Gabumon","Greymon"]);
  assert.equal(world.state.riftExpiresAt,undefined);
  assert.equal(resume(world).state.rift,undefined);
  assert.equal(world.state.armorStock,undefined);
});

test("验证保存的牌序和队员，按选择恢复真实状态", () => {
  const {world,ids}=create();
  const run=world.startDestiny(ids);
  run.left=100;
  run.players[0].hp=1;
  assert.equal(resume(world).state.destiny.left,3);
  assert.equal(resume(world).state.destiny.players[0].hp,4200);
  const damaged = structuredClone(run);
  damaged.deck[0]=["未知","未知"];
  assert.equal(restoreDestiny(damaged),undefined);
  run.ids[0]=999;
  assert.throws(()=>resume(world),/命运试炼/);
});

test("命运交换只换卡，预览不消耗次数，机会用完和共同裁决无法交换", () => {
  const r=setup(["修复","崩坏"],["守护","忍耐"],["冲击","恩赐"],["冲击","再生"]);
  r.players[0].shield=1500;
  const a=decide(r,true);
  assert.equal(r.left,3);
  assert.equal(a.left,2);
  assert.deepEqual(hp(a),[4500,5000]);
  const b=decide(decide(a,true),true);
  assert.equal(b.left,0);
  assert.equal(decide(b,true),undefined);
  assert.equal(canExchange(setup(verdicts.命运天平)),false);
  assert.equal(canExchange(setup(verdicts.同生共死)),false);
});

test("同轮结算后仅一次分出一半救援，伤害溢出、双方倒下、救援仍不足时判负", () => {
  const r=setup(["修复","崩坏"],["冲击","崩坏"]);
  r.left=1;
  r.players[0].hp=3000;
  r.players[1].hp=1000;
  const next=decide(r,false);
  assert.deepEqual(hp(next),[2000,1000]);
  assert.equal(next.rescued,true);
  assert.equal(next.left,2);
  assert.equal(decide(next,false).result,"lost");
  for(const n of [100,1500]){
    const s=setup(["冲击","崩坏"]);
    s.players.forEach(f=>f.hp=n);
    const end=decide(s,false);
    assert.equal(end.result,"lost");
    assert.equal(end.rescued,false);
  }
});

test("持续状态从下轮计时，倒计时与中毒同时结算，净化与逆转先于伤害", () => {
  const start=setup(["倒计时","中毒"],["修复","修复"],["冲击","冲击"]);
  const r=decide(start,false);
  assert.deepEqual(hp(r),[5000,5000]);
  const n=decide(r,false);
  assert.deepEqual(hp(n),[5000,4500]);
  assert.deepEqual(hp(decide(n,false)),[1000,3000]);
  const clean=decide({...n,deck:[...n.deck.slice(0,2),["逆转","净化"]]},false);
  assert.deepEqual(hp(clean),[5000,5000]);
  assert.equal(clean.players[1].poison,0);
  assert.equal(clean.players[0].bomb,0);
});

test("替身、共享、虚弱、护盾、不屈与回溯组合", () => {
  const r=setup(["替身","天罚"],["时间回溯","修复"]);
  Object.assign(r.players[0],{guard:true});
  const first=decide(r,false);
  assert.deepEqual(hp(first),[5000,5000]);
  assert.equal(first.players[0].guard,false);
  assert.equal(decide(first,false).players[0].guard,true);
  const s=setup(["崩坏","修复"]);
  Object.assign(s.players[0],{share:2,weak:true,shield:1500});
  assert.deepEqual(hp(decide(s,false)),[4500,4000]);
  Object.assign(s.players[0],{share:0,shield:0,hp:1000,endure:true});
  assert.deepEqual(hp(decide(s,false)),[1,5000]);
});

test("六种裁决的数值及最后奉献先于伤害", () => {
  const cases = [[1500,3500],[4500,4500],[2500,1000],[5000,2500],[1,2000],[2000,2000]];
  Object.values(verdicts).forEach((pair,i)=>assert.deepEqual(hp(decide(setup(pair),false)),cases[i]));
  const r=setup(verdicts.最后的奉献);
  r.players[1].hp=2000;
  assert.deepEqual(hp(decide(r,false)),[2500,500]);
});

test("不同资料组合均能抽到无需共鸣的通关路线，牌序可复现且覆盖所有事件", () => {
  const seen=new Set(), finals=new Set();
  for(const initial of [[3000,3000],[3000,6500],[4200,4200],[6500,3000],[6500,6500]]){
    for(let seed=1;seed<=50;seed++){
      const run=dealDestiny([1,2],initial,seed);
      assert.ok(paths(run).clean>0);
      assert.deepEqual(run.deck,dealDestiny([1,2],initial,seed).deck);
      run.deck.slice(0,6).flat().forEach(c=>seen.add(c));
      finals.add([...run.deck[6]].sort().join("/"));
    }
  }
  assert.equal(finals.size,6);
  assert.deepEqual(seen,new Set(pools.flat(2)));
});
