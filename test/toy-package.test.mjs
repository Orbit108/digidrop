import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { fingerprint } from "../scripts/fingerprint.mjs";
import { armors } from "../.build/js/armor.js";
import { armorAtlasPath, armorCellSize } from "../.build/js/armor-effects.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url));
const zip = unzipSync(read("digidrop-toy.zip"));
const content = key => new TextDecoder().decode(zip[key]);
const hashName = (path, bytes) => path.replace(/(\.[^./]+)$/, "." + createHash("sha256").update(bytes).digest("hex").slice(0, 12) + "$1");
const paths = new Map(Object.keys(zip).map(path => [path.replace(/\.[a-f0-9]{12}\./, "."), path]));

test("两个发布目录只保留当前版本，Toy 预览与 ZIP 文件清单一致", () => {
  for (const dir of ["dist", "dist-toy"]) {
    const root = fileURLToPath(new URL("../" + dir + "/", import.meta.url));
    const names = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
    const logical = new Set();
    for (const path of names) {
      if (path !== "index.html") assert.match(path, /\.[a-f0-9]{12}\.\w+$/);
      const original = path.replace(/\.[a-f0-9]{12}\./, ".");
      assert.ok(!logical.has(original), "重复的资源 " + path);
      logical.add(original);
      if (dir === "dist-toy") assert.ok(zip[path], path);
    }
    if (dir === "dist-toy") assert.equal(names.length, Object.keys(zip).length);
  }
});

test("网页和 Toy 使用相同的双行装甲与徽章像素图集", () => {
  const atlas = read("public/" + armorAtlasPath);
  assert.equal(atlas.readUInt32BE(16), armorCellSize * armors.length);
  assert.equal(atlas.readUInt32BE(20), armorCellSize * 2);
  const name = hashName(armorAtlasPath, atlas);
  assert.deepEqual(read("dist/" + name), atlas);
  assert.deepEqual(Buffer.from(zip[name]), atlas);
});
const version = /id="build-version"[^>]*>v\d+\.\d+\.\d+\+[0-9a-f]{8}</;

test("Toy 发行包使用独立入口，关闭小窗和 GM，保留全部形态与音效", () => {
  const html = content("index.html");
  assert.match(html, /src="\.\/js\/platform\/toy\/index\.[a-f0-9]{12}\.js"/);
  assert.match(html, version);
  assert.doesNotMatch(html, /id="(field-window|gm-console)"/);
  assert.ok(zip["index.html"].length < 1000000);
  assert.ok(!paths.has("js/field-window.js") && !paths.has("js/gm-console.js") && !paths.has("js/platform/web.js"));
  const game = JSON.parse(content(paths.get("data/game.json")));
  assert.equal(game.gm.enabled, false);
  assert.equal(game.sound.evolution.clip, "audio/digirip-evolution.wav");
  assert.ok(paths.has(game.sound.evolution.clip));
  const armorClip = game.sound.armorEvolution.clip;
  assert.deepEqual(Buffer.from(zip[paths.get(armorClip)]), read("public/" + armorClip));
  assert.equal(content(paths.get("data/catalog.json")), read("public/data/catalog.json").toString());
  assert.match(content(paths.get("data/about.json")), /云存档/);
  assert.doesNotMatch(content(paths.get("data/about.json")), /联系qq|不会把这些存档上传/i);
  for (const src of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) assert.ok(zip[src[1]], src[1]);
  for (const name of Object.keys(zip).filter(name => name.endsWith(".js"))) {
    for (const spec of content(name).matchAll(/from "([^"]+)"/g)) {
      assert.ok(zip[posix.join(posix.dirname(name), spec[1])], name + " → " + spec[1]);
    }
  }
});

test("构建 Toy 不覆盖网页版的配置、入口和本地存档说明", () => {
  const html = read("dist/index.html").toString();
  assert.match(html, /js\/platform\/web\.[a-f0-9]{12}\.js/);
  assert.match(html, version);
  assert.match(html, /id="field-window"/);
  assert.match(html, /id="gm-console"/);
  for (const name of ["data/game.json", "data/about.json"]) {
    const data = read("public/" + name);
    assert.deepEqual(read("dist/" + hashName(name, data)), data);
  }
});

test("Toy 所有资源按最终内容命名，旧存档帧路径和动态加载都能解析", async () => {
  assert.equal(paths.size, Object.keys(zip).length);
  const { assetPath } = await import(new URL("../dist-toy/" + paths.get("js/assets.js"), import.meta.url));
  for (const [logical, actual] of paths) {
    if (logical === "index.html") continue;
    assert.equal(hashName(logical, zip[actual]), actual);
    if (!logical.endsWith(".js")) assert.equal(assetPath(logical), actual);
  }
  for (const form of JSON.parse(content(paths.get("data/catalog.json"))).species) {
    for (const path of form.frames) assert.ok(zip[assetPath(path)], path);
  }
  assert.ok(content(paths.get("arena.css")).includes(paths.get("items/arena-bot.svg")));
});

test("内容不变时版本稳定，依赖或图鉴变更时更新入口路径和版本", () => {
  const fixture = (leaf, catalog) => fingerprint({
    "index.html": Buffer.from('<script type="module" src="./js/main.js"></script>__BUILD_VERSION__'),
    "js/main.js": Buffer.from('import "./assets.js"; import "./leaf.js";'),
    "js/assets.js": Buffer.from("const paths = {};"),
    "js/leaf.js": Buffer.from(leaf),
    "data/catalog.json": Buffer.from(catalog)
  }, "1.0.0");
  const initial = fixture("1", "[]");
  assert.deepEqual(fixture("1", "[]"), initial);
  for (const next of [fixture("2", "[]"), fixture("1", "[1]")]) {
    const entry = result => Object.keys(result.files).find(path => path.startsWith("js/main."));
    assert.notEqual(entry(initial), entry(next));
    assert.notEqual(initial.build, next.build);
  }
});
