import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { createConfig } from "../dist-toy/js/config.js";
import { World } from "../dist-toy/js/world.js";
import { decodeSave } from "../dist-toy/js/save.js";
import { CLOUD_BYTES, compressSave, ToyCloud } from "../dist-toy/js/platform/toy/cloud.js";

const zip = unzipSync(readFileSync(new URL("../digidrop-toy.zip", import.meta.url)));
const read = name => JSON.parse(new TextDecoder().decode(zip[Object.keys(zip).find(path =>
  path.startsWith("data/" + name + ".") && path.endsWith(".json"))]));
const settings = read("game");
settings.gm.enabled = true; // Only the in-memory fixture generator needs direct spawns.
const config = createConfig(settings, read("catalog"));
const { forms, eggs, jogressEvolutions } = config;
const results = [];

async function measure(sample, state) {
  const data = JSON.stringify(state);
  const validate = value => decodeSave(value, config);
  validate(data);
  const bytes = (await compressSave(data)).length;
  const items = {};
  const sdk = {
    async getCloudStorage() { return { ...items }; },
    async setCloudStorage(update) {
      for (const part of Object.values(update)) assert.ok(Buffer.byteLength(part) <= 1024);
      Object.assign(items, update);
      assert.ok(Object.keys(items).length <= 128);
    }
  };
  const hooks = { validate, status() {}, choose: assert.fail, lock: assert.fail };
  function device(store = new Map()) {
    return ToyCloud.open(sdk, {
      getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value)
    }, hooks);
  }
  const initial = JSON.stringify(new World(config, 8).state);
  await (await device()).save(initial, "manual");
  const before = { ...items };
  const local = new Map();
  const session = await device(local);
  await session.save(data, "manual");
  const fits = bytes <= CLOUD_BYTES;
  if (!fits) assert.deepEqual(items, before);
  assert.equal((await device(local)).data, data);
  assert.equal((await device()).data, fits ? data : initial);
  results.push({ sample, count: state.showcase.length, raw: Buffer.byteLength(data), gzip: bytes,
    percent: +(bytes * 100 / CLOUD_BYTES).toFixed(2), result: fits ? "roundtrip" : "local only" });
  return fits;
}

const farm = new World(config, 475849);
await measure("new", farm.state);
for (let i = 0; i < farm.ticks(1800); i++) {
  if (i % farm.ticks(120) === 0) {
    for (const e of [...farm.state.entities]) if (farm.canRetire(e)) farm.retire(e.id);
    farm.placeMeat({ x: 480, y: 260 });
    while (farm.drop({ x: 70 + farm.state.entities.length * 65, y: 260 })) {}
  }
  farm.step();
}
await measure("30 min", farm.state);

// Build valid histories along the actual graph. These are synthetic late-game stress cases.
const portrait = id => ({ formId: id, name: forms.get(id).name, frame: forms.get(id).frames[0] });
const routes = new Map(eggs.map(([id]) => [id, { complete: true, ancestors: [] }]));
for (const [id, history] of routes) {
  for (const to of forms.get(id).evolutions) {
    if (!routes.has(to)) routes.set(to, { complete: true, ancestors: [...history.ancestors, portrait(id)] });
  }
}
const eligible = id => forms.get(id).stage >= settings.showcase.minimumStage;
const ordinary = [...routes].filter(([id]) => eligible(id));
const mergers = [];
for (const { materials: [a, b], target } of jogressEvolutions) {
  const left = routes.get(a.formId), right = routes.get(b.formId);
  if (!left || !right || !eligible(target)) continue;
  mergers.push([target, { complete: true, ancestors: [...left.ancestors, portrait(a.formId)],
    jogress: [{ sourceIndex: left.ancestors.length, partner: portrait(b.formId), history: right }] }]);
}
assert.ok(ordinary.length && mergers.length);
const late = new World(config, 235);
late.state.discovered = [...forms.keys()];
late.state.experience = 100000;
await measure("all forms", late.state);
const full = new World(config, 0, late.state);
for (let i = 0; i < full.capacity; i++) {
  const [id, history] = ordinary[i % ordinary.length];
  full.addDigimon(id, 30000 + i).history = history;
}
await measure("full field", full.state);

for (const [name, frequency] of [["ordinary", 0], ["mixed", 0.2], ["jogress", 1]]) {
  const world = new World(config, 0, late.state);
  let seed = 20261222;
  const random = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
  for (let i = 1; i <= 3500; i++) {
    const pool = random(100) < frequency * 100 ? mergers : ordinary;
    const [id, history] = pool[random(pool.length)];
    const e = world.addDigimon(id, 1 + random(99999));
    e.history = history;
    e.dpBonus = random(50000);
    assert.ok(world.retire(e.id));
    if (i % 250 === 0 || i === 100 || i === 673) {
      const snapshot = structuredClone(world.state);
      // Reserve space for the same full field in each late-game measurement.
      snapshot.entities = full.state.entities.map(e => ({ ...e, id: snapshot.nextId++ }));
      snapshot.energy = 0;
      if (!await measure(name, snapshot)) break;
    }
  }
}
assert.ok(results.some(row => row.result === "local only"));
console.table(results);
console.log("gzip limit:", CLOUD_BYTES, "bytes. Verified cloud reload or unchanged previous cloud save at every checkpoint.");
