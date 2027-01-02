// Refresh the PriceCheck web app (the Compare Deals calculator) from a sibling
// PriceCheck checkout into public/games/pricecheck/play.
// Run with "node scripts/sync-pricecheck.mjs [path-to-PriceCheck]" (default: ../PriceCheck
// next to this website repo; a relative path is taken from the current folder).
//
// PriceCheck's "npm run web:export" builds the static site for
// /games/pricecheck/play and runs its secret scan (no API key may be in the
// bundle). This script stops if that fails, then checks a staged copy before
// it replaces the live folder: the secret scan again, no native-only (camera /
// store lookup) code, and the inline-script hash in next.config.mjs. The
// PriceCheck source repo stays private; only the minified static build is
// copied here (this repo is public).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = process.argv[2] ? resolve(process.argv[2]) : resolve(site, "../PriceCheck");
const prefix = "/games/pricecheck/play";
const out = join(site, "public", ...prefix.split("/").filter(Boolean));
// Expo debugging pages with no place on the site.
const SKIP = new Set(["_sitemap.html", "+not-found.html"]);
// Strings that only exist in PriceCheck's native store-lookup screens. Its
// metro.config.js keeps those screens out of the web bundle.
const NATIVE_ONLY_MARKERS = ["CameraView", "takePicture", "KrogerError", "api.kroger.com", "api.anthropic.com"];

if (!out.startsWith(join(site, "public") + sep)) throw new Error(`Refusing to write outside ${site}/public`);

execFileSync("npm", ["run", "web:export"], { cwd: source, stdio: "inherit" });

const dist = join(source, "dist");
const index = await readFile(join(dist, "index.html"), "utf8");
if (!index.includes(`src="${prefix}/_expo/static/js/`)) {
  throw new Error(`PriceCheck build is not for ${prefix} (check its web:export script).`);
}

const stage = await mkdtemp(join(tmpdir(), "pricecheck-"));
try {
  await cp(dist, stage, { recursive: true, filter: (path) => !SKIP.has(path.split(/[\\/]/).pop()) });

  // Same scan again, on exactly what will be committed and served.
  execFileSync(process.execPath, [join(source, "scripts/secret-scan.js"), join(source, ".env"), stage], {
    stdio: "inherit",
  });

  const files = await readdir(stage, { recursive: true, withFileTypes: true });
  const code = files.filter((f) => f.isFile() && /\.(js|html)$/.test(f.name));
  for (const f of code) {
    const text = await readFile(join(f.parentPath, f.name), "utf8");
    const hit = NATIVE_ONLY_MARKERS.find((m) => text.includes(m));
    if (hit) throw new Error(`Native-only code ("${hit}") is in ${f.name}; check PriceCheck's metro.config.js.`);
  }

  // The CSP in next.config.mjs allows the pages' inline script by hash.
  const config = await readFile(join(site, "next.config.mjs"), "utf8");
  const hashes = new Set();
  for (const f of code.filter((f) => f.name.endsWith(".html"))) {
    const html = await readFile(join(f.parentPath, f.name), "utf8");
    for (const [, body] of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      hashes.add("sha256-" + createHash("sha256").update(body).digest("base64"));
    }
  }
  const missing = [...hashes].filter((h) => !config.includes(`'${h}'`));
  if (missing.length) {
    throw new Error(`Add to PRICECHECK_CSP script-src in next.config.mjs: ${missing.map((h) => `'${h}'`).join(" ")}`);
  }

  // All checks passed: swap the staged copy in.
  await rm(out, { recursive: true, force: true });
  await cp(stage, out, { recursive: true });
  console.log(`PriceCheck synced to public${prefix} (${code.length} code files checked, inline script hash OK).`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
