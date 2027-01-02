// Refresh the standalone, device-local Savor preview from a sibling Savor checkout.
// Run from the website root with "node scripts/sync-savor.mjs [path-to-savor]".
// No user data, hosted credentials or private API routes are copied.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

const source = resolve(process.argv[2] || "../savor");
const prefix = "/savor/abd0d7e7a24c42782f2876a3bee9fb97";
const out = resolve("public" + prefix);
const { build } = createRequire(join(source, "package.json"))("esbuild");
execFileSync(process.execPath, ["scripts/reader.mjs"], { cwd: source });
await mkdir(out, { recursive: true });

// Share the restricted public Instagram reader with the hosted edition.
await mkdir("savor-server", { recursive: true });
for (const file of ["instagram.ts", "instagram-server.ts"]) {
  await cp(join(source, "lib", file), join("savor-server", file));
}
const files = [
  "scan/reader.js", "scan/core.js", "scan/english.bin",
  "tomato.svg", "tomatoes.webp", "DejaVuSans.ttf", "DejaVuSerif-Bold.ttf",
  ...Array.from({ length: 12 }, (_, i) => "dishes/" + i + ".webp"),
];
for (const path of files) {
  await cp(join(source, "public", path), join(out, path));
}
const licenses = [
  "public/scan/worker.min.js.LICENSE.txt",
  "public/scan/license.txt",
  "public/scan/tesseract-license.txt",
  "public/dejavu-license.txt",
  "node_modules/@fontsource-variable/fraunces/LICENSE",
  "node_modules/@fontsource-variable/dm-sans/LICENSE",
  "node_modules/react/LICENSE", "node_modules/react-dom/LICENSE",
  "node_modules/lucide-react/LICENSE", "node_modules/zod/LICENSE",
  "node_modules/he/LICENSE-MIT.txt", "node_modules/jspdf/LICENSE",
];
await writeFile(join(out,"licenses.txt"), (await Promise.all(licenses.map(file =>
  readFile(join(source, file),"utf8")))).join("\n\n"));

// Load the scanner and PDF fonts only when used. Set the local storage mode
// before loading the React module, which reads this map at initialization.
const assets = Object.fromEntries(files.map(path=>["/"+path,prefix+"/"+path]));
// The signed shortcut opens this specific recipe box. Keep it exclusive to this build.
const shortcut = "save-to-savor.shortcut";
await readFile(join(out, shortcut));
assets["/" + shortcut] = prefix + "/" + shortcut;
assets.scanAI = "/api/savor-scan";
await writeFile(join(out,"assets.js"), "window.savorAssets="+JSON.stringify(assets)+";\n");
await build({
  absWorkingDir: source,
  stdin: {
    contents: `
      import {createRoot} from "react-dom/client";
      import "@fontsource-variable/dm-sans";
      import "@fontsource-variable/fraunces/standard.css";
      import "./app/globals.css";
      import Home from "./app/page";
      createRoot(document.getElementById("root")).render(<Home/>);
    `,
    loader: "tsx", resolveDir: source,
  },
  // esbuild exposes only a default export when a dynamically imported
  // CommonJS package is split into a separate browser chunk.
  plugins: [{
    name: "scanner-exports",
    setup(builder) {
      builder.onResolve({filter: /^tesseract\.js$/}, args =>
        args.kind === "dynamic-import" ? {path: args.path, namespace: "scanner"} : undefined);
      builder.onLoad({filter: /.*/, namespace: "scanner"}, () => ({
        contents: 'import scanner from "tesseract.js"; export const {createWorker, OEM} = scanner;',
        resolveDir: source,
      }));
    }
  }],
  bundle: true, minify: true, jsx:"automatic", target:"es2022",
  format: "esm", splitting: true, legalComments:"inline",
  define: {"process.env.NODE_ENV":'"production"'},
  loader: {".woff2":"file"}, assetNames: "fonts/[name]-[hash]",
  chunkNames: "chunks/[name]-[hash]", entryNames: "savor", outdir: out,
});

await writeFile(join(out,"index.html"),`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow,noarchive,nosnippet">
  <meta name="referrer" content="no-referrer">
  <title>Savor • Recipe box</title>
  <link rel="icon" href="${prefix}/tomato.svg">
  <link rel="stylesheet" href="${prefix}/savor.css">
  <script src="${prefix}/assets.js"></script>
  <script type="module" src="${prefix}/savor.js"></script>
</head>
<body><div id="root"></div><noscript>Enable JavaScript to open Savor.</noscript></body>
</html>
`);
