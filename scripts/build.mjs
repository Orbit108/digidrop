import { cp, readFile, stat } from "node:fs/promises";
import { createConfig } from "../dist/js/config.js";

const publicDir = new URL("../public/", import.meta.url);
const json = async (path) => JSON.parse(await readFile(new URL(path, publicDir), "utf8"));
const [settings, catalog] = await Promise.all([json("data/game.json"), json("data/catalog.json")]);
const { forms } = createConfig(settings, catalog);
const frames = new Set([...forms.values()].flatMap(form => form.frames));
frames.add(settings.food.sprite);
frames.add(settings.sound.evolution.clip);
await Promise.all([...frames].map(async (frame) => {
  const file = await stat(new URL(frame, publicDir)).catch(() => null);
  if (!file?.isFile()) throw new Error(`项目素材不存在：public/${frame}`);
}));
await cp(publicDir, new URL("../dist/", import.meta.url), { recursive: true });
