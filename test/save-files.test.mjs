import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createConfig } from "../.build/js/config.js";
import { localSession } from "../.build/js/platform/session.js";
import { decodeSave, SAVE_KEY } from "../.build/js/save.js";
import { saveFile } from "../.build/js/save-files.js";
import { World } from "../.build/js/world.js";

const read = async name => JSON.parse(await readFile(new URL(`../public/data/${name}.json`, import.meta.url), "utf8"));
const config = createConfig(await read("game"), await read("catalog"));

test("下载文件保存点击时的牧场快照，可按原存档格式恢复", async () => {
  const world = new World(config, 1234);
  world.drop({ x: 300, y: 250 });
  world.state.experience = 435;
  const before = JSON.stringify(world.state);
  const file = saveFile(world.state);
  world.step();
  assert.match(file.name, /^Digidrop-.*\.json$/);
  assert.equal(file.type, "application/json");
  assert.deepEqual(decodeSave(await file.text(), config), JSON.parse(before));
});

test("导入写入失败仍可继续保存，成功后旧页面离开不会覆盖导入的进度", async t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  });
  const data = new Map();
  let full = false;
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      if (full) throw new DOMException("full", "QuotaExceededError");
      data.set(key, value);
    }
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  const session = localSession(SAVE_KEY, config, {}, assert.fail);
  const world = new World(config, 12);
  session.write(world.state, "auto");
  const incoming = await saveFile(new World(config, 34).state).text();
  full = true;
  assert.throws(() => session.replace(incoming), { name: "QuotaExceededError" });
  assert.equal(data.get(SAVE_KEY), JSON.stringify(world.state));
  full = false;
  world.step();
  session.write(world.state, "auto");
  assert.equal(data.get(SAVE_KEY), JSON.stringify(world.state));
  assert.equal(session.replace(incoming), undefined);
  session.write(world.state, "leave");
  assert.equal(localSession(SAVE_KEY, config, {}, assert.fail).snapshot.seed, 34);
});
