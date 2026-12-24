import { cp, readFile, stat } from "node:fs/promises";
const toy = process.argv.includes("--toy");
const output = new URL(toy ? "../dist-toy/" : "../dist/", import.meta.url);
const { createConfig } = await import(new URL("js/config.js", output));
const { withArenaSkills } = await import(new URL("js/arena-skills.js", output));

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
frames.add(settings.sound.jogressMusic.clip);
await Promise.all([...frames].map(async (frame) => {
  const source = toy && frame === settings.sound.evolution.clip
    ? new URL("../docs/digirip-evolution.wav", import.meta.url) : new URL(frame, publicDir);
  const file = await stat(source).catch(() => null);
  if (!file?.isFile()) throw new Error(`项目素材不存在：public/${frame}`);
}));
if (toy) {
  const { buildToy } = await import("./build-toy.mjs");
  await buildToy(output, publicDir, settings, await json("data/about.json"), frames);
} else {
  await cp(publicDir, output, { recursive: true });
}
