import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const toy = process.argv.includes("--toy");
const root = fileURLToPath(new URL(toy ? "../dist-toy" : "../dist", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".flac": "audio/flac",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav"
};
const host = process.env.DIGIDROP_HOST ?? "127.0.0.1";
const port = Number(process.env.DIGIDROP_PORT ?? (toy ? 5174 : 5173));

createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(root + sep)) {
      response.writeHead(403).end();
      return;
    }
    const content = await readFile(file);
    response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" }).end(content);
  } catch {
    response.writeHead(404).end("File not found");
  }
}).listen(port, host, () => console.log(`数码放置牧场 · http://${host}:${port}`));
