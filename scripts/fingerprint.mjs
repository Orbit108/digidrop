import { createHash } from "node:crypto";
import { posix } from "node:path";
import ts from "typescript";

const digest = bytes => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

// Hash the final bytes, including the names of dependencies, from the leaves up.
export function fingerprint(files, version) {
  const output = Object.create(null);
  const paths = Object.create(null);
  const visiting = new Set();

  function emit(path) {
    if (paths[path]) return paths[path];
    if (!files[path]) throw new Error("缺少构建依赖 " + path);
    if (visiting.has(path)) throw new Error("资源循环引用 " + path);
    visiting.add(path);
    let data = files[path];
    const dir = posix.dirname(path);
    function relative(spec) {
      const target = emit(posix.join(dir, spec));
      const ref = posix.relative(dir, target);
      return ref.startsWith(".") ? ref : "./" + ref;
    }

    if (path.endsWith(".css")) {
      data = Buffer.from(data.toString().replace(/url\((["']?)(\.[^"')]+)\1\)/g,
        (_, quote, spec) => 'url("' + relative(spec) + '")'));
    } else if (path.endsWith(".js")) {
      let code = data.toString();
      const imports = ts.preProcessFile(code, true, true).importedFiles;
      for (const { fileName, pos, end } of imports.reverse()) {
        if (!fileName.startsWith(".")) throw new Error("非本地模块 " + fileName);
        code = code.slice(0, pos + 1) + relative(fileName) + code.slice(end + 1);
      }
      if (path === "js/assets.js") {
        code += "\nObject.assign(paths," + JSON.stringify(resources) + ");\n";
      }
      data = Buffer.from(code);
    }
    const name = path.replace(/(\.[^./]+)$/, "." + digest(data) + "$1");
    output[name] = data;
    visiting.delete(path);
    return paths[path] = name;
  }

  // Dynamic JSON, media and popup CSS references use the same logical names as saves.
  const resources = Object.create(null);
  for (const path of Object.keys(files).sort()) {
    if (path !== "index.html" && !path.endsWith(".js")) resources[path] = emit(path);
  }
  let html = files["index.html"].toString().replace(/(src|href)="\.\/([^"]+)"/g, (match, attr, path) =>
    path === "index.html" ? match : attr + '="./' + emit(path) + '"');
  if (!html.includes("__BUILD_VERSION__") || !paths["js/assets.js"]) throw new Error("缺少版本号或资源映射");
  const build = "v" + version + "+" + digest(html).slice(0, 8);
  html = html.replace("__BUILD_VERSION__", build);
  output["index.html"] = Buffer.from(html);
  return { files: output, build };
}
