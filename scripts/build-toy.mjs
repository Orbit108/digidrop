import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

export async function buildToy(output, publicDir, settings, about, frames) {
  const files = Object.create(null);
  const index = (await readFile(new URL("index.html", publicDir), "utf8"))
    .replace("./js/platform/web.js", "./js/platform/toy/index.js")
    .replace("initial-scale=1", "initial-scale=1, viewport-fit=cover")
    .replace('href="./"', 'href="./index.html"')
    .replace(/<button [^>]*id="field-window"[\s\S]*?<\/button>/, "")
    .replace(/<form id="gm-console"[\s\S]*?<\/form>/, "")
    .replace("</head>", '  <link rel="stylesheet" href="./toy.css">\n</head>');
  if (!index.includes("./js/platform/toy/index.js") || /id="(field-window|gm-console)"/.test(index)
    || Buffer.byteLength(index) > 1000000) throw new Error("Toy 入口检查失败");

  const privacy = about.find(section => section.heading === "隐私政策");
  privacy.paragraphs = [
    "在支持云存档的 B 站环境登录后，牧场进度、图鉴和展示栏会保存在本机并通过 B 站 Toy 同步到当前账号。游戏不申请昵称和头像。音量设置只保存在本机。",
    "预览存档和访客进度分别保存在当前浏览器，不会自动合并到账号存档。网页版与 Toy 版进度独立。",
    "清除浏览器数据会删除本地存档和未同步进度，不会删除已同步的云存档。换设备前请在「存档管理」点「立即同步」并确认云端已保存。"
  ];
  for (const section of about) {
    section.paragraphs = section.paragraphs.map(p => /联系qq/i.test(p) ? "如有疑问，请通过 B 站私信联系作者。" : p);
  }
  files["index.html"] = Buffer.from(index);
  files["data/game.json"] = Buffer.from(JSON.stringify(settings));
  files["data/about.json"] = Buffer.from(JSON.stringify(about));
  files["toy.css"] = await readFile(new URL("./toy.css", import.meta.url));
  files[settings.sound.evolution.clip] = await readFile(new URL("../docs/digirip-evolution.wav", import.meta.url));

  // Package only current source files, never leftover files from previous builds.
  for (const name of await readdir(publicDir, { recursive: true })) {
    const path = name.replaceAll("\\", "/");
    if (path in files || !/\.(css|png|svg|json|mp3|wav)$/.test(path)) continue;
    files[path] = await readFile(new URL(path, publicDir));
  }
  for (const path of frames) if (!(path in files)) throw new Error("Toy 缺少资源 " + path);
  await Promise.all(Object.entries(files).map(async ([path, data]) => {
    const target = fileURLToPath(new URL(path, output));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }));
  const src = new URL("../src/", import.meta.url);
  for (const name of await readdir(src, { recursive: true })) {
    const path = name.replaceAll("\\", "/");
    if (!path.endsWith(".ts") || ["platform/web.ts", "field-window.ts", "gm-console.ts"].includes(path)) continue;
    const script = "js/" + path.replace(/\.ts$/, ".js");
    files[script] = await readFile(new URL(script, output));
  }
  const zip = zipSync(files, { level: 6 });
  await writeFile(new URL("../digidrop-toy.zip", import.meta.url), zip);
  console.log(`digidrop-toy.zip · ${Object.keys(files).length} 个文件 · ${(zip.length / 1048576).toFixed(2)} MiB`);
}
