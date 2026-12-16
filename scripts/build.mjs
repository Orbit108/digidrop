import { cp, readFile, stat } from "node:fs/promises";
import { createConfig } from "../dist/js/config.js";
import { withArenaSkills } from "../dist/js/arena-skills.js";

const publicDir = new URL("../public/", import.meta.url);
const json = async (path) => JSON.parse(await readFile(new URL(path, publicDir), "utf8"));
const [settings, catalog, profiles] = await Promise.all([
  json("data/game.json"), json("data/catalog.json"), json("data/digimon-profiles.json")
]);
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
  const file = await stat(new URL(frame, publicDir)).catch(() => null);
  if (!file?.isFile()) throw new Error(`项目素材不存在：public/${frame}`);
}));
await cp(publicDir, new URL("../dist/", import.meta.url), { recursive: true });
