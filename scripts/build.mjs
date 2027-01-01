import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { fingerprint } from "./fingerprint.mjs";
import { prepareToy } from "./build-toy.mjs";
import { publishRelease } from "./publish.mjs";

const toy = process.argv.includes("--toy");
const compiled = new URL("../.build/", import.meta.url);
const { createConfig } = await import(new URL("js/config.js", compiled));
const { withArenaSkills } = await import(new URL("js/arena-skills.js", compiled));

const publicDir = new URL("../public/", import.meta.url);
const json = async (path) => JSON.parse(await readFile(new URL(path, publicDir), "utf8"));
const [settings, catalog, profiles] = await Promise.all([
  json("data/game.json"), json("data/catalog.json"), json("data/digimon-profiles.json")
]);
if (toy) {
  settings.gm.enabled = false;
  settings.sound.evolution.clip = "audio/digirip-evolution.wav";
}
const { forms } = withArenaSkills(createConfig(settings, catalog),
  await json("data/arenaSkillTypes.json"), await json("data/arenaSkillEffects.json"));
for (const id of forms.keys()) {
  const profile = profiles[id];
  const hasText = value => typeof value === "string" && value.trim().length > 0;
  if (!profile || ![profile.level, profile.type, profile.attribute, profile.summary].every(hasText)
    || !Array.isArray(profile.moves) || !profile.moves.every(hasText)
    || !(profile.source === null || /^https:\/\/digimon\.net\/reference_zh-CHT\/detail\.php\?directory_name=[\w:-]+$/.test(profile.source))) {
    throw new Error(`数码兽简介缺失或无效：${id}`);
  }
}
const frames = new Set([...forms.values()].flatMap(form => form.frames));
frames.add(settings.food.sprite);
frames.add(settings.sound.music.clip);
frames.add(settings.sound.evolution.clip);
frames.add(settings.sound.armorEvolution.clip);
frames.add(settings.sound.jogressMusic.clip);
// Only include assets from the current source tree, never earlier build output.
const input = Object.create(null);
const names = (await readdir(publicDir, { recursive: true })).map(name => name.replaceAll("\\", "/"));
await Promise.all(names.map(async path => {
  if (path !== "index.html" && !/\.(css|png|svg|json|mp3|wav|flac)$/.test(path)) return;
  if (toy && path.endsWith(".flac")) return;
  input[path] = await readFile(new URL(path, publicDir));
}));
if (toy) await prepareToy(input, settings, await json("data/about.json"));
for (const path of frames) if (!input[path]) throw new Error("缺少资源 " + path);

for (const name of await readdir(new URL("../src/", import.meta.url), { recursive: true })) {
  if (!name.endsWith(".ts")) continue;
  const script = "js/" + name.replaceAll("\\", "/").replace(/\.ts$/, ".js");
  input[script] = await readFile(new URL(script, compiled));
}
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const { files, build } = fingerprint(input, version);
if (toy && files["index.html"].length > 1000000) throw new Error("Toy 入口过大");
const zip = toy ? zipSync(files, { level: 6 }) : undefined;

const output = fileURLToPath(new URL(toy ? "../dist-toy" : "../dist", import.meta.url));
const archive = fileURLToPath(new URL("../digidrop-toy.zip", import.meta.url));
await publishRelease(fileURLToPath(compiled), output, files, zip && { archive, zip });
console.log(`${toy ? "Toy" : "Web"} · ${build}`);
if (zip) {
  console.log(`digidrop-toy.zip · ${Object.keys(files).length} 个文件 · ${(zip.length / 1048576).toFixed(2)} MiB`);
}
