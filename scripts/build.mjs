import { lstatSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { fingerprint } from "./fingerprint.mjs";
import { prepareToy } from "./build-toy.mjs";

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

// Stage the complete release first. Only replace this target's generated directory.
const output = fileURLToPath(new URL(toy ? "../dist-toy" : "../dist", import.meta.url));
const archive = fileURLToPath(new URL("../digidrop-toy.zip", import.meta.url));
const existing = lstatSync(output, { throwIfNoEntry: false });
if (existing && !existing.isDirectory()) throw new Error("构建输出不是普通目录 " + output);
if (!lstatSync(new URL("../.build", import.meta.url)).isDirectory()) throw new Error("编译目录不能是符号链接");
const stage = await mkdtemp(join(fileURLToPath(compiled), "release-"));
const next = join(stage, "next");
const previous = join(stage, "previous");
const nextZip = join(stage, "next.zip");
let backup = false;
let installed = false;
try {
  const paths = Object.keys(files);
  const dirs = new Set(paths.map(dirname));
  await Promise.all([...dirs].map(dir => mkdir(join(next, dir), { recursive: true })));
  await Promise.all(paths.map(path => writeFile(join(next, path), files[path])));
  if (zip) await writeFile(nextZip, zip);
  if (existing) {
    await rename(output, previous);
    backup = true;
  }
  await rename(next, output);
  installed = true;
  if (zip) await rename(nextZip, archive);
  backup = false;
} catch (error) {
  if (installed) await rename(output, next);
  if (backup) await rename(previous, output);
  backup = false;
  throw error;
} finally {
  // If rollback failed, leave the previous release intact for recovery.
  if (!backup) await rm(stage, { recursive: true, force: true, maxRetries: 3 });
}
console.log(`${toy ? "Toy" : "Web"} · ${build}`);
if (zip) {
  console.log(`digidrop-toy.zip · ${Object.keys(files).length} 个文件 · ${(zip.length / 1048576).toFixed(2)} MiB`);
}
