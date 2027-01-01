import { lstatSync } from "node:fs";
import fs, { mkdir, mkdtemp, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const busy = error => ["EPERM", "EBUSY", "EACCES"].includes(error.code);

async function move(from, to) {
  for (const ms of [60, 180]) {
    try { return await fs.rename(from, to); }
    catch (error) {
      if (!busy(error)) throw error;
      await delay(ms);
    }
  }
  await fs.rename(from, to);
}

export async function publishRelease(compiled, output, files, bundle) {
  const existing = lstatSync(output, { throwIfNoEntry: false });
  if (existing && !existing.isDirectory()) throw new Error("构建输出不是普通目录 " + output);
  if (!lstatSync(resolve(compiled)).isDirectory()) throw new Error("编译目录不能是符号链接");
  const stage = await mkdtemp(join(compiled, "release-"));
  const next = join(stage, "next");
  const nextZip = join(stage, "next.zip");
  const retained = new Set();
  const undo = [];

  async function transfer(from, to, installing) {
    // Windows can pin either the old release or the freshly written stage.
    // Leave locked directories in place and move only their contents.
    if (!retained.has(to)) {
      try {
        await move(from, to);
        undo.push(() => move(to, from));
        return;
      } catch (error) {
        if (!busy(error) || !lstatSync(from).isDirectory()) throw error;
      }
      await mkdir(to);
      if (installing) undo.push(() => rmdir(to));
      else retained.add(from);
    }
    const names = await readdir(from);
    // Make the entry point visible only after its assets are installed.
    if (installing) names.sort((a, b) => Number(a === "index.html") - Number(b === "index.html"));
    for (const name of names) await transfer(join(from, name), join(to, name), installing);
  }

  try {
    const paths = Object.keys(files);
    const dirs = new Set(paths.map(dirname));
    await Promise.all([...dirs].map(dir => mkdir(join(next, dir), { recursive: true })));
    await Promise.all(paths.map(path => writeFile(join(next, path), files[path])));
    if (bundle) await writeFile(nextZip, bundle.zip);
    if (existing) await transfer(output, join(stage, "previous"), false);
    await transfer(next, output, true);
    if (bundle) await move(nextZip, bundle.archive);
    undo.length = 0;
  } catch (error) {
    try {
      for (const restore of undo.reverse()) await restore();
      undo.length = 0;
    } catch (rollback) {
      throw new AggregateError([error, rollback], "构建回滚失败，已保留恢复文件 " + stage);
    }
    throw error;
  } finally {
    if (!undo.length) await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
