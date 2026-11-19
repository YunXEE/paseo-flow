import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../", import.meta.url));
const bundle = await build({
  absWorkingDir: directory, entryPoints: ["preview/app.tsx"], bundle: true, write: false,
  minify: true, jsx: "automatic", alias: { "react-native": "react-native-web" },
  loader: { ".svg": "text", ".png": "dataurl" },
  define: { "process.env.NODE_ENV": '"production"', __DEV__: "false" },
});
const css = await readFile(new URL("style.css", import.meta.url), "utf8");
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>侧栏调样 · CoCoWorkbench</title><style>${css}</style></head>
<body><div id="root"></div><script>${script}</script></body></html>`;
const out = new URL("../.artifacts/sidebar-preview.html", import.meta.url);
await mkdir(new URL(".", out), { recursive: true });
await writeFile(out, html);
console.log(fileURLToPath(out));

if (process.argv.includes("--serve")) {
  const server = createServer(async (req, res) => {
    if (req.url !== "/" && req.url !== "/index.html") { res.writeHead(404).end(); return; }
    try {
      const latest = await readFile(out);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(latest);
    } catch {
      res.writeHead(503).end();
    }
  });
  server.listen(Number(process.env.PASEO_PORT ?? process.env.PORT ?? 4173), "127.0.0.1", () => {
    console.log(`http://127.0.0.1:${server.address().port}/`);
  });
}
