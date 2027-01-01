import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { CLOUD_BYTES, compressSave, explainError, InvalidCloud, ToyCloud } from "../.build/js/platform/toy/cloud.js";
import { isToyPreview } from "../.build/js/platform/toy/manager.js";

test("预览只匹配 SDK 规定的路径段", () => {
  for (const path of ["/toy/preview", "/toy/preview/", "/toy/preview/a/index.html"]) assert.ok(isToyPreview(path));
  for (const path of ["/toy/preview-test/", "/toy/digidrop/", "/foo/toy/preview", "/"]) assert.ok(!isToyPreview(path));
});

test("存档提示区分登录、限流、网络与平台限制", () => {
  assert.match(explainError({ code: -101 }), /登录/);
  assert.match(explainError({ type: "not_logged_in" }), /登录/);
  assert.match(explainError({ code: 307044 }), /频繁/);
  assert.match(explainError({ type: "network_error" }), /网络/);
  assert.match(explainError({ type: "unsupported" }), /不支持/);
});

function mockSDK() {
  const items = {};
  return {
    items,
    calls: 0,
    async getCloudStorage(keys = Object.keys(items)) {
      return Object.fromEntries(keys.filter(key => key in items).map(key => [key, items[key]]));
    },
    async setCloudStorage(update) {
      this.calls++;
      for (const value of Object.values(update)) assert.ok(Buffer.byteLength(value) <= 1024);
      Object.assign(items, update);
      assert.ok(Object.keys(items).length <= 128);
    }
  };
}

function cache() {
  const map = new Map();
  return { getItem: key => map.get(key) ?? null, setItem: (k, v) => map.set(k, v) };
}

const hooks = {
  validate: data => JSON.parse(data),
  choose: () => assert.fail("意外的存档冲突"),
  status() {},
  lock: () => assert.fail("意外锁定")
};
const open = (sdk, storage = cache(), overrides = {}) => ToyCloud.open(sdk, storage, { ...hooks, ...overrides });

test("文件导入保留账号版本检查，重载后同步新进度", async () => {
  const sdk = mockSDK(), storage = cache();
  const session = await open(sdk, storage);
  await session.save("[1]", "manual");
  assert.match(await session.checkImport(JSON.stringify(randomBytes(60000).toString("base64"))), /超出云存档容量/);
  assert.equal(await session.checkImport("[2]"), undefined);
  assert.equal(session.replace("[2]"), undefined);
  await session.save("[1]", "leave");
  assert.equal((await open(sdk)).data, "[1]");
  const next = await open(sdk, storage);
  assert.equal(next.data, "[2]");
  await next.save("[2]", "auto");
  assert.equal((await open(sdk)).data, "[2]");
});

test("正在同步、存储失败或会话已锁定时，导入不会改写原进度", async () => {
  const sdk = mockSDK(), storage = cache();
  const session = await open(sdk, storage);
  const upload = session.save("[1]", "manual");
  assert.match(session.replace("[2]"), /云同步中/);
  await upload;
  storage.setItem = () => { throw new Error("full"); };
  assert.throws(() => session.replace("[2]"), /full/);
  assert.equal(session.data, "[1]");
  session.stop();
  assert.match(session.replace("[2]"), /暂停/);
  assert.equal(JSON.parse(storage.getItem(session.key)).data, "[1]");
});

test("旧云档无时间戳仍可读取，新格式保留变更过的画像及嵌套联展历史", async () => {
  const sdk = mockSDK();
  await open(sdk);
  const oldHead = JSON.parse(sdk.items.dd_meta);
  const old = JSON.stringify({ showcase: Array(4000).fill({ history: { ancestors: [] } }) });
  const legacy = gzipSync(old).toString("base64");
  assert.ok(legacy.length <= 1024);
  sdk.items.dd_meta = JSON.stringify({ ...oldHead, count: 1 });
  sdk.items.dd_0_0 = legacy;
  const session = await open(sdk);
  assert.equal(session.data, old);
  assert.equal(session.lastSync, undefined);
  const a = { formId: "a", name: "旧名称", frame: "old.png" };
  const b = { ...a, name: "新名称", frame: "new.png" };
  const history = { ancestors: [a], jogress: [{ partner: b, history: { ancestors: [a, b] } }] };
  const data = JSON.stringify({ showcase: Array(500).fill({ history }) });
  assert.ok((await compressSave(data)).length < CLOUD_BYTES);
  await session.save(data, "manual");
  const loaded = await open(sdk);
  assert.equal(loaded.data, data);
  assert.ok(loaded.lastSync > 0);
  assert.equal(loaded.lastSync, session.lastSync);
});

