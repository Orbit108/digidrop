import { readFile } from "node:fs/promises";

export async function prepareToy(files, settings, about) {
  const index = files["index.html"].toString()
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
}
