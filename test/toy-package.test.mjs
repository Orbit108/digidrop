import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { unzipSync } from "fflate";

const read = path => readFileSync(new URL("../" + path, import.meta.url));
const zip = unzipSync(read("digidrop-toy.zip"));
const content = key => new TextDecoder().decode(zip[key]);

test("Toy 发行包使用独立入口，关闭小窗和 GM，保留全部形态与音效", () => {
  const html = content("index.html");
  assert.match(html, /src="\.\/js\/platform\/toy\/index.js"/);
  assert.doesNotMatch(html, /id="(field-window|gm-console)"/);
  assert.ok(zip["index.html"].length < 1000000);
  assert.ok(!zip["js/field-window.js"] && !zip["js/gm-console.js"] && !zip["js/platform/web.js"]);
  const game = JSON.parse(content("data/game.json"));
  assert.equal(game.gm.enabled, false);
  assert.equal(game.sound.evolution.clip, "audio/digirip-evolution.wav");
  assert.ok(zip[game.sound.evolution.clip]);
  assert.equal(content("data/catalog.json"), read("public/data/catalog.json").toString());
  assert.match(content("data/about.json"), /云存档/);
  assert.doesNotMatch(content("data/about.json"), /联系qq|不会把这些存档上传/i);
  for (const src of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) assert.ok(zip[src[1]], src[1]);
  for (const name of Object.keys(zip).filter(name => name.endsWith(".js"))) {
    for (const spec of content(name).matchAll(/from "([^"]+)"/g)) {
      assert.ok(zip[posix.join(posix.dirname(name), spec[1])], name + " → " + spec[1]);
    }
  }
});

test("构建 Toy 不覆盖网页版的配置、入口和本地存档说明", () => {
  const html = read("dist/index.html").toString();
  assert.match(html, /js\/platform\/web.js/);
  assert.match(html, /id="field-window"/);
  assert.match(html, /id="gm-console"/);
  for (const name of ["index.html", "data/game.json", "data/about.json"]) {
    assert.deepEqual(read("dist/" + name), read("public/" + name));
  }
});