test("写入被限流后显示原因，不把失败时间记作上次云同步", async () => {
  const sdk = mockSDK();
  await (await open(sdk)).save("[1]", "manual");
  let detail;
  const session = await open(sdk, cache(), { status: (_, value) => { detail = value; } });
  const last = session.lastSync;
  sdk.setCloudStorage = async () => { throw { code: 307044 }; };
  await session.save("[2]", "manual");
  assert.match(detail, /频繁/);
  assert.equal(session.lastSync, last);
  assert.equal((await open(sdk)).data, "[1]");
});

test("Toy 首次进入、分片压缩、跨设备读档和小存档覆盖大存档", async () => {
  const sdk = mockSDK();
  const first = await open(sdk);
  const data = JSON.stringify({ title: "牧场", history: randomBytes(5000).toString("base64") });
  await first.save(data, "auto");
  assert.equal(sdk.calls, 1);
  await first.save(data, "manual");
  assert.ok(Object.keys(sdk.items).length > 3);
  const second = await open(sdk);
  assert.equal(second.data, data);
  await second.save("[1]", "leave");
  assert.equal((await open(sdk)).data, "[1]");
});

test("云端缺片、元数据损坏或丢失都不初始化新档", async () => {
  const sdk = mockSDK();
  await (await open(sdk)).save("[]", "manual");
  delete sdk.items.dd_1_0;
  await assert.rejects(open(sdk), InvalidCloud);
  sdk.items.dd_meta = "bad";
  await assert.rejects(open(sdk), InvalidCloud);
  delete sdk.items.dd_meta;
  sdk.items.dd_0_0 = "orphan";
  await assert.rejects(open(sdk), InvalidCloud);
  assert.equal(sdk.calls, 2);
});

test("断网后保留本地脏数据，重开可继续，限流期间不反复请求", async () => {
  const sdk = mockSDK(), storage = cache();
  const session = await open(sdk, storage);
  let attempts = 0;
  const write = sdk.setCloudStorage;
  sdk.setCloudStorage = async () => { attempts++; throw new Error("307044"); };
  await session.save("[1]", "manual");
  await session.save("[2]", "manual");
  assert.equal(attempts, 1);
  sdk.setCloudStorage = write;
  const recovered = await open(sdk, storage);
  assert.equal(recovered.data, "[2]");
  await recovered.save("[2]", "auto");
  assert.equal((await open(sdk)).data, "[2]");
});

test("账号切换不沿用前一账号本地缓存，旧会话停止上传", async () => {
  const sdk = mockSDK(), storage = cache();
  let locked = false;
  const old = await open(sdk, storage, { lock: () => { locked = true; } });
  const other = mockSDK();
  const fresh = await open(other, storage);
  assert.notEqual(fresh.key, old.key);
  Object.assign(sdk.items, other.items);
  await old.save("[9]", "manual");
  assert.equal(locked, true);
  assert.equal(sdk.calls, 1);
  assert.equal((await open(sdk, storage)).data, undefined);
});

for (const choice of ["remote", "local"]) {
  test("另一台设备抢先保存后暂停上传，重进选择 " + choice, async () => {
    const sdk = mockSDK(), storage = cache();
    let locked = false;
    const first = await open(sdk, storage, { lock: () => { locked = true; } });
    await (await open(sdk)).save("[1]", "manual");
    await first.save("[2]", "manual");
    assert.equal(locked, true);
    assert.equal((await open(sdk)).data, "[1]");
    const picked = await open(sdk, storage, { choose: async (local, remote) => {
      assert.deepEqual([local, remote], ["[2]", "[1]"]);
      return choice;
    } });
    assert.equal(picked.data, choice === "local" ? "[2]" : "[1]");
    await picked.save(picked.data, "manual");
    assert.equal((await open(sdk)).data, picked.data);
  });
}

test("超容量时保留本地完整档案，云端不截断", async () => {
  const sdk = mockSDK(), storage = cache();
  let status;
  const session = await open(sdk, storage, { status: value => { status = value; } });
  const data = JSON.stringify(randomBytes(60000).toString("base64"));
  await session.save(data, "manual");
  assert.match(status, /超出云容量/);
  assert.equal(sdk.calls, 1);
  assert.equal((await open(sdk, storage)).data, data);
});

test("云端写入期间的新进度仍留在本地等待同步", async () => {
  const sdk = mockSDK(), storage = cache();
  const session = await open(sdk, storage);
  const write = sdk.setCloudStorage;
  sdk.setCloudStorage = async function(update) {
    await session.save("[2]", "auto");
    return write.call(this, update);
  };
  await session.save("[1]", "manual");
  assert.equal((await open(sdk)).data, "[1]");
  assert.equal((await open(sdk, storage)).data, "[2]");
});
