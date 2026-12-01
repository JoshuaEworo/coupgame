// Builds dist/index.html: the page in src/index.html with the shared game code
// (src/game/*.cjs) inlined, so the browser and the server run the same rules.
import { readFile, writeFile, mkdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

let html = await read("src/index.html");
const includes = [...html.matchAll(/\/\*@include ([\w./-]+)\*\//g)];
if (!includes.length) throw new Error("No @include markers found in src/index.html");
for (const [marker, path] of includes) {
  const code = await read(`src/${path}`);
  html = html.replace(marker, () => code);
}
if (html.includes("/*@include")) throw new Error("Unresolved @include marker");

await mkdir(new URL("dist/", root), { recursive: true });
await writeFile(new URL("dist/index.html", root), html);
console.log(`Built dist/index.html (${(html.length / 1024).toFixed(0)} KB, ${includes.length} shared modules)`);
