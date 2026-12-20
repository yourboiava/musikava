// Bundles the Electron app's main process and preload (desktop/src) for the light app, with "electron" pointing at
// its stand-ins (host/electron.ts, host/renderer.ts); and the pages the shell shows itself (dist/ui).
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.resolve(root, "..", "desktop");
const dist = path.join(root, "dist");
mkdirSync(path.join(dist, "host"), { recursive: true });
mkdirSync(path.join(dist, "ui"), { recursive: true });

await build({
  entryPoints: [path.join(desktop, "src", "main.mts")],
  outfile: path.join(dist, "host", "main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  alias: { electron: path.join(root, "host", "electron.ts") },
  // Some bundled CommonJS dependencies call require() for Node built-ins.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});

// The page's start-up script, run by the shell in every window before the page's own scripts.
await build({
  entryPoints: [path.join(desktop, "src", "preload.ts")],
  outfile: path.join(dist, "preload.js"),
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  alias: { electron: path.join(root, "host", "renderer.ts") },
  // The system it is built on: each platform's app is built on its own (windows-lite.yml, lite-unix.yml).
  define: { "process.platform": JSON.stringify(process.platform), "process.arch": JSON.stringify(process.arch) },
  logLevel: "warning",
});

copyFileSync(path.join(desktop, "src", "splash.html"), path.join(dist, "ui", "splash.html"));
copyFileSync(path.join(root, "ui", "bootstrap.html"), path.join(dist, "ui", "bootstrap.html"));
copyFileSync(path.join(desktop, "build", "icon.png"), path.join(dist, "ui", "icon.png"));
// The taskbar thumbnail's icons, where main.mts looks for them (next to itself, as thumbar-<name>.png).
for (const f of readdirSync(path.join(desktop, "src", "thumbar"))) {
  copyFileSync(path.join(desktop, "src", "thumbar", f), path.join(dist, "host", `thumbar-${f}`));
}
console.log("desktop-lite bundle ok");
