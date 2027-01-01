import assert from "node:assert/strict";
import fs, { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { publishRelease } from "../scripts/publish.mjs";

const compiled = fileURLToPath(new URL("../.build/", import.meta.url));
const files = { "index.html": "new", "js/new.js": "current", "images/icon.png": "icon" };

async function withOutput(run, pin = true) {
  const root = await mkdtemp(join(compiled, "publish-test-"));
  const output = join(root, "dist");
  const cwd = process.cwd();
  try {
    await mkdir(join(output, "js"), { recursive: true });
    await writeFile(join(output, "index.html"), "old");
    await writeFile(join(output, "js/old.js"), "previous");
    // On Windows this prevents renaming both dist and dist/js.
    if (pin) process.chdir(join(output, "js"));
    await run(root, output);
  } finally {
    process.chdir(cwd);
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

test("新构建目录被占用时也能发布，失败时能撤销新建目录", t => withOutput(async (root, output) => {
  const rename = fs.rename;
  t.mock.method(fs, "rename", async (from, to) => {
    if (basename(from) === "next" && to === output) throw Object.assign(new Error("busy"), { code: "EPERM" });
    return rename(from, to);
  });
  const archive = join(root, "missing", "toy.zip");
  await assert.rejects(publishRelease(root, output, files, { archive, zip: "zip" }), { code: "ENOENT" });
  assert.equal(await readFile(join(output, "index.html"), "utf8"), "old");
  await publishRelease(root, output, files);
  assert.equal(await readFile(join(output, "index.html"), "utf8"), "new");
  assert.deepEqual(await readdir(root), ["dist"]);
}, false));

test("发布时子目录正被用作工作目录，仍会替换入口并移除旧哈希资源", () => withOutput(async (root, output) => {
  await publishRelease(root, output, files);
  assert.deepEqual(await readdir(root), ["dist"]);
  assert.deepEqual(await readdir(join(output, "js")), ["new.js"]);
  for (const [file, content] of Object.entries(files)) {
    assert.equal(await readFile(join(output, file), "utf8"), content);
  }
}));

test("发布 ZIP 失败时还原被占用目录中的完整上一版", () => withOutput(async (root, output) => {
  const archive = join(root, "missing", "toy.zip");
  await assert.rejects(publishRelease(root, output, files, { archive, zip: "zip" }), { code: "ENOENT" });
  assert.deepEqual(await readdir(root), ["dist"]);
  assert.deepEqual((await readdir(output)).sort(), ["index.html", "js"]);
  assert.deepEqual(await readdir(join(output, "js")), ["old.js"]);
  assert.equal(await readFile(join(output, "index.html"), "utf8"), "old");
  assert.equal(await readFile(join(output, "js/old.js"), "utf8"), "previous");
}));
