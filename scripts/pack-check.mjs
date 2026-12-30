import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePackJson } from "./pack-json.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const packed = spawnSync(npm, ["pack", "--dry-run", "--json", "--ignore-scripts"], {
  cwd: root,
  encoding: "utf8",
  shell: process.platform === "win32",
});
if (packed.status !== 0) {
  console.error(packed.stderr);
  process.exit(packed.status ?? 1);
}
const manifest = parsePackJson(packed.stdout);
const shipped = new Set(manifest[0].files.map((file) => file.path.split(path.sep).join("/")));

const targets = [];
const collect = (value) => {
  if (typeof value === "string") targets.push(value);
  else if (value && typeof value === "object") Object.values(value).forEach(collect);
};
collect(pkg.exports);

const problems = [];
for (const target of targets) {
  const rel = target.replace(/^\.\//, "");
  if (rel === "package.json") continue;
  if (!existsSync(path.join(root, rel))) problems.push(`export target missing on disk: ${rel}`);
  if (!shipped.has(rel)) problems.push(`export target not in the packed tarball: ${rel}`);
}
for (const subpath of ["auth", "theme", "layout", "install", "push", "menu"]) {
  for (const required of [`dist/${subpath}/index.js`, `dist/${subpath}/index.d.ts`]) {
    if (!shipped.has(required)) problems.push(`required file not packed: ${required}`);
  }
}
for (const css of ["dist/theme/tokens.css", "dist/layout/layout.css", "dist/menu/menu.css", "dist/fonts/fonts.css", "dist/fonts/Geist-Variable.woff2", "dist/fonts/GeistMono-Variable.woff2", "dist/fonts/OFL.txt"]) {
  if (!shipped.has(css)) problems.push(`required css not packed: ${css}`);
}
if ([...shipped].some((file) => file.startsWith("src/") || file.startsWith("test/"))) {
  problems.push("sources or tests leaked into the tarball");
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`[pack-check] ok: ${shipped.size} files, ${targets.length} export targets shipped (dist + types + css)`);
